import { useState } from 'react';
import { useAuth } from '../auth.jsx';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, ROLE_LABELS, SHOW_DEMO_LOGINS } from '../roles.js';

export default function Login() {
  const { login } = useAuth();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signIn(nextEmail, nextPassword) {
    setBusy(true);
    setError('');
    try {
      await login(nextEmail, nextPassword);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  function onSubmit(event) {
    event.preventDefault();
    signIn(email, password);
  }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={onSubmit}>
        <div className="brand-mark">K</div>
        <h1>Sign in to Kaleido</h1>
        <p className="muted">One place for rooms, wallets, passes and guests at the fest.</p>

        <label>
          Email
          <input
            type="email"
            autoComplete="username"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </label>
        <label>
          Password
          <input
            type="password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
        </label>

        {error && (
          <p className="error" role="alert">
            {error}
          </p>
        )}

        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Signing in…' : 'Sign in'}
        </button>

        {SHOW_DEMO_LOGINS && (
          <div className="demo-logins">
            <p className="muted small">Demo accounts</p>
            <div className="demo-buttons">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.role}
                  type="button"
                  className={`chip role-${account.role}`}
                  disabled={busy}
                  onClick={() => signIn(account.email, DEMO_PASSWORD)}
                >
                  {ROLE_LABELS[account.role]}
                </button>
              ))}
            </div>
          </div>
        )}
      </form>
    </div>
  );
}
