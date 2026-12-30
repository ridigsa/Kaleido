// 'club' covers both clubs and departments (users.org_type says which).
// 'coupon_desk' is the Department of Sponsorship and Marketing (DoSM), the
// only body that issues coupons.
export const ROLES = Object.freeze(['student', 'visitor', 'club', 'vendor', 'admin', 'coupon_desk']);

// Who may do what, in one place. Routes ask for a permission (or a role),
// so changing policy never means hunting through route files.
// The columns make the policy easy to scan, so Prettier leaves this table alone.
// prettier-ignore
export const PERMISSIONS = Object.freeze({
  'wallet:use':      ['student', 'visitor', 'vendor'], // not clubs: they are paid outside the app
  'wallet:topup':    ['student', 'visitor'],
  'coupon:buy':      ['student', 'visitor'], // order, collect at the desk, see own coupons
  'coupon:issue':    ['coupon_desk'],       // set out offers and show the desk QR
  'qr:create':       ['student', 'visitor'], // show a QR to pay from wallet or with a coupon
  'qr:redeem':       ['vendor'],            // scan, verify and redeem that QR at a stall
  'room:read':       ['student', 'club', 'vendor', 'admin'],
  'room:manage':     ['admin'],
  'booking:request': ['club'],
  'booking:read':    ['club', 'admin'],     // clubs see their own, admins see all
  'booking:cancel':  ['club', 'admin'],     // clubs cancel their own, admins any
  'booking:review':  ['admin'],
  'event:read':      ['student', 'visitor', 'club', 'vendor', 'admin', 'coupon_desk'],
  'event:register':  ['student', 'visitor'],
  'event:manage':    ['club', 'admin'],     // organisers manage their own events, admins any
  'event:review':    ['admin'],             // approve or reject event requests
  'pass:manage':     ['club', 'admin'],     // revoke or reissue passes for those events
  'checkin:scan':    ['club', 'admin'],     // check people in at those events
  'dashboard:view':  ['admin'],
  'user:manage':     ['admin'],
  'audit:read':      ['admin'],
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
