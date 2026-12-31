import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const at = (day, time) => new Date(`${day}T${time}:00+05:30`).toISOString();
const account = (fields) => ({
  orgName: null,
  orgType: null,
  studentId: null,
  isActive: true,
  lastLoginAt: null,
  createdAt: at('2026-12-01', '10:00'),
  balancePaise: 0,
  ...fields,
});

const accounts = [
  account({ ...users.admin, lastLoginAt: at('2026-12-31', '09:00') }),
  account({
    id: 'u-riya',
    email: 'riya@kaleido.test',
    fullName: 'Riya Sharma',
    role: 'student',
    studentId: 'CS26BTECH0042',
    balancePaise: 25000,
    lastLoginAt: at('2026-12-30', '18:30'),
  }),
  account({ id: 'u-guest', email: 'guest@kaleido.test', fullName: 'Asha Guest', role: 'visitor' }),
  account({
    id: 'u-drama',
    email: 'drama@kaleido.test',
    fullName: 'Dramatics Lead',
    role: 'club',
    orgType: 'club',
    orgName: 'Dramatics Club',
  }),
  account({
    id: 'u-cse',
    email: 'cse@kaleido.test',
    fullName: 'CSE Coordinator',
    role: 'club',
    orgType: 'department',
    orgName: 'Department of Computer Science',
  }),
  account({ id: 'u-dosm', email: 'dosm@kaleido.test', fullName: 'DoSM Desk', role: 'coupon_desk', orgName: 'DoSM' }),
  account({
    id: 'u-chai',
    email: 'chai@kaleido.test',
    fullName: 'Chai Owner',
    role: 'vendor',
    orgName: 'Chai Corner',
    isActive: false,
  }),
];

async function openUsers(extra = {}) {
  const calls = fakeApi({
    ...signedInAs(users.admin),
    'GET /api/admin/users': () => ({ users: accounts }),
    'GET /api/admin/audit': () => ({ entries: [], nextCursor: null }),
    ...extra,
  });
  const user = userEvent.setup();
  renderApp('/users');
  await screen.findByRole('button', { name: 'Riya Sharma' });
  return { calls, user };
}

const statCard = (label) => screen.getByText(label, { selector: '.stat-card-label' }).closest('.stat-card');
const card = (name) => screen.getByRole('heading', { name }).closest('section');
const names = () =>
  within(screen.getByRole('region', { name: 'Every account' }))
    .getAllByRole('rowheader')
    .map((cell) => within(cell).getByRole('button').textContent);

