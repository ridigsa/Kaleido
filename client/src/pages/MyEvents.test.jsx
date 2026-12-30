import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';
import { approvedReview, eventCard, eventPage, host, slot } from '../test/fixtures.js';

const waiting = { status: 'pending', note: null, at: null };
const turnedDown = { status: 'rejected', note: 'Clashes with the main stage show', at: '2027-01-02T05:00:00.000Z' };

// The club's own list, as the organiser sees it: reviews and seat totals included.
const mine = (overrides) =>
  eventCard({ review: approvedReview, preferredStartsAt: null, seats: { registered: 0, capacity: 0 }, ...overrides });

const clubEvents = [
  mine({ id: 'e1', title: 'Street Play Night', liveNow: true, seats: { registered: 70, capacity: 100 } }),
  mine({ id: 'e2', title: 'Open Mic Evening', startsAt: null, endsAt: null, slotCount: 0, venues: [] }),
  mine({
    id: 'e3',
    title: 'Poetry Slam',
    startsAt: '2020-01-15T12:30:00.000Z',
    endsAt: '2020-01-15T14:30:00.000Z',
    seats: { registered: 30, capacity: 100 },
  }),
  mine({
    id: 'e4',
    title: 'Robotics Showcase',
    review: waiting,
    startsAt: null,
    endsAt: null,
    slotCount: 0,
    venues: [],
    preferredStartsAt: '2030-01-16T09:30:00.000Z',
  }),
  mine({
    id: 'e5',
    title: 'Midnight Bonfire Jam',
    review: turnedDown,
    startsAt: null,
    endsAt: null,
    slotCount: 0,
    venues: [],
  }),
  mine({
    id: 'e6',
    title: 'Quiz Night',
    startsAt: '2030-01-17T12:30:00.000Z',
    endsAt: '2030-01-17T14:30:00.000Z',
    seats: { registered: 0, capacity: 50 },
  }),
];

const otherHost = { id: 'u-photo', name: 'Photography Society Lead', orgName: 'Photography Society', orgType: 'club' };
const everyone = [
  eventCard({ id: 'e9', title: 'Photo Walk', host: otherHost }),
  eventCard({ id: 'e1', title: 'Street Play Night', host }),
];

const organiserSlot = (overrides) =>
  slot({
    startsAt: '2030-01-15T12:30:00.000Z',
    endsAt: '2030-01-15T14:30:00.000Z',
    venue: { roomId: 'r1', name: 'Library Lawns Stage', building: null },
    bookingId: 'b-lawns',
    registered: 96,
    capacity: 100,
    nearlyFull: true,
    warning: 'Slot 1 is 96/100 full. Consider booking a bigger room.',
    ...overrides,
  });

const pages = {
  e1: eventPage({ id: 'e1', canManage: true, slots: [organiserSlot()] }),
  e4: eventPage({
    id: 'e4',
    title: 'Robotics Showcase',
    canManage: true,
    slots: [],
    review: waiting,
    preferredStartsAt: '2030-01-16T09:30:00.000Z',
  }),
};

const footfall = {
  event: { id: 'e1', title: 'Street Play Night' },
  total: { checkedIn: 40, registeredWithoutPass: 25, footfall: 65 },
  bySlot: [
    {
      slotId: 's1',
      number: 1,
      startsAt: '2030-01-15T12:30:00.000Z',
      endsAt: '2030-01-15T14:30:00.000Z',
      venue: 'Library Lawns Stage',
      registered: 70,
      capacity: 100,
      checkedIn: 40,
      registeredWithoutPass: 25,
      footfall: 65,
    },
  ],
  byHour: [],
};

const list = (events) => ({ events, page: 1, pageSize: 50, total: events.length });

function clubRoutes() {
  return {
    ...signedInAs(users.club),
    'GET /api/events': ({ query }) => list(query.mine === 'true' ? clubEvents : everyone),
    'GET /api/events/:id': ({ params }) => pages[params.id],
    'GET /api/events/:id/footfall': () => footfall,
    'GET /api/bookings': () => ({ bookings: [] }),
  };
}

const card = (name) => screen.getByRole('heading', { name }).closest('section');
const stat = (label) => screen.getByText(label, { selector: 'dt' }).closest('.stat-card');
const tile = (name) => screen.getByRole('link', { name }).closest('li');

