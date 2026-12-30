import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { activePass, eventPage, registration, slot } from '../test/fixtures.js';

const slotRow = (name) => screen.getByText(name, { selector: '.slot-title span' }).closest('li');

describe('event page', () => {
  it('shows each slot as registered, ended, full or open', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/:id': () =>
        eventPage({
          feePaise: 15000,
          slots: [
            slot({ id: 's1', number: 1, isRegistered: true }),
            slot({ id: 's2', number: 2, hasEnded: true }),
            slot({ id: 's3', number: 3, isFull: true }),
            slot({ id: 's4', number: 4 }),
          ],
        }),
    });
    renderApp('/events/e1');

    expect(await screen.findByRole('heading', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(screen.getByText('Entry fee ₹150')).toBeInTheDocument();
    expect(within(slotRow('Slot 1')).getByText('Registered')).toBeInTheDocument();
    expect(within(slotRow('Slot 2')).getByText('Ended')).toBeInTheDocument();
    expect(within(slotRow('Slot 3')).getByText('Full')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: /^Register for/ })).toHaveLength(1);
    expect(screen.getByRole('button', { name: 'Register for Slot 4' })).toBeEnabled();
  });

  it('registers and points to the pass in My schedule', async () => {
    let registered = false;
    const calls = fakeApi({
      ...signedInAs(users.visitor),
      'GET /api/events/:id': () => eventPage({ slots: [slot({ isRegistered: registered })] }),
      'POST /api/events/:id/slots/:slotId/register': () => {
        registered = true;
        return registration({ pass: activePass });
      },
    });
    const user = userEvent.setup();
    renderApp('/events/e1');

    await user.click(await screen.findByRole('button', { name: 'Register for Slot 1' }));

    expect(await screen.findByRole('status')).toHaveTextContent('You are registered. Your pass and its QR code are in My schedule.');
    expect(await screen.findByText('Registered')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register for Slot 1' })).not.toBeInTheDocument();
    expect(calls.filter((call) => call.method === 'POST').map((call) => call.path)).toEqual(['/api/events/e1/slots/s1/register']);
  });

  it('asks before paying, then pays the fee from the wallet and registers', async () => {
    const calls = fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/:id': () => eventPage({ feePaise: 15000 }),
      'POST /api/events/:id/slots/:slotId/register': () => registration({ pass: activePass, feePaise: 15000 }),
    });
    const user = userEvent.setup();
    renderApp('/events/e1');

    expect(await screen.findByText('Paid from the wallet on registering. No refunds.')).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: 'Register for Slot 1' }));
    const confirm = screen.getByRole('group', { name: 'Pay for Slot 1' });
    expect(confirm).toHaveTextContent('₹150 comes out of your wallet now.');
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    // Cancel sends nothing; a second go pays.
    await user.click(within(confirm).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('group', { name: 'Pay for Slot 1' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Register for Slot 1' }));
    await user.click(screen.getByRole('button', { name: 'Pay ₹150 and register' }));

    expect(await screen.findByRole('status')).toHaveTextContent('You are registered. ₹150 was paid from your wallet. Your pass');
    expect(calls.filter((call) => call.method === 'POST')).toHaveLength(1);
  });

  it('links to the wallet when the balance is too low for the fee', async () => {
    fakeApi({
      ...signedInAs(users.visitor),
      'GET /api/events/:id': () => eventPage({ feePaise: 15000 }),
      'POST /api/events/:id/slots/:slotId/register': () => apiError(409, 'insufficient_funds', 'Not enough balance in the wallet'),
    });
    const user = userEvent.setup();
    renderApp('/events/e1');

    await user.click(await screen.findByRole('button', { name: 'Register for Slot 1' }));
    await user.click(screen.getByRole('button', { name: 'Pay ₹150 and register' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('There is not enough in your wallet for the entry fee.');
    expect(within(alert).getByRole('link', { name: 'Top up your wallet' })).toHaveAttribute('href', '/wallet');
  });

  it('says when no pass is needed', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/:id': () => eventPage(),
      'POST /api/events/:id/slots/:slotId/register': () => registration({ pass: null }),
    });
    const user = userEvent.setup();
    renderApp('/events/e1');

    await user.click(await screen.findByRole('button', { name: 'Register for Slot 1' }));

    expect(await screen.findByRole('status')).toHaveTextContent('No pass is needed for this event.');
  });

  it('explains a slot that filled up first, and shows it as full', async () => {
    let full = false;
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/:id': () => eventPage({ slots: [slot({ isFull: full })] }),
      'POST /api/events/:id/slots/:slotId/register': () => {
        full = true;
        return apiError(409, 'slot_full', 'This slot is full', { requestId: 'req-full' });
      },
    });
    const user = userEvent.setup();
    renderApp('/events/e1');

    await user.click(await screen.findByRole('button', { name: 'Register for Slot 1' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This slot filled up just before you.');
    expect(alert).toHaveTextContent('slot_full');
    expect(alert).toHaveTextContent('req-full');
    expect(await screen.findByText('Full')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Register for Slot 1' })).not.toBeInTheDocument();
  });

  it('shows organisers the seat count and the 95% warning', async () => {
    fakeApi({
      ...signedInAs(users.club),
      'GET /api/events/:id': () =>
        eventPage({
          canManage: true,
          settingsLocked: true,
          slots: [
            slot({
              registered: 96,
              capacity: 100,
              nearlyFull: true,
              warning: 'Slot 1 is 96/100 full. Consider booking a bigger room.',
              bookingId: 'b1',
            }),
          ],
        }),
    });
    renderApp('/events/e1');

    expect(await screen.findByText('96 of 100 seats taken')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Slot 1 is 96/100 full. Consider booking a bigger room.');
    expect(screen.queryByRole('button', { name: /^Register/ })).not.toBeInTheDocument();
  });

  it('shows attendees no seat numbers or warning', async () => {
    fakeApi({ ...signedInAs(users.student), 'GET /api/events/:id': () => eventPage() });
    renderApp('/events/e1');

    await screen.findByRole('button', { name: 'Register for Slot 1' });
    expect(screen.queryByText(/seats taken/)).not.toBeInTheDocument();
    expect(screen.queryByRole('note')).not.toBeInTheDocument();
  });

  it('says so when the event does not exist', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'GET /api/events/:id': () => apiError(404, 'event_not_found', 'Event not found'),
    });
    renderApp('/events/e404');

    expect(await screen.findByText('Event not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'See all events' })).toHaveAttribute('href', '/events');
  });
});
