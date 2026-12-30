import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import {
  apiError,
  fakeApi,
  renderApp,
  reply,
  signedInAs,
  users,
} from "../test/fake-api.jsx";

const wallet = (overrides = {}) => ({
  balancePaise: 45_000,
  status: "active",
  spentPaise: 15_000,
  receivedPaise: 0,
  topUps: 2,
  spending: { merch: 9_000, workshops: 0, coupons: 6_000 },
  ...overrides,
});

const entry = (overrides = {}) => ({
  id: 10,
  transactionId: "txn-10",
  kind: "wallet_payment",
  category: "merch",
  amountPaise: -9_000,
  balanceAfterPaise: 45_000,
  place: "Chai Corner Stall",
  createdAt: "2026-01-15T13:00:00.000Z",
  ...overrides,
});

const topUpEntry = entry({
  id: 9,
  kind: "topup",
  category: "topups",
  amountPaise: 50_000,
  balanceAfterPaise: 54_000,
  place: "Top-up by UPI",
  method: "upi",
});

function statValue(label) {
  return screen.getByText(label, { selector: "dt" }).nextElementSibling;
}

const headerOf = (call, name) =>
  Object.entries(call.headers ?? {}).find(
    ([key]) => key.toLowerCase() === name.toLowerCase(),
  )?.[1];

