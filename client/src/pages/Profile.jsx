import { useState } from 'react';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader } from '../components/Page.jsx';
import { ErrorState } from '../components/States.jsx';
import { roleLabel } from '../roles.js';

export default function Profile() {
  useDocumentTitle('Profile');
  const { user, permissions } = useAuth();

  return (
    <>
      <PageHeader title="Profile" subtitle="Your account and how you sign in. These details come from college records." />

      <Card title={user.fullName} subtitle={roleLabel(user)}>
        <dl className="detail-list">
          <div>
            <dt>Email</dt>
            <dd>{user.email}</dd>
          </div>
          {user.role === 'student' && (
            <div>
              <dt>Student ID</dt>
              <dd>{user.studentId ?? 'Not on record'}</dd>
            </div>
          )}
          {user.orgName && (
            <div>
              <dt>
                {user.orgType === 'department' || user.role === 'coupon_desk'
                  ? 'Department'
                  : user.role === 'club'
                    ? 'Club'
                    : 'Stall'}
              </dt>
              <dd>{user.orgName}</dd>
            </div>
          )}
          {user.role === 'club' && (
            <div>
              <dt>Faculty adviser</dt>
              <dd>{user.facultyAdviser ?? 'Not on record'}</dd>
            </div>
          )}
        </dl>
      </Card>

      {permissions.includes('qr:create') && (
        <Card title="Who sees what">
          <ul className="privacy-list">
            <li>A stall you pay sees only your first name, the amount and the time.</li>
            <li>The DoSM desk sees your first name and the coupon you collect.</li>
            <li>At an event&apos;s gate, its organisers see your full name, to check the pass is yours.</li>
            <li>Your email and balance are shown only to you and the fest admins.</li>
          </ul>
        </Card>
      )}

      <Card title="Sign-in and security">
        <div className="stack">
          <p>
            <Link to="/account/password">Change password</Link>
          </p>
          <SignOut />
        </div>
      </Card>

      <details className="card disclosure">
        <summary>What your account can do</summary>
        <ul className="perm-list">
          {permissions.map((permission) => (
            <li key={permission}>
              <code>{permission}</code>
            </li>
          ))}
        </ul>
      </details>
    </>
  );
}

// Log out here, or end every session of this account on every phone and
// laptop. On phones this is the only Log out, as the side panel has none there.
function SignOut() {
  const { logout } = useAuth();
  const [state, setState] = useState({ busy: false, error: null });

  async function signOutEverywhere() {
    setState({ busy: true, error: null });
    try {
      await api('/auth/logout-all', { method: 'POST' });
      logout();
    } catch (error) {
      setState({ busy: false, error });
    }
  }

  return (
    <div className="stack">
      <p className="muted">Lost a phone, or signed in on a shared computer? This signs you out on every device.</p>
      <div className="actions">
        <button type="button" onClick={logout} disabled={state.busy}>
          Log out
        </button>
        <button type="button" onClick={signOutEverywhere} disabled={state.busy}>
          {state.busy ? 'Signing out…' : 'Sign out everywhere'}
        </button>
      </div>
      {state.error && <ErrorState error={state.error} />}
    </div>
  );
}
