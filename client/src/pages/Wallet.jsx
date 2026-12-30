import { useId, useRef, useState } from "react";
import {
  keepPreviousData,
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "../api.js";
import { useAuth } from "../auth.jsx";
import Icon from "../components/Icon.jsx";
import { useDocumentTitle } from "../components/Layout.jsx";
import { Card, PageHeader, StatCard } from "../components/Page.jsx";
import {
  Empty,
  ErrorState,
  Loading,
  QueryView,
} from "../components/States.jsx";
import { formatDay, formatRupees, formatTime } from "../format.js";

// Rs 100, 200, 500 and 1,000; the server allows Rs 10 to Rs 5,000.
const AMOUNT_CHIPS = [10_000, 20_000, 50_000, 100_000];
const MIN_RUPEES = 10;
const MAX_RUPEES = 5_000;

const FILTERS = [
  { value: "all", label: "All" },
  { value: "topups", label: "Top-ups" },
  { value: "payments", label: "Payments" },
  { value: "coupons", label: "Coupons" },
];

const rupees = (paise) => formatRupees(paise, { zero: "₹0" });

export default function Wallet() {
  const { user, can } = useAuth();
  // Guests reach this page as "Transactions"; stalls only receive money.
  const title = user.role === "visitor" ? "Transactions" : "Wallet";
  useDocumentTitle(title);
  const canTopUp = can("wallet:topup");
  const wallet = useQuery({
    queryKey: ["wallet"],
    queryFn: () => api("/wallet"),
  });
  const data = wallet.data;

  return (
    <>
      <PageHeader
        title={title}
        subtitle={
          canTopUp
            ? "Top up, pay at stalls and see every rupee."
            : "What your stall has been paid, payment by payment."
        }
        stats={
          data && (
            <>
              <StatCard
                icon="wallet"
                label="Balance"
                value={rupees(data.balancePaise)}
              />
              {canTopUp ? (
                <>
                  <StatCard
                    icon="arrow-up-right"
                    label="Spent"
                    value={rupees(data.spentPaise)}
                  />
                  <StatCard icon="plus" label="Top-ups" value={data.topUps} />
                </>
              ) : (
                <StatCard
                  icon="arrow-down-left"
                  label="Received"
                  value={rupees(data.receivedPaise)}
                />
              )}
            </>
          )
        }
      />
      {wallet.isError && (
        <ErrorState error={wallet.error} onRetry={() => wallet.refetch()} />
      )}
      {canTopUp && (
        <div className="wallet-top">
          <TopUpCard />
          <SpendingCard wallet={data} />
        </div>
      )}
      <TransactionsCard canTopUp={canTopUp} />
    </>
  );
}

// Each attempt carries its own Idempotency-Key. A retry after a dropped
// connection reuses it, so the server can't add the money twice; a new
// amount or a finished top-up gets a fresh one.
function newKey() {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `topup-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`
  );
}