describe("wallet", () => {
  it("shows the balance, what was spent on what, and the history with signs", async () => {
    fakeApi({
      ...signedInAs(users.student),
      "GET /api/wallet": () => wallet(),
      "GET /api/wallet/transactions": () => ({
        transactions: [entry(), topUpEntry],
        nextBefore: null,
      }),
    });
    renderApp("/wallet");

    expect(
      await screen.findByRole("heading", { name: "Wallet", level: 1 }),
    ).toBeInTheDocument();
    await screen.findByText("Balance", { selector: "dt" });
    expect(statValue("Balance")).toHaveTextContent("₹450");
    expect(statValue("Spent")).toHaveTextContent("₹150");
    expect(statValue("Top-ups")).toHaveTextContent("2");

    const spending = screen.getByRole("region", {
      name: "Spending by category",
    });
    const merch = within(spending).getByText("Merch").closest("li");
    expect(merch).toHaveTextContent("₹90");
    expect(
      within(spending).getByText("Workshops").closest("li"),
    ).toHaveTextContent("₹0");

    const rows = within(await screen.findByRole("table")).getAllByRole("row");
    expect(rows[1]).toHaveTextContent("Chai Corner Stall");
    expect(rows[1]).toHaveTextContent("−₹90");
    expect(rows[2]).toHaveTextContent("Top-up by UPI");
    expect(rows[2]).toHaveTextContent("+₹500");
  });

  it("tops up with a key the server can use to spot a repeat, and shows the new balance", async () => {
    let balance = 45_000;
    const calls = fakeApi({
      ...signedInAs(users.student),
      "GET /api/wallet": () => wallet({ balancePaise: balance }),
      "GET /api/wallet/transactions": () => ({
        transactions: [],
        nextBefore: null,
      }),
      "POST /api/wallet/topup": ({ body }) => {
        balance += body.amountPaise;
        return reply(201, {
          replayed: false,
          transaction: {
            id: "txn-new",
            kind: "topup",
            amountPaise: body.amountPaise,
            method: "upi",
          },
          balancePaise: balance,
        });
      },
    });
    const user = userEvent.setup();
    renderApp("/wallet");

    await user.click(await screen.findByRole("button", { name: "₹200" }));
    expect(screen.getByRole("button", { name: "₹200" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByLabelText("Amount in rupees")).toHaveValue("200");
    await user.click(screen.getByRole("button", { name: "Add money" }));

    expect(await screen.findByRole("status")).toHaveTextContent(
      "Added ₹200. Your balance is ₹650.",
    );
    const post = calls.find((c) => c.method === "POST");
    expect(post.body).toEqual({ amountPaise: 20_000, method: "upi" });
    expect(headerOf(post, "Idempotency-Key")).toMatch(
      /^[A-Za-z0-9_.:-]{8,100}$/,
    );
    // The page asks for the wallet again rather than trusting its own sum.
    await waitFor(() => expect(statValue("Balance")).toHaveTextContent("₹650"));
  });

  it("retries a failed top-up with the same key, and a new amount with a new one", async () => {
    let attempts = 0;
    const calls = fakeApi({
      ...signedInAs(users.visitor),
      "GET /api/wallet": () => wallet(),
      "GET /api/wallet/transactions": () => ({
        transactions: [],
        nextBefore: null,
      }),
      "POST /api/wallet/topup": ({ body }) => {
        attempts += 1;
        if (attempts === 1)
          return apiError(
            503,
            "gateway_unavailable",
            "The payment gateway did not answer",
          );
        return reply(201, {
          replayed: false,
          transaction: { amountPaise: body.amountPaise },
          balancePaise: 95_000,
        });
      },
    });
    const user = userEvent.setup();
    renderApp("/wallet");

    const add = await screen.findByRole("button", { name: "Add money" });
    await user.click(add);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The payment gateway did not answer",
    );
    await user.click(add);
    await screen.findByText(/^Added ₹500/);

    const [first, second] = calls.filter((c) => c.method === "POST");
    expect(headerOf(second, "Idempotency-Key")).toBe(
      headerOf(first, "Idempotency-Key"),
    );

    // After a success, the next top-up is a new payment with a new key.
    await user.click(screen.getByRole("button", { name: "₹1,000" }));
    await user.click(add);
    await screen.findByText(/^Added ₹1,000/);
    const third = calls.filter((c) => c.method === "POST")[2];
    expect(third.body.amountPaise).toBe(100_000);
    expect(headerOf(third, "Idempotency-Key")).not.toBe(
      headerOf(first, "Idempotency-Key"),
    );
  });

  it.each([
    ["5", "The smallest top-up is ₹10"],
    ["6000", "The largest top-up is ₹5,000"],
    ["12.50", "Enter a whole number of rupees"],
  ])("refuses %s rupees before asking the server", async (typed, message) => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      "GET /api/wallet": () => wallet(),
      "GET /api/wallet/transactions": () => ({
        transactions: [],
        nextBefore: null,
      }),
    });
    const user = userEvent.setup();
    renderApp("/wallet");

    const input = await screen.findByLabelText("Amount in rupees");
    await user.clear(input);
    await user.type(input, typed);
    await user.click(screen.getByRole("button", { name: "Add money" }));

    expect(screen.getByText(message)).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(calls.some((c) => c.method === "POST")).toBe(false);
  });

  it("filters, searches and loads older transactions", async () => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      "GET /api/wallet": () => wallet(),
      "GET /api/wallet/transactions": ({ query }) =>
        query.before
          ? {
              transactions: [entry({ id: 3, place: "Older stall" })],
              nextBefore: null,
            }
          : { transactions: [entry()], nextBefore: 10 },
    });
    const user = userEvent.setup();
    renderApp("/wallet");

    await user.click(await screen.findByRole("button", { name: "Show older" }));
    expect(await screen.findByText("Older stall")).toBeInTheDocument();
    expect(screen.getByText("Chai Corner Stall")).toBeInTheDocument();
    expect(calls.at(-1).query).toMatchObject({ filter: "all", before: "10" });

    const show = screen.getByRole("group", { name: "Show" });
    await user.click(within(show).getByRole("button", { name: "Top-ups" }));
    await screen.findByRole("button", { name: "Top-ups", pressed: true });
    expect(calls.at(-1).query).toMatchObject({ filter: "topups" });

    await user.type(
      screen.getByRole("searchbox", { name: "Search transactions" }),
      "chai{Enter}",
    );
    await screen.findByText("Chai Corner Stall");
    expect(calls.at(-1).query).toMatchObject({ filter: "topups", q: "chai" });
  });

  it("says how to start when there is nothing yet", async () => {
    fakeApi({
      ...signedInAs(users.student),
      "GET /api/wallet": () =>
        wallet({
          balancePaise: 0,
          spentPaise: 0,
          topUps: 0,
          spending: { merch: 0, workshops: 0, coupons: 0 },
        }),
      "GET /api/wallet/transactions": () => ({
        transactions: [],
        nextBefore: null,
      }),
    });
    renderApp("/wallet");

    expect(await screen.findByText("No transactions yet")).toBeInTheDocument();
    expect(
      screen.getByText("Top up to start paying at stalls."),
    ).toBeInTheDocument();
  });

  it("is called Transactions for a guest", async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      "GET /api/wallet": () => wallet(),
      "GET /api/wallet/transactions": () => ({
        transactions: [],
        nextBefore: null,
      }),
    });
    renderApp("/wallet");

    expect(
      await screen.findByRole("heading", { name: "Transactions", level: 1 }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Add money" }),
    ).toBeInTheDocument();
  });

  it("shows a stall what it received, with no top-up", async () => {
    fakeApi({
      ...signedInAs(users.vendor),
      "GET /api/wallet": () =>
        wallet({
          balancePaise: 120_000,
          spentPaise: 0,
          receivedPaise: 120_000,
          topUps: 0,
        }),
      "GET /api/wallet/transactions": () => ({
        transactions: [
          entry({
            amountPaise: 9_000,
            balanceAfterPaise: 120_000,
            place: "Payment from Demo",
          }),
        ],
        nextBefore: null,
      }),
    });
    renderApp("/wallet");

    expect(
      await screen.findByText("Received", { selector: "dt" }),
    ).toBeInTheDocument();
    expect(statValue("Received")).toHaveTextContent("₹1,200");
    expect(
      screen.queryByText("Spent", { selector: "dt" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Add money" }),
    ).not.toBeInTheDocument();
    expect(await screen.findByText("+₹90")).toBeInTheDocument();
  });

  it("is not offered to a club, which has no wallet", async () => {
    const calls = fakeApi(signedInAs(users.club));
    renderApp("/wallet");

    expect(
      await screen.findByText("This page is not available for your account"),
    ).toBeInTheDocument();
    expect(calls.some((c) => c.path.startsWith("/api/wallet"))).toBe(false);
  });
});
