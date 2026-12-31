import { Suspense, useEffect } from 'react';
import { Link, NavLink, Outlet } from 'react-router';
import { useAuth } from '../auth.jsx';
import { formatLongDay } from '../format.js';
import { roleLabel } from '../roles.js';
import { useTheme } from '../theme.js';
import Icon from './Icon.jsx';
import NotificationBell from './NotificationBell.jsx';
import { Loading } from './States.jsx';

// Every page that can appear in the side panel. `short` is the label in the
// phone tab bar where the full one does not fit. `permission` is checked as
// well as the role lists below, so a page never shows to someone the server
// would turn away.
const PAGES = {
  home: { to: '/home', label: 'Home', icon: 'home', permission: 'dashboard:view' },
  events: { to: '/events', label: 'Events', icon: 'calendar', permission: 'event:read' },
  schedule: { to: '/schedule', label: 'My schedule', short: 'Schedule', icon: 'clock', permission: 'event:register' },
  passes: { to: '/passes', label: 'My passes', short: 'Passes', icon: 'ticket', permission: 'event:register' },
  coupons: { to: '/coupons', label: 'Coupons', icon: 'tag', permission: 'coupon:buy' },
  desk: { to: '/desk', label: 'Coupon desk', short: 'Desk', icon: 'qr', permission: 'coupon:issue' },
  map: { to: '/map', label: 'Campus map', short: 'Map', icon: 'map' },
  wallet: { to: '/wallet', label: 'Wallet', icon: 'wallet', permission: 'wallet:use' },
  // Guests see the same page under the name the draft gave it; "Transactions"
  // is too wide for a phone's tab bar, so the tab there says Wallet.
  transactions: { to: '/wallet', label: 'Transactions', short: 'Wallet', icon: 'receipt', permission: 'wallet:use' },
  myEvents: { to: '/manage', label: 'My events', icon: 'star', permission: 'event:manage' },
  // Asking to host an event, and the room bookings that follow approval.
  eventRequests: {
    to: '/requests',
    label: 'Event requests',
    short: 'Requests',
    icon: 'clipboard',
    permission: 'booking:request',
  },
  // Who registered for the club's events, and their passes.
  registrations: {
    to: '/registrations',
    label: 'Registrations and passes',
    short: 'Passes',
    icon: 'list',
    permission: 'event:manage',
  },
  statistics: {
    to: '/statistics',
    label: 'Event statistics',
    short: 'Stats',
    icon: 'chart',
    permission: 'event:manage',
  },
  manageEvents: { to: '/manage', label: 'Manage events', short: 'Manage', icon: 'star', permission: 'event:manage' },
  bookings: { to: '/bookings', label: 'Bookings', icon: 'clipboard', permission: 'booking:read' },
  gate: { to: '/gate', label: 'Gate check-in', short: 'Gate', icon: 'scan', permission: 'checkin:scan' },
  rooms: { to: '/rooms', label: 'Rooms', icon: 'door', permission: 'room:manage' },
  users: { to: '/users', label: 'Users', icon: 'users', permission: 'user:manage' },
  money: { to: '/money', label: 'Money', icon: 'wallet', permission: 'money:read' },
  announcements: { to: '/announcements', label: 'Announcements', icon: 'megaphone', permission: 'announce:manage' },
  audit: { to: '/audit', label: 'Audit log', icon: 'list', permission: 'audit:read' },
  stalls: { to: '/stalls', label: 'Stalls', icon: 'store', permission: 'stall:read' },
  stall: { to: '/stall', label: 'Stall profile', short: 'Stall', icon: 'store', permission: 'stall:manage' },
  profile: { to: '/profile', label: 'Profile', icon: 'user' },
};

// The side panel for each kind of account, in the order it is shown.
const PANELS = {
  student: ['events', 'schedule', 'passes', 'wallet', 'coupons', 'stalls', 'map', 'profile'],
  visitor: ['events', 'passes', 'coupons', 'transactions', 'stalls', 'map', 'profile'],
  club: ['myEvents', 'eventRequests', 'registrations', 'statistics', 'events', 'profile'], // the gate is run by the fest admins
  // Stalls are paid outside the app, with paper coupons or by UPI.
  vendor: ['stall', 'events', 'profile'],
  // Admins work on a laptop, so their longer panel has no phone layout of its own.
  admin: [
    'home',
    'bookings',
    'manageEvents',
    'gate',
    'rooms',
    'users',
    'money',
    'statistics',
    'audit',
    'announcements',
    'events',
    'profile',
  ],
  coupon_desk: ['desk', 'events', 'profile'],
};
const DEFAULT_PANEL = ['events', 'profile'];

export function panelFor(user, can) {
  return (PANELS[user.role] ?? DEFAULT_PANEL)
    .map((key) => PAGES[key])
    .filter((page) => !page.permission || can(page.permission));
}

export default function Layout() {
  const { user, can, logout } = useAuth();
  const items = panelFor(user, can);

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <aside className="sidebar">
        <Link to="/" className="brand">
          <span className="brand-mark small" aria-hidden="true">
            K
          </span>
          Kaleido
        </Link>
        <nav className="nav" aria-label="Main">
          <ul>
            {items.map((item) => (
              <li key={item.label}>
                <NavLink to={item.to} className="nav-item">
                  <span className="nav-icon">
                    <Icon name={item.icon} />
                  </span>
                  <span className="nav-label">{item.label}</span>
                  {item.short && (
                    <span className="nav-short" aria-hidden="true">
                      {item.short}
                    </span>
                  )}
                </NavLink>
              </li>
            ))}
          </ul>
        </nav>
        <button type="button" className="nav-item sign-out" onClick={logout}>
          <span className="nav-icon">
            <Icon name="logout" />
          </span>
          <span className="nav-label">Log out</span>
        </button>
      </aside>

      <div className="main-col">
        <header className="topbar">
          <p className="day-chip">
            <Icon name="calendar" size={16} />
            <span>{formatLongDay(new Date())}</span>
          </p>
          <div className="topbar-actions">
            {can('notification:read') && <NotificationBell />}
            <ThemeToggle />
            <Link to="/profile" className="who">
              <span className="avatar" aria-hidden="true">
                {initials(user.fullName)}
              </span>
              <span className="who-text">
                <span className="who-name">{user.fullName}</span>
                <span className="who-role">{roleLabel(user)}</span>
              </span>
            </Link>
          </div>
        </header>
        <main id="main" className="content" tabIndex={-1}>
          <Suspense fallback={<Loading label="Loading page" />}>
            <Outlet />
          </Suspense>
        </main>
      </div>
    </div>
  );
}

function ThemeToggle() {
  const [theme, toggle] = useTheme();
  const dark = theme === 'dark';
  return (
    <button type="button" className="icon-button" aria-label="Dark mode" aria-pressed={dark} onClick={toggle}>
      <Icon name={dark ? 'sun' : 'moon'} />
    </button>
  );
}

function initials(name) {
  const parts = name.trim().split(/\s+/);
  const letters = parts.length > 1 ? parts[0][0] + parts.at(-1)[0] : parts[0].slice(0, 2);
  return letters.toUpperCase();
}

/** Sets the browser tab title, which screen readers also announce on navigation. */
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Kaleido` : 'Kaleido';
  }, [title]);
}
