import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { useAuth } from '../auth.jsx';
import { TextField } from '../components/Field.jsx';
import { ErrorState } from '../components/States.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { DEMO_ACCOUNTS, DEMO_PASSWORD, SHOW_DEMO_LOGINS } from '../roles.js';

const loginSchema = z.object({
  email: z.email('Enter the email you registered with'),
  password: z.string().min(1, 'Enter your password'),
});

export default function Login() {
  useDocumentTitle('Sign in');
  const { login } = useAuth();
  const [error, setError] = useState(null);
  const {
    register,
    handleSubmit,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(loginSchema) });

  async function signIn({ email, password }) {
    setError(null);
    try {
      await login(email, password);
    } catch (err) {
      setError(err);
    }
  }

  return (
    <div className="login-page">
      <form className="card login-card" onSubmit={handleSubmit(signIn)} noValidate>
        <div className="brand-mark" aria-hidden="true">
          K
        </div>
        <h1>Sign in to Kaleido</h1>
        <p className="muted">Events, rooms, wallets and passes for the fest, in one place.</p>

        <TextField label="Email" type="email" autoComplete="username" error={errors.email} {...register('email')} />
        <TextField
          label="Password"
          type="password"
          autoComplete="current-password"
          error={errors.password}
          {...register('password')}
        />

        {error && <ErrorState error={error} />}

        <button className="primary" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Signing in…' : 'Sign in'}
        </button>

        {SHOW_DEMO_LOGINS && (
          <div className="demo-logins">
            <p className="muted small">Demo accounts</p>
            <div className="demo-buttons">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  className={`chip role-${account.role}`}
                  disabled={isSubmitting}
                  onClick={() => signIn({ email: account.email, password: DEMO_PASSWORD })}
                >
                  {account.label}
                </button>
              ))}
            </div>
            <p className="muted small">
              The visitor must choose a new password at first sign-in, after which this button stops working. Run{' '}
              <code>npm run seed</code> to reset it.
            </p>
          </div>
        )}
      </form>
    </div>
  );
}