describe('Users for admins', () => {
  it('counts the accounts on, with those switched off, and the students and guests', async () => {
    await openUsers();
    expect(statCard('Accounts')).toHaveTextContent('6');
    expect(statCard('Accounts')).toHaveTextContent('1 switched off');
    expect(statCard('Students')).toHaveTextContent('1');
    expect(statCard('Guests')).toHaveTextContent('1');
  });

  it('lists the accounts that are on, with role, student ID, wallet and last sign-in, and no organisation column', async () => {
    await openUsers();
    expect(names()).toEqual([
      'Fest Admin',
      'Riya Sharma',
      'Asha Guest',
      'Dramatics Lead',
      'CSE Coordinator',
      'DoSM Desk',
    ]);
    const table = screen.getByRole('region', { name: 'Every account' });
    expect(
      within(table)
        .getAllByRole('columnheader')
        .map((th) => th.textContent),
    ).toEqual(['Name', 'Role', 'Student ID', 'Wallet', 'Last sign-in', 'Status', 'Actions']);
    const riya = screen.getByRole('button', { name: 'Riya Sharma' }).closest('tr');
    expect(riya).toHaveTextContent('riya@kaleido.test');
    expect(riya).toHaveTextContent('Student');
    expect(riya).toHaveTextContent('CS26BTECH0042');
    expect(riya).toHaveTextContent('₹250');
    expect(riya).toHaveTextContent('30 Dec, 18:30');
    expect(screen.getByRole('button', { name: 'Asha Guest' }).closest('tr')).toHaveTextContent('Never');
    // The chips' words: a visitor is a guest, and the coupon desk is DoSM.
    expect(
      within(screen.getByRole('button', { name: 'Asha Guest' }).closest('tr')).getAllByRole('cell')[0],
    ).toHaveTextContent('Guest');
    expect(
      within(screen.getByRole('button', { name: 'DoSM Desk' }).closest('tr')).getAllByRole('cell')[0],
    ).toHaveTextContent('DoSM');
    // Your own account can't be switched off from here.
    const me = screen.getByRole('button', { name: 'Fest Admin' }).closest('tr');
    expect(within(me).queryByRole('button', { name: /Switch/ })).toBeNull();
    expect(me).toHaveTextContent('You');
  });

  it('narrows by role, with DoSM among the departments, and finds by name, email or student ID', async () => {
    const { user } = await openUsers();
    const roles = screen.getByRole('group', { name: 'Role' });

    await user.click(within(roles).getByRole('button', { name: 'Departments' }));
    expect(names()).toEqual(['CSE Coordinator', 'DoSM Desk']);
    await user.click(within(roles).getByRole('button', { name: 'Clubs' }));
    expect(names()).toEqual(['Dramatics Lead']);
    await user.click(within(roles).getByRole('button', { name: 'Vendors' }));
    expect(screen.getByText('No accounts match. Try another name or role.')).toBeInTheDocument();

    await user.click(screen.getByRole('switch', { name: 'Show switched off' }));
    expect(names()).toEqual(['Chai Owner']);
    expect(screen.getByRole('button', { name: 'Chai Owner' }).closest('tr')).toHaveClass('is-past');

    await user.click(within(roles).getByRole('button', { name: 'All' }));
    await user.type(screen.getByLabelText('Search'), 'cs26btech');
    expect(names()).toEqual(['Riya Sharma']);
    await user.clear(screen.getByLabelText('Search'));
    await user.type(screen.getByLabelText('Search'), 'drama@');
    expect(names()).toEqual(['Dramatics Lead']);
  });

  it('shows 100 accounts at a time', async () => {
    const many = Array.from({ length: 230 }, (_, i) =>
      account({ id: `u-${i}`, email: `s${i}@kaleido.test`, fullName: `Student ${i}`, role: 'student' }),
    );
    fakeApi({
      ...signedInAs(users.admin),
      'GET /api/admin/users': () => ({ users: many }),
    });
    const user = userEvent.setup();
    renderApp('/users');
    await screen.findByRole('button', { name: 'Student 0' });
    expect(names()).toHaveLength(100);
    expect(screen.getByText('Showing 100 of 230')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show 100 more' }));
    expect(names()).toHaveLength(200);
    await user.click(screen.getByRole('button', { name: 'Show 30 more' }));
    expect(names()).toHaveLength(230);
    expect(screen.queryByRole('button', { name: /more$/ })).toBeNull();
  });

  it('switches an account off and back on, and says why when it is refused', async () => {
    const { calls, user } = await openUsers({
      'PATCH /api/admin/users/:id': ({ params, body }) =>
        params.id === 'u-drama'
          ? apiError(409, 'last_admin', 'Dramatics Lead is the last admin, so their account stays on')
          : { ...accounts.find((a) => a.id === params.id), isActive: body.isActive },
    });

    await user.click(screen.getByRole('button', { name: 'Switch off Riya Sharma' }));
    const patch = calls.find((call) => call.method === 'PATCH');
    expect(patch.path).toBe('/api/admin/users/u-riya');
    expect(patch.body).toEqual({ isActive: false });

    await user.click(screen.getByRole('switch', { name: 'Show switched off' }));
    await user.click(screen.getByRole('button', { name: 'Switch on Chai Owner' }));
    expect(calls.filter((call) => call.method === 'PATCH').at(-1).body).toEqual({ isActive: true });

    await user.click(screen.getByRole('button', { name: 'Switch off Dramatics Lead' }));
    expect(await screen.findByText('Dramatics Lead is the last admin, so their account stays on')).toBeInTheDocument();
  });

  it('adds an account and shows its first password once', async () => {
    const added = account({
      id: 'u-new',
      email: 'quiz@kaleido.test',
      fullName: 'Quiz Lead',
      role: 'club',
      orgType: 'club',
      orgName: 'Quiz Club',
    });
    const list = [...accounts];
    const { calls, user } = await openUsers({
      'GET /api/admin/users': () => ({ users: list }),
      'POST /api/admin/users': () => {
        list.push(added);
        return { user: added, firstPassword: 'k7mq-x3rt-9wbe' };
      },
    });
    await user.click(screen.getByRole('button', { name: 'Add an account' }));
    const form = screen.getByRole('form', { name: 'Add an account' });
    // Guests have no organisation.
    expect(within(form).queryByLabelText('Club name')).toBeNull();

    await user.click(within(form).getByRole('radio', { name: 'Club' }));
    await user.click(within(form).getByRole('button', { name: 'Add account' }));
    expect(within(form).getByText('Give a name of at least 2 letters')).toBeInTheDocument();
    expect(calls.some((call) => call.method === 'POST')).toBe(false);

    await user.type(within(form).getByLabelText('Name'), 'Quiz Lead');
    await user.type(within(form).getByLabelText('Email'), 'quiz@kaleido.test');
    await user.click(within(form).getByRole('button', { name: 'Add account' }));
    expect(within(form).getByText('Give the club name')).toBeInTheDocument();
    await user.type(within(form).getByLabelText('Club name'), 'Quiz Club');
    await user.click(within(form).getByRole('button', { name: 'Add account' }));

    const post = calls.find((call) => call.method === 'POST');
    expect(post.path).toBe('/api/admin/users');
    expect(post.body).toEqual({
      kind: 'club',
      fullName: 'Quiz Lead',
      email: 'quiz@kaleido.test',
      orgName: 'Quiz Club',
    });
    const shown = await screen.findByRole('status');
    expect(shown).toHaveTextContent('Added Quiz Lead (Club)');
    expect(within(shown).getByLabelText('First password')).toHaveTextContent('k7mq-x3rt-9wbe');
    // The new account is the one shown in the account card.
    expect(await screen.findByRole('heading', { name: 'Quiz Lead' })).toBeInTheDocument();
    expect(card('Quiz Lead')).toHaveTextContent('Quiz Club');

    await user.click(within(shown).getByRole('button', { name: 'Done' }));
    expect(screen.queryByText('k7mq-x3rt-9wbe')).toBeNull();
  });

  it("shows a chosen account's details and its last ten actions in plain words", async () => {
    const { calls, user } = await openUsers({
      'GET /api/admin/audit': () => ({
        entries: [
          {
            id: 9,
            at: at('2026-12-30', '18:31'),
            action: 'wallet.topup',
            group: 'money',
            actor: null,
            subject: null,
            room: null,
            details: { amountPaise: 25000 },
          },
          {
            id: 8,
            at: at('2026-12-30', '18:30'),
            action: 'auth.login',
            group: 'signin',
            actor: null,
            subject: null,
            room: null,
            details: {},
          },
        ],
        nextCursor: 7,
      }),
    });
    expect(card('Account')).toHaveTextContent('Choose a name above');

    await user.click(screen.getByRole('button', { name: 'Riya Sharma' }));
    const detail = card('Riya Sharma');
    expect(within(detail).getByText('Student ID').nextSibling).toHaveTextContent('CS26BTECH0042');
    expect(within(detail).getByText('Organisation').nextSibling).toHaveTextContent('—');
    expect(within(detail).getByText('Joined').nextSibling).toHaveTextContent('1 Dec');
    expect(within(detail).getByText('Balance').nextSibling).toHaveTextContent('₹250');
    const actions = await within(detail).findAllByRole('listitem');
    expect(actions.map((item) => item.firstChild.textContent)).toEqual(['Topped up ₹250', 'Signed in']);
    const audit = calls.find((call) => call.path === '/api/admin/audit');
    expect(audit.query).toEqual({ actor: 'u-riya', limit: '10' });
  });

  it('counts the accounts of each role, on and switched off', async () => {
    await openUsers();
    const byRole = card('By role');
    const row = (label) => within(byRole).getByRole('rowheader', { name: label }).closest('tr');
    expect(row('Departments')).toHaveTextContent(/^Departments20$/);
    expect(row('Vendors')).toHaveTextContent(/^Vendors01$/);
    expect(row('Admins')).toHaveTextContent(/^Admins10$/);
  });

  it('is for admins only', async () => {
    const calls = fakeApi(signedInAs(users.club));
    renderApp('/users');
    expect(await screen.findByText('This page is not available for your account')).toBeInTheDocument();
    // Signing in, and the bell's unread count: nothing of the page itself.
    expect(calls.map((call) => call.path)).toEqual(['/api/auth/me', '/api/notifications/count']);
  });
});
