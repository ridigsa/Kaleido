import { Suspense, useEffect } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useAuth } from '../auth.jsx';
import { roleClass, roleLabel } from '../roles.js';
import { Loading } from './States.jsx';

// Each page appears in the menu only for roles that may use it.
const NAV_ITEMS = [
  { to: '/events', label: 'Events', permission: 'event:read' },
  { to: '/schedule', label: 'My schedule', permission: 'event:register' },
  { to: '/manage', label: (user) => (user.role === 'admin' ? 'Manage events' : 'My events'), permission: 'event:manage' },
  { to: '/gate', label: 'Gate', permission: 'checkin:scan' },
  { to: '/bookings', label: 'Room bookings', permission: 'booking:read' },
  { to: '/account', label: 'Account' },
];

export default function Layout() {
  const { user, can, logout } = useAuth();
  const items = NAV_ITEMS.filter((item) => !item.permission || can(item.permission));

  return (
    <div className="shell">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark small" aria-hidden="true">
            K
          </span>{' '}
          Kaleido
        </div>
        <div className="who">
          <span className="who-name">{user.fullName}</span>
          <span className={`badge ${roleClass(user)}`}>{roleLabel(user)}</span>
          <button type="button" onClick={logout}>
            Sign out
          </button>
        </div>
        <nav className="nav" aria-label="Main">
          {items.map((item) => (
            <NavLink key={item.to} to={item.to} end={item.end}>
              {typeof item.label === 'function' ? item.label(user) : item.label}
            </NavLink>
          ))}
        </nav>
      </header>
      <main id="main" className="content" tabIndex={-1}>
        <Suspense fallback={<Loading label="Loading page" />}>
          <Outlet />
        </Suspense>
      </main>
    </div>
  );
}

/** Sets the browser tab title, which screen readers also announce on navigation. */
export function useDocumentTitle(title) {
  useEffect(() => {
    document.title = title ? `${title} · Kaleido` : 'Kaleido';
  }, [title]);
}
