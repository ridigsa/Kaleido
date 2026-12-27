import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatRupees } from '../format.js';
import { roleClass, roleLabel } from '../roles.js';

export default function Account() {
  useDocumentTitle('Account');
  const { user, permissions } = useAuth();

  return (
    <>
      <section className="card">
        <h1>{user.fullName}</h1>
        <p className="muted">
          {user.email}
          {user.orgName ? ` · ${user.orgName}` : ''}
        </p>
        <p>
          <Link to="/account/password">Change password</Link>
        </p>
        <h2 className="h3">What your role can do</h2>
        <ul className="perm-list">
          {permissions.map((permission) => (
            <li key={permission}>
              <code>{permission}</code>
            </li>
          ))}
        </ul>
      </section>

      {user.role === 'admin' && <UsersTable />}
    </>
  );
}

function UsersTable() {
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api('/admin/users') });

  return (
    <section className="card">
      <h2>Users</h2>
      <QueryView
        query={users}
        loadingLabel="Loading users"
        isEmpty={(data) => data.users.length === 0}
        empty={<Empty title="No users yet" />}
      >
        {(data) => (
          <div className="table-scroll">
            <table>
              <thead>
                <tr>
                  <th scope="col">Name</th>
                  <th scope="col">Email</th>
                  <th scope="col">Role</th>
                  <th scope="col" className="num">
                    Wallet
                  </th>
                  <th scope="col">Last sign-in</th>
                </tr>
              </thead>
              <tbody>
                {data.users.map((u) => (
                  <tr key={u.id}>
                    <td>
                      {u.fullName}
                      {u.orgName && <div className="muted small">{u.orgName}</div>}
                    </td>
                    <td>{u.email}</td>
                    <td>
                      <span className={`badge ${roleClass(u)}`}>{roleLabel(u)}</span>
                    </td>
                    <td className="num">{formatRupees(u.balancePaise ?? 0, { zero: '₹0' })}</td>
                    <td className="muted">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString() : 'Never'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </QueryView>
    </section>
  );
}
