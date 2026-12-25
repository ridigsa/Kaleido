export const ROLE_LABELS = {
  student: 'Student',
  club: 'Club',
  vendor: 'Vendor',
  admin: 'Admin',
};

// One-click sign-in buttons on the login page. Shown in development, or in a
// build made with VITE_DEMO_LOGINS=true for the live demo. These match the
// accounts created by `npm run seed`.
export const DEMO_PASSWORD = 'Kaleido@2026';
export const DEMO_ACCOUNTS = [
  { role: 'student', email: 'student@kaleido.test' },
  { role: 'club', email: 'club@kaleido.test' },
  { role: 'vendor', email: 'vendor@kaleido.test' },
  { role: 'admin', email: 'admin@kaleido.test' },
];
export const SHOW_DEMO_LOGINS = import.meta.env.DEV || import.meta.env.VITE_DEMO_LOGINS === 'true';
