// 'club' covers both clubs and departments (users.org_type says which).
// 'coupon_desk' is the Department of Sponsorship and Marketing (DoSM), the
// only body that issues coupons.
export const ROLES = Object.freeze(['student', 'visitor', 'club', 'vendor', 'admin', 'coupon_desk']);

// Who may do what, in one place. Routes ask for a permission (or a role),
// so changing policy never means hunting through route files.
// The columns make the policy easy to scan, so Prettier leaves this table alone.
// prettier-ignore
export const PERMISSIONS = Object.freeze({
  'wallet:use':        ['student', 'visitor'], // clubs and stalls are paid outside the app
  'wallet:topup':      ['student', 'visitor'],
  'coupon:buy':        ['student', 'visitor'], // order, collect at the desk, see own coupons
  'coupon:issue':      ['coupon_desk'],       // set out offers and show the desk QR
  'room:read':         ['student', 'club', 'vendor', 'admin'],
  'room:manage':       ['admin'],
  'booking:request':   ['club'],
  'booking:read':      ['club', 'admin'],     // clubs see their own, admins see all
  'booking:cancel':    ['club', 'admin'],     // clubs cancel their own, admins any
  'booking:review':    ['admin'],
  'event:read':        ['student', 'visitor', 'club', 'vendor', 'admin', 'coupon_desk'],
  'event:register':    ['student', 'visitor'],
  'event:manage':      ['club', 'admin'],     // organisers manage their own events, admins any
  'event:review':      ['admin'],             // approve or reject event requests
  'pass:manage':       ['club', 'admin'],     // look up and reissue passes (clubs: their own events)
  'checkin:scan':      ['admin'],             // the gate is run by the fest admins
  'stall:manage':      ['vendor'],            // a stall's details, hours and price list
  'stall:read':        ['student', 'visitor', 'club', 'vendor', 'admin', 'coupon_desk'],
  'dashboard:view':    ['admin'],
  'user:manage':       ['admin'],
  'audit:read':        ['admin'],
  'money:read':        ['admin'],             // the fest's money; clubs never see it
  'announce:manage':   ['admin'],             // post, change and end announcements; everyone reads their own
  'notification:read': ['student', 'visitor', 'club'], // what changed for them; admins have the waiting counts on Home
});

for (const [permission, roles] of Object.entries(PERMISSIONS)) {
  for (const role of roles) {
    if (!ROLES.includes(role)) throw new Error(`Permission ${permission} names unknown role ${role}`);
  }
}

export function roleHasPermission(role, permission) {
  return PERMISSIONS[permission]?.includes(role) ?? false;
}

export function permissionsFor(role) {
  return Object.keys(PERMISSIONS).filter((permission) => roleHasPermission(role, permission));
}
