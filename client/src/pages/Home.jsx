import { useEffect, useState } from 'react';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ROLE_LABELS } from '../roles.js';

const rupees = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

export default function Home() {
  const { user, permissions, logout } = useAuth();

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          <span className="brand-mark small">K</span> Kaleido
        </div>
        <div className="who">
          <span>{user.fullName}</span>
          <span className={`badge role-${user.role}`}>{ROLE_LABELS[user.role]}</span>
          <button onClick={logout}>Sign out</button>
        </div>
      </header>

      <main className="content">
        <section className="card">
          <h2>Welcome, {user.fullName}</h2>
          <p className="muted">
            {user.email}
            {user.orgName ? ` · ${user.orgName}` : ''}
          </p>
          <h3>What your role can do</h3>
          <ul className="perm-list">
            {permissions.map((permission) => (
              <li key={permission}>
                <code>{permission}</code>
              </li>
            ))}
          </ul>
        </section>

        {user.role === 'admin' && <UsersTable />}
      </main>
    </div>
  );
}

function UsersTable() {
  const [users, setUsers] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api('/admin/users')
      .then((data) => setUsers(data.users))
      .catch((err) => setError(err.message));
  }, []);

  return (
    <section className="card">
      <h2>Users</h2>
      {error && <p className="error">{error}</p>}
      {!users && !error && <p className="muted">Loading…</p>}
      {users && (
        <table>
          <thead>
            <tr>
              <th>Name</th>
              <th>Email</th>
              <th>Role</th>
              <th className="num">Wallet</th>
              <th>Last sign-in</th>
            </tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>
                  {u.fullName}
                  {u.orgName && <div className="muted small">{u.orgName}</div>}
                </td>
                <td>{u.email}</td>
                <td>
                  <span className={`badge role-${u.role}`}>{ROLE_LABELS[u.role]}</span>
                </td>
                <td className="num">{rupees.format((u.balancePaise ?? 0) / 100)}</td>
                <td className="muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
