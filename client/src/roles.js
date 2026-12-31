export const ROLE_LABELS = {
  student: 'Student',
  visitor: 'Visitor',
  club: 'Club',
  vendor: 'Vendor',
  admin: 'Admin',
  coupon_desk: 'Coupon desk',
};

/** The page someone lands on after signing in: Home for admins, Events for everyone else. */
export const landingFor = (user) => (user.role === 'admin' ? '/home' : '/events');

// Clubs and departments share the club role; org_type tells them apart.
export function roleLabel(user) {
  if (user.role === 'club' && user.orgType === 'department') return 'Department';
  return ROLE_LABELS[user.role] ?? user.role;
}

// One-click sign-in buttons on the login page. Shown in development, or in a
// build made with VITE_DEMO_LOGINS=true for the live demo. These match the
// accounts created by `npm run seed`.
export const DEMO_PASSWORD = 'Kaleido@2026';
export const DEMO_ACCOUNTS = [
  { role: 'student', label: 'Student', email: 'student@kaleido.test' },
  { role: 'visitor', label: 'Visitor', email: 'visitor@kaleido.test' },
  { role: 'club', label: 'Club', email: 'club@kaleido.test' },
  { role: 'club', label: 'Department', email: 'department@kaleido.test' },
  { role: 'vendor', label: 'Vendor', email: 'vendor@kaleido.test' },
  { role: 'admin', label: 'Admin', email: 'admin@kaleido.test' },
  { role: 'coupon_desk', label: 'DoSM', email: 'dosm@kaleido.test' },
];
export const SHOW_DEMO_LOGINS = import.meta.env.DEV || import.meta.env.VITE_DEMO_LOGINS === 'true';
