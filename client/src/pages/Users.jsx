import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { describeAction } from '../audit.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime } from '../format.js';
import { roleLabel } from '../roles.js';

const number = new Intl.NumberFormat('en-IN');
const SHOWN_AT_ONCE = 100;

// The chips, and the By role card, in this order. Departments include DoSM.
export const ROLE_GROUPS = [
  ['student', 'Students'],
  ['visitor', 'Guests'],
  ['club', 'Clubs'],
  ['department', 'Departments'],
  ['vendor', 'Vendors'],
  ['admin', 'Admins'],
];

export function roleGroup(user) {
  if (user.role === 'club') return user.orgType === 'department' ? 'department' : 'club';
  if (user.role === 'coupon_desk') return 'department';
  return user.role;
}

/** Search is by name, email or student ID, anywhere in them. */
function matches(user, { group, search, showOff }) {
  if (!showOff && !user.isActive) return false;
  if (group && roleGroup(user) !== group) return false;
  const words = search.trim().toLowerCase();
  return !words || `${user.fullName} ${user.email} ${user.studentId ?? ''}`.toLowerCase().includes(words);
}

// The words the chips use: visitors are guests here, and the coupon desk is DoSM.
const accountRole = (user) =>
  user.role === 'visitor' ? 'Guest' : user.role === 'coupon_desk' ? 'DoSM' : roleLabel(user);

const when = (iso) => (iso ? `${formatDay(iso)}, ${formatTime(iso)}` : 'Never');

// The kinds of account an admin can add. Students come from the list loaded before the fest.
const ACCOUNT_KINDS = [
  ['guest', 'Guest', null],
  ['club', 'Club', 'Club name'],
  ['department', 'Department', 'Department name'],
  ['vendor', 'Vendor', 'Stall name'],
];

/**
 * Admins: every account, found by role, name, email or student ID; switched
 * off and back on; guest, club, department and vendor accounts added with a
 * first password; and one account's details with its last ten actions.
 */
