import { useQuery } from '@tanstack/react-query';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatRupees } from '../format.js';
import { roleLabel } from '../roles.js';

export default function Users() {
  useDocumentTitle('Users');
  const users = useQuery({ queryKey: ['admin', 'users'], queryFn: () => api('/admin/users') });
  const list = users.data?.users ?? [];
  const count = (role) => list.filter((u) => u.role === role).length;

  return (
    <>
      <PageHeader
        title="Users"
        subtitle="Everyone with a Kaleido account."
        stats={
          users.data && (
            <>
              <StatCard icon="users" label="Accounts" value={list.length} />
              <StatCard icon="user" label="Students" value={count('student')} />
              <StatCard icon="ticket" label="Guests" value={count('visitor')} />
            </>
          )
        }
      />
      <Card title="All accounts">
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
                        <span className="badge">{roleLabel(u)}</span>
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
      </Card>
    </>
  );
}