describe('my events', () => {
  it('shows each event as a tile with where it is, and opens the one on now', async () => {
    fakeApi(clubRoutes());
    renderApp('/manage');

    const tiles = (await screen.findByRole('heading', { name: 'Your events' })).closest('section');
    expect(await within(tiles).findAllByRole('listitem')).toHaveLength(6);
    expect(tile('Street Play Night')).toHaveTextContent('Live');
    expect(tile('Open Mic Evening')).toHaveTextContent('Draft');
    expect(tile('Open Mic Evening')).toHaveTextContent('No room yet');
    expect(tile('Poetry Slam')).toHaveTextContent('Done');
    expect(tile('Robotics Showcase')).toHaveTextContent('Waiting for approval');
    expect(tile('Robotics Showcase')).toHaveTextContent('Preferred');
    expect(tile('Midnight Bonfire Jam')).toHaveTextContent('Not approved');
    expect(tile('Quiz Night')).toHaveTextContent('Published');

    // 100 registrations over 250 seats.
    expect(stat('Live now')).toHaveTextContent('1');
    expect(stat('Seats filled')).toHaveTextContent('40%');
    expect(stat('Registrations')).toHaveTextContent('100');

    // The event on now opens below, with its slots and footfall.
    expect(screen.getByRole('link', { name: 'Street Play Night' })).toHaveAttribute('aria-current', 'true');
    const selected = (await screen.findByRole('heading', { name: 'Street Play Night', level: 2 })).closest('section');
    expect(within(selected).getByText('Three short plays on the lawn.')).toBeInTheDocument();
    expect(within(selected).getByRole('row', { name: /Slot 1/ })).toHaveTextContent('Library Lawns Stage10096');
    expect(within(selected).getByRole('link', { name: 'Edit details' })).toHaveAttribute('href', '/manage/e1');

    // The 95% note sits with the footfall, not twice.
    const footfallCard = card('Footfall');
    expect(await within(footfallCard).findByText('40 of 70 checked in')).toBeInTheDocument();
    expect(within(footfallCard).getByText('25 registered with no pass needed')).toBeInTheDocument();
    expect(within(footfallCard).getByRole('note')).toHaveTextContent('Slot 1 is 96/100 full.');
    expect(within(footfallCard).getByRole('link', { name: 'Book a bigger room' }).getAttribute('href')).toMatch(
      /^\/bookings\/new\?event=e1&/,
    );
    expect(within(selected).queryByRole('note')).not.toBeInTheDocument();
  });

  it('opens a picked request below, with no slots until an admin approves it', async () => {
    // jsdom does not scroll; record where the page is asked to go.
    const scrolledTo = [];
    Element.prototype.scrollIntoView = function () {
      scrolledTo.push(this.querySelector('h2')?.textContent);
    };
    fakeApi(clubRoutes());
    const user = userEvent.setup();
    renderApp('/manage');

    await screen.findByRole('heading', { name: 'Street Play Night', level: 2 });
    await user.click(screen.getByRole('link', { name: 'Robotics Showcase' }));

    expect(screen.getByRole('link', { name: 'Robotics Showcase' })).toHaveAttribute('aria-current', 'true');
    const selected = (await screen.findByRole('heading', { name: 'Robotics Showcase', level: 2 })).closest('section');
    expect(selected).toHaveTextContent('Waiting for an admin to approve it. Rooms and slots come after that.');
    expect(within(selected).queryByRole('table')).not.toBeInTheDocument();
    expect(card('Footfall')).toHaveTextContent('Footfall shows here once the event is approved and has slots.');
    // Only the picked event is brought into view, once it has loaded.
    expect(scrolledTo).toEqual(['Robotics Showcase']);
    delete Element.prototype.scrollIntoView;
  });

  it("switches to every club's upcoming events, to look at only", async () => {
    fakeApi(clubRoutes());
    const user = userEvent.setup();
    renderApp('/manage');

    await screen.findByRole('link', { name: 'Quiz Night' });
    await user.click(screen.getByRole('button', { name: 'All clubs' }));

    const tiles = (await screen.findByRole('heading', { name: 'All clubs' })).closest('section');
    expect(within(tiles).getByRole('button', { name: 'All clubs' })).toHaveAttribute('aria-pressed', 'true');
    expect(await within(tiles).findByRole('link', { name: 'Photo Walk' })).toHaveAttribute('href', '/events/e9');
    expect(tile('Photo Walk')).toHaveTextContent('Photography Society');
    expect(screen.queryByRole('heading', { name: 'Footfall' })).not.toBeInTheDocument();
  });

  it('gives admins the waiting requests and every upcoming event, without the switch', async () => {
    fakeApi({
      ...signedInAs(users.admin),
      'GET /api/events': ({ query }) =>
        list(
          query.review === 'pending'
            ? [
                mine({
                  id: 'e4',
                  title: 'Robotics Showcase',
                  review: waiting,
                  startsAt: null,
                  endsAt: null,
                  slotCount: 0,
                }),
              ]
            : [mine({ id: 'e1', title: 'Street Play Night' })],
        ),
      'GET /api/events/:id': ({ params }) => pages[params.id],
      'GET /api/events/:id/footfall': () => footfall,
      'GET /api/bookings': () => ({ bookings: [] }),
    });
    renderApp('/manage');

    const waitingCard = (await screen.findByRole('heading', { name: 'Waiting for approval' })).closest('section');
    expect(await within(waitingCard).findByRole('link', { name: 'Robotics Showcase' })).toHaveAttribute(
      'href',
      '/manage/e4',
    );
    const upcoming = card('Upcoming events');
    expect(await within(upcoming).findByRole('link', { name: 'Street Play Night' })).toBeInTheDocument();
    expect(tile('Street Play Night')).toHaveTextContent('Dramatics Club');
    expect(screen.queryByRole('group', { name: 'Whose events' })).not.toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Request an event' })).not.toBeInTheDocument();
  });
});
