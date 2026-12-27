// 'club' covers both clubs and departments (users.org_type says which).
export const ROLES = Object.freeze(['student', 'visitor', 'club', 'vendor', 'admin']);

// Who may do what, in one place. Routes ask for a permission (or a role),
// so changing policy never means hunting through route files.
export const PERMISSIONS = Object.freeze({
  'wallet:use':      ['student', 'club', 'vendor'],
  'wallet:topup':    ['student', 'club'],
  'coupon:buy':      ['student'],
  'qr:create':       ['student', 'club'],   // show a QR to pay from wallet or with a coupon
  'qr:redeem':       ['vendor'],            // scan, verify and redeem that QR at a stall
  'room:read':       ['student', 'club', 'vendor', 'admin'],
  'room:manage':     ['admin'],
  'booking:request': ['club'],
  'booking:read':    ['club', 'admin'],     // clubs see their own, admins see all
  'booking:cancel':  ['club', 'admin'],     // clubs cancel their own, admins any
  'booking:review':  ['admin'],
  'guest:manage':    ['club', 'admin'],
  'pass:issue':      ['club', 'admin'],
  'checkin:scan':    ['club', 'admin'],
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
