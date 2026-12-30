// Shapes the events API returns, with defaults that tests override. Times
// are UTC; 12:30Z is 18:00 in IST, the fest's time zone.

export const host = { id: 'u-club', name: 'Dramatics Club Lead', orgName: 'Dramatics Club', orgType: 'club' };

export function eventCard(overrides = {}) {
  return {
    id: 'e1',
    title: 'Street Play Night',
    eventType: 'performance',
    host,
    feePaise: 0,
    startsAt: '2027-01-15T12:30:00.000Z',
    endsAt: '2027-01-15T14:30:00.000Z',
    slotCount: 1,
    venues: ['Open Air Theatre'],
    posterUrl: null,
    headliner: false,
    seatsLeft: 40,
    fillingFast: false,
    liveNow: false,
    ...overrides,
  };
}

export function slot(overrides = {}) {
  return {
    id: 's1',
    number: 1,
    startsAt: '2027-01-15T12:30:00.000Z',
    endsAt: '2027-01-15T14:30:00.000Z',
    venue: { roomId: 'r1', name: 'Open Air Theatre', building: 'Main campus' },
    isFull: false,
    hasEnded: false,
    isRegistered: false,
    ...overrides,
  };
}

/** An approved event's review, as its host and admins see it. */
export const approvedReview = { status: 'approved', note: null, at: '2027-01-02T05:00:00.000Z' };

export function eventPage(overrides = {}) {
  // The host and admins also see where the request stands.
  const organiserView = overrides.canManage
    ? { settingsLocked: false, preferredStartsAt: null, review: approvedReview }
    : {};
  return {
    id: 'e1',
    title: 'Street Play Night',
    eventType: 'performance',
    details: 'Three short plays on the lawn.',
    host,
    feePaise: 0,
    studentPasses: false,
    posterUrl: null,
    canManage: false,
    slots: [slot()],
    ...organiserView,
    ...overrides,
  };
}

export function registration(overrides = {}) {
  return {
    id: 'reg1',
    registeredAt: '2027-01-10T05:00:00.000Z',
    feePaise: 0,
    event: { id: 'e1', title: 'Street Play Night', host: { name: host.name, orgName: host.orgName } },
    slot: {
      id: 's1',
      startsAt: '2027-01-15T12:30:00.000Z',
      endsAt: '2027-01-15T14:30:00.000Z',
      hasEnded: false,
      venue: { name: 'Open Air Theatre', building: 'Main campus' },
    },
    pass: null,
    ...overrides,
  };
}

export const activePass = {
  id: 'p1',
  code: '3F9A2-7C41B',
  status: 'active',
  version: 1,
  token: 'KLP1.p1.1.1800000000.nonce.signature',
  expiresAt: '2027-01-15T14:30:00.000Z',
};