export default function Users() {
  useDocumentTitle('Users');
  const { user: me } = useAuth();
  const [group, setGroup] = useState('');
  const [search, setSearch] = useState('');
  const [showOff, setShowOff] = useState(false);
  const [shown, setShown] = useState(SHOWN_AT_ONCE);
  const [adding, setAdding] = useState(false);
  const [selectedId, setSelectedId] = useState(null);
  const ids = { search: useId(), showOff: useId() };

  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api('/admin/users') });
  const all = users.data?.users ?? [];
  const switchedOff = all.filter((user) => !user.isActive).length;
  const count = (key) => all.filter((user) => user.isActive && roleGroup(user) === key).length;
  const filters = { group, search, showOff };
  const narrow = (change) => {
    change();
    setShown(SHOWN_AT_ONCE);
  };
  const selected = all.find((user) => user.id === selectedId);

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="Every account, and the few things you can do to one."
        actions={
          <button type="button" className="primary" aria-expanded={adding} onClick={() => setAdding(!adding)}>
            {adding ? 'Close' : 'Add an account'}
          </button>
        }
        stats={
          users.data && (
            <>
              <StatCard
                icon="users"
                label="Accounts"
                value={number.format(all.length - switchedOff)}
                hint={switchedOff > 0 ? `${number.format(switchedOff)} switched off` : 'All switched on'}
              />
              <StatCard icon="user" label="Students" value={number.format(count('student'))} />
              <StatCard icon="ticket" label="Guests" value={number.format(count('visitor'))} />
            </>
          )
        }
      />

      {adding && <AddAccount onAdded={(user) => setSelectedId(user.id)} />}

      <div className="filter-bar user-filters" role="search" aria-label="Find accounts">
        <div className="chip-row" role="group" aria-label="Role">
          {[['', 'All'], ...ROLE_GROUPS].map(([value, label]) => (
            <button
              key={label}
              type="button"
              className="chip"
              aria-pressed={group === value}
              onClick={() => narrow(() => setGroup(value))}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="switch-field" htmlFor={ids.showOff}>
          <input
            id={ids.showOff}
            type="checkbox"
            role="switch"
            checked={showOff}
            onChange={(e) => narrow(() => setShowOff(e.target.checked))}
          />
          Show switched off
        </label>
        <div className="field">
          <label htmlFor={ids.search}>Search</label>
          <input
            id={ids.search}
            type="search"
            value={search}
            maxLength={100}
            placeholder="Name, email or student ID"
            onChange={(e) => narrow(() => setSearch(e.target.value))}
          />
        </div>
      </div>

      <Card title="Accounts" subtitle="Switching an account off signs it out everywhere until it is switched back on.">
        <QueryView
          query={users}
          loadingLabel="Loading accounts"
          isEmpty={(data) => data.users.length === 0}
          empty={<Empty title="No accounts yet" />}
        >
          {(data) => {
            const found = data.users.filter((user) => matches(user, filters));
            if (found.length === 0) return <p className="muted small">No accounts match. Try another name or role.</p>;
            return (
              <>
                <AccountTable
                  accounts={found.slice(0, shown)}
                  myId={me.id}
                  selectedId={selectedId}
                  onSelect={setSelectedId}
                />
                <div className="more">
                  <p className="muted small">
                    Showing {number.format(Math.min(shown, found.length))} of {number.format(found.length)}
                  </p>
                  {found.length > shown && (
                    <button type="button" onClick={() => setShown(shown + SHOWN_AT_ONCE)}>
                      Show {number.format(Math.min(SHOWN_AT_ONCE, found.length - shown))} more
                    </button>
                  )}
                </div>
              </>
            );
          }}
        </QueryView>
      </Card>

      <div className="split-row even">
        <AccountDetail account={selected} />
        <ByRole accounts={all} query={users} />
      </div>
    </>
  );
}

function AccountTable({ accounts, myId, selectedId, onSelect }) {
  return (
    <div className="table-scroll tall-scroll" tabIndex={0} role="region" aria-label="Every account">
      <table className="user-table">
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Role</th>
            <th scope="col">Student ID</th>
            <th scope="col" className="num">
              Wallet
            </th>
            <th scope="col">Last sign-in</th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="visually-hidden">Actions</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {accounts.map((account) => (
            <AccountRow
              key={account.id}
              account={account}
              isMe={account.id === myId}
              isSelected={account.id === selectedId}
              onSelect={() => onSelect(account.id)}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function useAccountSwitch(id) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (isActive) => api(`/admin/users/${id}`, { method: 'PATCH', body: { isActive } }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      queryClient.invalidateQueries({ queryKey: ['audit'] });
    },
  });
}

function AccountRow({ account, isMe, isSelected, onSelect }) {
  const change = useAccountSwitch(account.id);
  const classes = [account.isActive ? '' : 'is-past', isSelected ? 'is-open' : ''].filter(Boolean).join(' ');
  return (
    <>
      <tr className={classes || undefined}>
        <th scope="row">
          <button type="button" className="link-button" aria-pressed={isSelected} onClick={onSelect}>
            {account.fullName}
          </button>
          <span className="cell-sub muted small">{account.email}</span>
        </th>
        <td>{accountRole(account)}</td>
        <td>{account.studentId ?? '—'}</td>
        <td className="num">{formatRupees(account.balancePaise ?? 0, { zero: '₹0' })}</td>
        <td className="nowrap">{when(account.lastLoginAt)}</td>
        <td>{account.isActive ? 'On' : 'Off'}</td>
        <td className="row-actions">
          {isMe ? (
            <span className="muted small">You</span>
          ) : (
            <button
              type="button"
              className={account.isActive ? 'danger' : undefined}
              aria-label={`${account.isActive ? 'Switch off' : 'Switch on'} ${account.fullName}`}
              disabled={change.isPending}
              onClick={() => change.mutate(!account.isActive)}
            >
              {account.isActive ? 'Switch off' : 'Switch on'}
            </button>
          )}
        </td>
      </tr>
      {change.isError && (
        <tr className="is-open">
          <td colSpan={7}>
            <ErrorState error={change.error} />
          </td>
        </tr>
      )}
    </>
  );
}

const EMPTY_ACCOUNT = { kind: 'guest', fullName: '', email: '', orgName: '' };

function accountProblem(form) {
  if (form.fullName.trim().length < 2) return 'Give a name of at least 2 letters';
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) return 'Give a real email';
  if (form.kind !== 'guest' && form.orgName.trim().length < 2) {
    return `Give the ${ACCOUNT_KINDS.find(([kind]) => kind === form.kind)[2].toLowerCase()}`;
  }
  return null;
}

function AddAccount({ onAdded }) {
  const id = useId();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_ACCOUNT);
  const [checked, setChecked] = useState(false);
  const add = useMutation({
    mutationFn: (account) => api('/admin/users', { method: 'POST', body: account }),
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['admin', 'users'] });
      onAdded(data.user);
    },
  });
  const problem = accountProblem(form);
  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value });
  const orgLabel = ACCOUNT_KINDS.find(([kind]) => kind === form.kind)[2];

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (problem) return;
    add.mutate(
      {
        kind: form.kind,
        fullName: form.fullName.trim(),
        email: form.email.trim(),
        ...(orgLabel && { orgName: form.orgName.trim() }),
      },
      {
        onSuccess: () => {
          setForm(EMPTY_ACCOUNT);
          setChecked(false);
        },
      },
    );
  }

  return (
    <Card
      title="Add an account"
      subtitle="Guests, clubs, departments and vendors. Students come from the list loaded before the fest."
    >
      {add.isSuccess && <FirstPassword added={add.data} onDone={() => add.reset()} />}
      <form onSubmit={submit} noValidate aria-label="Add an account" className="account-form">
        <fieldset className="field">
          <legend>Kind of account</legend>
          <div className="chip-row">
            {ACCOUNT_KINDS.map(([kind, label]) => (
              <label key={kind} className="radio-chip">
                <input
                  type="radio"
                  name={`${id}-kind`}
                  value={kind}
                  checked={form.kind === kind}
                  onChange={set('kind')}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>
        <div className="account-fields">
          <div className="field">
            <label htmlFor={`${id}-name`}>Name</label>
            <input id={`${id}-name`} value={form.fullName} maxLength={80} onChange={set('fullName')} />
          </div>
          <div className="field">
            <label htmlFor={`${id}-email`}>Email</label>
            <input id={`${id}-email`} type="email" value={form.email} maxLength={254} onChange={set('email')} />
          </div>
          {orgLabel && (
            <div className="field">
              <label htmlFor={`${id}-org`}>{orgLabel}</label>
              <input id={`${id}-org`} value={form.orgName} maxLength={80} onChange={set('orgName')} />
            </div>
          )}
        </div>
        {checked && problem && <p className="field-error">{problem}</p>}
        <button type="submit" className="primary" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add account'}
        </button>
        {add.isError && <ErrorState error={add.error} />}
      </form>
    </Card>
  );
}

/** The first password, shown this once: it is not stored anywhere it can be read back. */
function FirstPassword({ added, onDone }) {
  return (
    <div className="first-password" role="status">
      <p>
        Added {added.user.fullName} ({accountRole(added.user)}). Their first password is shown only now; they choose
        their own when they first sign in.
      </p>
      <p className="password-shown">
        <span className="muted small">{added.user.email}</span>
        <code aria-label="First password">{added.firstPassword}</code>
      </p>
      <button type="button" onClick={onDone}>
        Done
      </button>
    </div>
  );
}

function AccountDetail({ account }) {
  const actions = useQuery({
    queryKey: ['audit', 'account', account?.id],
    queryFn: () => api(`/admin/audit?${new URLSearchParams({ actor: account.id, limit: '10' })}`),
    enabled: Boolean(account),
  });
  if (!account) {
    return (
      <Card title="Account">
        <p className="muted small">Choose a name above to see the account here.</p>
      </Card>
    );
  }
  return (
    <Card title={account.fullName} subtitle={account.email}>
      <dl className="account-facts">
        <div>
          <dt>Role</dt>
          <dd>{accountRole(account)}</dd>
        </div>
        <div>
          <dt>Organisation</dt>
          <dd>{account.orgName ?? '—'}</dd>
        </div>
        <div>
          <dt>Student ID</dt>
          <dd>{account.studentId ?? '—'}</dd>
        </div>
        <div>
          <dt>Joined</dt>
          <dd>{formatDay(account.createdAt)}</dd>
        </div>
        <div>
          <dt>Last sign-in</dt>
          <dd>{when(account.lastLoginAt)}</dd>
        </div>
        <div>
          <dt>Balance</dt>
          <dd>{formatRupees(account.balancePaise ?? 0, { zero: '₹0' })}</dd>
        </div>
        <div>
          <dt>Status</dt>
          <dd>{account.isActive ? 'On' : 'Switched off'}</dd>
        </div>
      </dl>
      <h3 className="detail-heading">Last ten actions</h3>
      <QueryView
        query={actions}
        loadingLabel="Loading their actions"
        isEmpty={(data) => data.entries.length === 0}
        empty={<p className="muted small">Nothing recorded yet.</p>}
      >
        {(data) => (
          <ol className="recent-actions">
            {data.entries.map((entry) => (
              <li key={entry.id}>
                <span>{describeAction(entry)}</span>
                <span className="muted small nowrap">{when(entry.at)}</span>
              </li>
            ))}
          </ol>
        )}
      </QueryView>
    </Card>
  );
}

function ByRole({ accounts, query }) {
  return (
    <Card title="By role" subtitle="Accounts on, and switched off, of each kind.">
      <QueryView query={query} loadingLabel="Loading accounts">
        {() => (
          <table className="by-role">
            <thead>
              <tr>
                <th scope="col">Role</th>
                <th scope="col" className="num">
                  On
                </th>
                <th scope="col" className="num">
                  Switched off
                </th>
              </tr>
            </thead>
            <tbody>
              {ROLE_GROUPS.map(([key, label]) => {
                const these = accounts.filter((account) => roleGroup(account) === key);
                const off = these.filter((account) => !account.isActive).length;
                return (
                  <tr key={key}>
                    <th scope="row">{label}</th>
                    <td className="num">{number.format(these.length - off)}</td>
                    <td className="num">{number.format(off)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </QueryView>
    </Card>
  );
}
