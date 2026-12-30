import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, reply, signedInAs, users } from '../test/fake-api.jsx';

describe('profile', () => {
  it("shows a club's name with the account", async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/profile');

    const card = (await screen.findByRole('heading', { name: 'Dramatics Club Lead' })).closest('section');
    expect(within(card).getByText('club@kaleido.test')).toBeInTheDocument();
    expect(within(card).getByText('Club', { selector: 'dt' }).nextElementSibling).toHaveTextContent('Dramatics Club');
    expect(within(card).getByText('Faculty adviser').nextElementSibling).toHaveTextContent('Demo Faculty Adviser');
    expect(within(card).queryByText('Student ID')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Change password' })).toHaveAttribute('href', '/account/password');
  });

  it("shows a student's ID number", async () => {
    fakeApi(signedInAs(users.student));
    renderApp('/profile');

    const card = (await screen.findByRole('heading', { name: 'Demo Student' })).closest('section');
    expect(within(card).getByText('Student ID').nextElementSibling).toHaveTextContent('DEMO26BTECH0001');
    expect(within(card).queryByText('Faculty adviser')).not.toBeInTheDocument();
  });

  it('tells people who pay what a stall and the desk see of them', async () => {
    fakeApi(signedInAs(users.visitor));
    renderApp('/profile');

    const card = await screen.findByRole('region', { name: 'Who sees what' });
    expect(within(card).getByText(/A stall you pay sees only your first name, the amount and the time/)).toBeInTheDocument();
    expect(within(card).getByText(/The DoSM desk sees your first name/)).toBeInTheDocument();
  });

  it('has no privacy note for an account that never pays', async () => {
    fakeApi(signedInAs(users.club));
    renderApp('/profile');

    expect(await screen.findByRole('heading', { name: 'Dramatics Club Lead' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Who sees what' })).not.toBeInTheDocument();
  });

  it('the old account address still opens it', async () => {
    fakeApi(signedInAs(users.student));
    renderApp('/account');

    expect(await screen.findByRole('heading', { name: 'Profile', level: 1 })).toBeInTheDocument();
  });

  it('signs out on every device, then on this one', async () => {
    const calls = fakeApi({ ...signedInAs(users.student), 'POST /api/auth/logout-all': () => reply(204) });
    const user = userEvent.setup();
    renderApp('/profile');

    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to Kaleido' })).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST' && call.path === '/api/auth/logout-all')).toBe(true);
    expect(localStorage.getItem('kaleido.token')).toBeNull();
  });

  it('stays signed in and says so when signing out everywhere fails', async () => {
    fakeApi({
      ...signedInAs(users.student),
      'POST /api/auth/logout-all': () => apiError(503, 'unavailable', 'The server is busy. Try again in a moment.'),
    });
    const user = userEvent.setup();
    renderApp('/profile');

    await user.click(await screen.findByRole('button', { name: 'Sign out everywhere' }));

    expect(await screen.findByText('The server is busy. Try again in a moment.')).toBeInTheDocument();
    expect(localStorage.getItem('kaleido.token')).not.toBeNull();
  });
});

describe('users (admin)', () => {
  it('lists every account with counts by kind', async () => {
    fakeApi({
      ...signedInAs(users.admin),
      'GET /api/admin/users': () => ({
        users: [
          { ...users.student, balancePaise: 25000, lastLoginAt: null },
          { ...users.visitor, balancePaise: 0, lastLoginAt: null },
          { ...users.club, lastLoginAt: null },
        ],
      }),
    });
    renderApp('/users');

    const table = await screen.findByRole('table');
    expect(within(table).getAllByRole('row')).toHaveLength(4);
    expect(within(table).getByText('₹250')).toBeInTheDocument();
    expect(screen.getByText('Accounts').nextElementSibling).toHaveTextContent('3');
    expect(screen.getByText('Students').nextElementSibling).toHaveTextContent('1');
  });

  it('is not offered to anyone else', async () => {
    const calls = fakeApi(signedInAs(users.club));
    renderApp('/users');

    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    expect(calls.map((call) => call.path)).toEqual(['/api/auth/me']);
  });
});

describe('campus map', () => {
  it('shows both maps with a description and the credit', async () => {
    fakeApi(signedInAs(users.visitor));
    renderApp('/map');

    expect(await screen.findByRole('img', { name: /whole campus/ })).toHaveAttribute('src', '/maps/campus-map.jpg');
    expect(screen.getByRole('img', { name: /academic area/ })).toHaveAttribute('src', '/maps/academic-blocks-map.jpg');
    expect(screen.getAllByText('Map by the Journalism Club')).toHaveLength(2);
    expect(screen.getAllByRole('link', { name: 'Open full size' })).toHaveLength(2);
  });
});

describe('log out on a phone', () => {
  it('is on the profile page, as the tab bar has no room for it', async () => {
    const calls = fakeApi(signedInAs(users.visitor));
    const user = userEvent.setup();
    renderApp('/profile');

    const security = (await screen.findByRole('heading', { name: 'Sign-in and security' })).closest('section');
    await user.click(within(security).getByRole('button', { name: 'Log out' }));

    expect(await screen.findByRole('heading', { name: 'Sign in to Kaleido' })).toBeInTheDocument();
    expect(calls.some((call) => call.path === '/api/auth/logout-all')).toBe(false);
  });
});
