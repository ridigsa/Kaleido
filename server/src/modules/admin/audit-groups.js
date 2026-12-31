/**
 * The groups the audit log is filtered by. The first rule an action matches
 * wins, so `event.fee_paid` counts as money, not events, and the sign-in
 * actions come before the rest of `auth.`. `qr.` is the stall-payment QRs
 * from before stall payments were taken out of the app; their rows remain.
 * Anything unmatched is `other`.
 */
export const AUDIT_GROUPS = [
  ['signin', { actions: ['auth.login', 'auth.login_failed', 'auth.logout_all'] }],
  ['accounts', { prefixes: ['auth.', 'user.'] }],
  ['money', { actions: ['event.fee_paid'], prefixes: ['wallet.', 'qr.'] }],
  ['events', { prefixes: ['event.', 'pass.', 'checkin.'] }],
  ['rooms', { prefixes: ['room.', 'booking.'] }],
  ['coupons', { prefixes: ['coupon.'] }],
  ['stalls', { prefixes: ['stall.'] }],
  ['announcements', { prefixes: ['announcement.'] }],
];

export const AUDIT_GROUP_KEYS = AUDIT_GROUPS.map(([key]) => key);