function TopUpCard() {
  const queryClient = useQueryClient();
  const [amount, setAmount] = useState("500");
  const [checked, setChecked] = useState(false);
  const key = useRef(newKey());
  const inputId = useId();
  const hintId = useId();

  const topUp = useMutation({
    mutationFn: (amountPaise) =>
      api("/wallet/topup", {
        method: "POST",
        body: { amountPaise, method: "upi" },
        headers: { "Idempotency-Key": key.current },
      }),
    onSuccess: () => {
      key.current = newKey();
      queryClient.invalidateQueries({ queryKey: ["wallet"] });
    },
  });

  const value = Number(amount);
  const problem = !/^\d+$/.test(amount.trim())
    ? "Enter a whole number of rupees"
    : value < MIN_RUPEES
      ? `The smallest top-up is ₹${MIN_RUPEES}`
      : value > MAX_RUPEES
        ? `The largest top-up is ₹${MAX_RUPEES.toLocaleString("en-IN")}`
        : null;

  function change(next) {
    setAmount(next);
    setChecked(false);
    key.current = newKey();
    topUp.reset();
  }

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (problem) return;
    topUp.mutate(value * 100);
  }

  const showProblem = checked && problem;
  return (
    <Card
      title="Top up"
      subtitle="Add money to pay at stalls, buy coupons and register for paid events."
    >
      <form
        className="topup-form"
        onSubmit={submit}
        noValidate
        aria-label="Top up"
      >
        <div className="chip-row" role="group" aria-label="Amount">
          {AMOUNT_CHIPS.map((paise) => (
            <button
              key={paise}
              type="button"
              className="chip"
              aria-pressed={amount === String(paise / 100)}
              onClick={() => change(String(paise / 100))}
            >
              {rupees(paise)}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={inputId}>Amount in rupees</label>
          <span className="rupee-box">
            <span aria-hidden="true">₹</span>
            <input
              id={inputId}
              inputMode="numeric"
              value={amount}
              onChange={(e) => change(e.target.value)}
              aria-invalid={showProblem ? "true" : undefined}
              aria-describedby={hintId}
            />
          </span>
          <p id={hintId} className={showProblem ? "field-error" : "hint"}>
            {showProblem
              ? problem
              : `₹${MIN_RUPEES} to ₹${MAX_RUPEES.toLocaleString("en-IN")}, paid by UPI through the fest's test gateway.`}
          </p>
        </div>
        <div className="actions">
          <button type="submit" className="primary" disabled={topUp.isPending}>
            {topUp.isPending ? "Adding…" : "Add money"}
          </button>
        </div>
        {topUp.isSuccess && (
          <p className="success" role="status">
            Added {rupees(topUp.data.transaction.amountPaise)}. Your balance is{" "}
            {rupees(topUp.data.balancePaise)}.
          </p>
        )}
        {topUp.isError && <ErrorState error={topUp.error} />}
      </form>
    </Card>
  );
}

const CATEGORIES = [
  { key: "merch", label: "Merch" },
  { key: "workshops", label: "Workshops" },
  { key: "coupons", label: "Coupons" },
];

function SpendingCard({ wallet }) {
  const max = Math.max(
    1,
    ...CATEGORIES.map((c) => wallet?.spending[c.key] ?? 0),
  );
  return (
    <Card title="Spending by category" className="spending-card">
      {!wallet ? (
        <Loading label="Loading spending" />
      ) : (
        <ul className="spend-list">
          {CATEGORIES.map((c) => {
            const paise = wallet.spending[c.key];
            return (
              <li key={c.key}>
                <span className="spend-label">{c.label}</span>
                <span className="spend-value">{rupees(paise)}</span>
                <span className="spend-bar" aria-hidden="true">
                  <span style={{ width: `${(paise / max) * 100}%` }} />
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Card>
  );
}

function TransactionsCard({ canTopUp }) {
  const [filter, setFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [text, setText] = useState("");
  const searchId = useId();

  const list = useInfiniteQuery({
    queryKey: ["wallet", "transactions", { filter, search }],
    queryFn: ({ pageParam }) => {
      const query = new URLSearchParams({ filter, limit: "30" });
      if (search) query.set("q", search);
      if (pageParam) query.set("before", String(pageParam));
      return api(`/wallet/transactions?${query}`);
    },
    initialPageParam: null,
    getNextPageParam: (last) => last.nextBefore ?? undefined,
    placeholderData: keepPreviousData,
  });
  const narrowed = filter !== "all" || Boolean(search);

  return (
    <Card
      title="Transactions"
      className="transactions-card"
      actions={
        <form
          className="search-form small-search"
          role="search"
          aria-label="Search transactions"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(text.trim());
          }}
        >
          <label htmlFor={searchId} className="visually-hidden">
            Search transactions
          </label>
          <span className="search-box">
            <Icon name="search" size={18} />
            <input
              id={searchId}
              type="search"
              value={text}
              maxLength={100}
              placeholder="Search by place"
              onChange={(e) => setText(e.target.value)}
            />
          </span>
        </form>
      }
    >
      <div className="chip-row" role="group" aria-label="Show">
        {FILTERS.map((f) => (
          <button
            key={f.value}
            type="button"
            className="chip"
            aria-pressed={filter === f.value}
            onClick={() => setFilter(f.value)}
          >
            {f.label}
          </button>
        ))}
      </div>
      <QueryView
        query={list}
        loadingLabel="Loading transactions"
        isEmpty={(data) => data.pages[0].transactions.length === 0}
        empty={
          narrowed ? (
            <Empty title="No transactions match">
              <button
                type="button"
                onClick={() => {
                  setFilter("all");
                  setSearch("");
                  setText("");
                }}
              >
                Show all
              </button>
            </Empty>
          ) : (
            <Empty title="No transactions yet">
              <p>
                {canTopUp
                  ? "Top up to start paying at stalls."
                  : "Payments to your stall show up here."}
              </p>
            </Empty>
          )
        }
      >
        {(data) => (
          <>
            <div className="table-scroll">
              <table className="transactions">
                <thead>
                  <tr>
                    <th scope="col">Date</th>
                    <th scope="col">Place</th>
                    <th scope="col" className="num">
                      Amount
                    </th>
                    <th scope="col" className="num">
                      Balance after
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages
                    .flatMap((page) => page.transactions)
                    .map((t) => (
                      <tr key={t.id}>
                        <td className="nowrap">
                          {formatDay(t.createdAt)}
                          <span className="cell-sub muted small">
                            {formatTime(t.createdAt)}
                          </span>
                        </td>
                        <td>{t.place}</td>
                        <td
                          className={`num money ${t.amountPaise >= 0 ? "money-in" : "money-out"}`}
                        >
                          {t.amountPaise >= 0 ? "+" : "−"}
                          {rupees(Math.abs(t.amountPaise))}
                        </td>
                        <td className="num muted">
                          {rupees(t.balanceAfterPaise)}
                        </td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {list.hasNextPage && (
              <div className="more">
                <button
                  type="button"
                  onClick={() => list.fetchNextPage()}
                  disabled={list.isFetchingNextPage}
                >
                  {list.isFetchingNextPage ? "Loading…" : "Show older"}
                </button>
              </div>
            )}
          </>
        )}
      </QueryView>
    </Card>
  );
}
