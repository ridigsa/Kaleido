import { useState } from 'react';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link } from 'react-router';
import { useAuth } from '../auth.jsx';
import { TextField } from '../components/Field.jsx';
import { ErrorState } from '../components/States.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';

// The same rules the server applies (server/src/routes/auth.js), checked
// here first so mistakes show up before the form is sent.
export const PASSWORD_MIN_LENGTH = 10;

export const changePasswordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Enter your current password'),
    newPassword: z.string().min(PASSWORD_MIN_LENGTH, `Use at least ${PASSWORD_MIN_LENGTH} characters`).max(200),
    confirmPassword: z.string(),
  })
  .refine((form) => form.newPassword !== form.currentPassword, {
    path: ['newPassword'],
    message: 'Choose a password different from the current one',
  })
  .refine((form) => form.newPassword === form.confirmPassword, {
    path: ['confirmPassword'],
    message: 'The two new passwords do not match',
  });

/**
 * `required`: shown straight after the first sign-in of an account whose
 * password was chosen by someone else; nothing else is reachable until it's
 * done. Otherwise it is the ordinary "change my password" page.
 */
export default function ChangePassword({ required = false }) {
  useDocumentTitle('Change password');
  const { user, changePassword, logout } = useAuth();
  const [error, setError] = useState(null);
  const [changed, setChanged] = useState(false);
  const {
    register,
    handleSubmit,
    setError: setFieldError,
    reset,
    formState: { errors, isSubmitting },
  } = useForm({ resolver: zodResolver(changePasswordSchema) });

  async function submit({ currentPassword, newPassword }) {
    setError(null);
    try {
      await changePassword(currentPassword, newPassword);
      reset();
      setChanged(true);
    } catch (err) {
      if (err.code === 'wrong_current_password') {
        setFieldError('currentPassword', { message: err.message }, { shouldFocus: true });
      } else {
        setError(err);
      }
    }
  }

  const form = (
    <form className="card form-card" onSubmit={handleSubmit(submit)} noValidate>
      <h1>{required ? 'Choose your own password' : 'Change password'}</h1>
      {required ? (
        <p className="muted">
          Welcome, {user.fullName}. You signed in with a password you were given, so choose your own before you
          continue.
        </p>
      ) : (
        <p className="muted">Changing your password signs you out on every other device.</p>
      )}

      {changed && (
        <p className="success" role="status">
          Password changed. Other devices have been signed out.
        </p>
      )}

      <TextField
        label="Current password"
        type="password"
        autoComplete="current-password"
        error={errors.currentPassword}
        {...register('currentPassword')}
      />
      <TextField
        label="New password"
        type="password"
        autoComplete="new-password"
        hint={`At least ${PASSWORD_MIN_LENGTH} characters.`}
        error={errors.newPassword}
        {...register('newPassword')}
      />
      <TextField
        label="New password again"
        type="password"
        autoComplete="new-password"
        error={errors.confirmPassword}
        {...register('confirmPassword')}
      />

      {error && <ErrorState error={error} />}

      <div className="actions">
        <button className="primary" type="submit" disabled={isSubmitting}>
          {isSubmitting ? 'Saving…' : 'Save new password'}
        </button>
        {required ? (
          <button type="button" onClick={logout}>
            Sign out
          </button>
        ) : (
          <Link to="/profile">Back to profile</Link>
        )}
      </div>
    </form>
  );

  return required ? <div className="login-page">{form}</div> : form;
}
