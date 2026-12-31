import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it } from 'vitest';
import { fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

beforeEach(() => {
  delete document.documentElement.dataset.theme;
});

async function panelLinks() {
  const nav = await screen.findByRole('navigation', { name: 'Main' });
  return within(nav)
    .getAllByRole('link')
    .map((link) => link.querySelector('.nav-label').textContent);
}

describe('side panel', () => {
  it.each([
    ['student', ['Events', 'My schedule', 'My passes', 'Wallet', 'Coupons', 'Stalls', 'Campus map', 'Profile']],
    ['visitor', ['Events', 'My passes', 'Coupons', 'Transactions', 'Stalls', 'Campus map', 'Profile']],
    ['dosm', ['Coupon desk', 'Events', 'Profile']],
    ['club', ['My events', 'Event requests', 'Registrations and passes', 'Event statistics', 'Events', 'Profile']],
    ['vendor', ['Stall profile', 'Events', 'Profile']],
    [
      'admin',
      [
        'Home',
        'Bookings',
        'Manage events',
        'Gate check-in',
        'Rooms',
        'Users',
        'Money',
        'Event statistics',
        'Audit log',
        'Announcements',
        'Events',
        'Profile',
      ],
    ],
  ])('shows a %s only their own pages, in order', async (role, expected) => {
    fakeApi(signedInAs(users[role]));
    renderApp('/profile');

    expect(await panelLinks()).toEqual(expected);
  });

  it('marks the page you are on', async () => {
    fakeApi(signedInAs(users.student));
    renderApp('/map');

    const nav = await screen.findByRole('navigation', { name: 'Main' });
    expect(within(nav).getByRole('link', { name: 'Campus map' })).toHaveAttribute('aria-current', 'page');
    expect(within(nav).getByRole('link', { name: 'Events' })).not.toHaveAttribute('aria-current');
  });

  it('logs out from the bottom of the panel', async () => {
    fakeApi(signedInAs(users.student));
    const user = userEvent.setup();
    renderApp('/map');

    await user.click(await screen.findByRole('button', { name: 'Log out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to Kaleido' })).toBeInTheDocument();
    expect(localStorage.getItem('kaleido.token')).toBeNull();
  });
});

describe('top bar', () => {
  it('switches to dark mode and remembers it on this device', async () => {
    fakeApi(signedInAs(users.visitor));
    const user = userEvent.setup();
    renderApp('/profile');

    const toggle = await screen.findByRole('button', { name: 'Dark mode' });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');

    await user.click(toggle);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(localStorage.getItem('kaleido.theme')).toBe('dark');

    await user.click(toggle);
    expect(document.documentElement.dataset.theme).toBe('light');
    expect(localStorage.getItem('kaleido.theme')).toBe('light');
  });

  it('links the name and avatar to the profile', async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/events');

    const who = await screen.findByRole('link', { name: /Dramatics Club Lead/ });
    expect(who).toHaveAttribute('href', '/profile');
    expect(who).toHaveTextContent('Club');
  });
});
