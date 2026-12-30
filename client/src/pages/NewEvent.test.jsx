import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { eventPage } from '../test/fixtures.js';

const pending = eventPage({
  id: 'e-new',
  title: 'Hack the Fest',
  canManage: true,
  slots: [],
  review: { status: 'pending', note: null, at: null },
});

const requestRoutes = () => ({
  ...signedInAs(users.club),
  'POST /api/events': () => pending,
  'GET /api/events/:id': () => pending,
});

const posts = (calls) => calls.filter((call) => call.method === 'POST');

describe('requesting an event', () => {
  it('sends the type, fee and preferred time the API way, then shows the request waiting', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/manage/new');

    await user.type(await screen.findByLabelText('Event name'), 'Hack the Fest');
    await user.selectOptions(screen.getByLabelText('Type of event'), 'competition');
    await user.clear(screen.getByLabelText('Entry fee in rupees'));
    await user.type(screen.getByLabelText('Entry fee in rupees'), '200');
    expect(screen.getByText('This is a paid event, so every registration gets a pass anyway.')).toBeInTheDocument();
    const when = screen.getByRole('group', { name: 'When you would like it' });
    await user.type(within(when).getByLabelText('Preferred day'), '2030-01-15');
    await user.type(within(when).getByLabelText('Preferred time'), '18:00');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    const approval = (await screen.findByRole('heading', { name: 'Approval' })).closest('section');
    expect(approval).toHaveTextContent('Waiting for approval');
    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    // 18:00 in IST is 12:30 UTC.
    expect(posts(calls)[0].body).toEqual({
      title: 'Hack the Fest',
      eventType: 'competition',
      preferredStartsAt: '2030-01-15T12:30:00.000Z',
      details: '',
      feePaise: 20000,
      studentPasses: false,
    });
  });

  it('leaves the preferred time out when none is given', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/manage/new');

    await user.type(await screen.findByLabelText('Event name'), 'Open Mic Evening');
    await user.click(screen.getByRole('button', { name: 'Send request' }));

    await waitFor(() => expect(posts(calls)).toHaveLength(1));
    expect(posts(calls)[0].body).toMatchObject({ eventType: 'other', preferredStartsAt: null, feePaise: 0 });
  });

  it('needs a name, and a day for a preferred time', async () => {
    const calls = fakeApi(requestRoutes());
    const user = userEvent.setup();
    renderApp('/manage/new');

    await user.type(await screen.findByLabelText('Preferred time'), '18:00');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Give the event a name')).toBeInTheDocument();

    await user.type(screen.getByLabelText('Event name'), 'Hack the Fest');
    await user.click(screen.getByRole('button', { name: 'Send request' }));
    expect(await screen.findByText('Pick the day too, or clear the time')).toBeInTheDocument();
    expect(posts(calls)).toHaveLength(0);
  });
});
