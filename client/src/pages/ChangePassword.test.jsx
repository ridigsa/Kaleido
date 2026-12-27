import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { apiError, fakeApi, permissionsFor, renderApp, signedInAs, users } from '../test/fake-api.jsx';

const visitorWithGivenPassword = { ...users.visitor, mustChangePassword: true };

async function fillPasswordForm(user, { current, next, again = next }) {
  await user.type(screen.getByLabelText('Current password'), current);
  await user.type(screen.getByLabelText('New password'), next);
  await user.type(screen.getByLabelText('New password again'), again);
  await user.click(screen.getByRole('button', { name: 'Save new password' }));
}

describe('first sign-in password change', () => {
  it('holds a user with a given password on the change screen, whatever the address', async () => {
    fakeApi(signedInAs(visitorWithGivenPassword));
    renderApp('/account');

    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Main' })).not.toBeInTheDocument();
  });

  it('checks the form before sending it', async () => {
    const calls = fakeApi(signedInAs(visitorWithGivenPassword));
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Choose your own password' });

    await fillPasswordForm(user, { current: 'Kaleido@2026', next: 'short' });
    expect(await screen.findByText('Use at least 10 characters')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'Kaleido@2026');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText('Choose a password different from the current one')).toBeInTheDocument();

    await user.clear(screen.getByLabelText('New password'));
    await user.type(screen.getByLabelText('New password'), 'a-much-longer-one');
    await user.click(screen.getByRole('button', { name: 'Save new password' }));
    expect(await screen.findByText('The two new passwords do not match')).toBeInTheDocument();

    expect(calls.filter((call) => call.path === '/api/auth/change-password')).toHaveLength(0);
  });

  it('marks the current-password field when the server says it is wrong', async () => {
    fakeApi({
      ...signedInAs(visitorWithGivenPassword),
      'POST /api/auth/change-password': () =>
        apiError(400, 'wrong_current_password', 'Your current password is not correct.'),
    });
    const user = userEvent.setup();
    renderApp('/');
    await screen.findByRole('heading', { name: 'Choose your own password' });

    await fillPasswordForm(user, { current: 'not-the-one', next: 'my-own-password' });

    const current = screen.getByLabelText('Current password');
    expect(await screen.findByText('Your current password is not correct.')).toBeInTheDocument();
    expect(current).toHaveAttribute('aria-invalid', 'true');
    expect(current).toHaveFocus();
  });

  it('lets the user in once the password is changed, with the new token', async () => {
    const calls = fakeApi({
      ...signedInAs(visitorWithGivenPassword),
      'POST /api/auth/change-password': () => ({
        token: 'fresh-token',
        user: users.visitor,
        permissions: permissionsFor('visitor'),
      }),
    });
    const user = userEvent.setup();
    renderApp('/account');
    await screen.findByRole('heading', { name: 'Choose your own password' });

    await fillPasswordForm(user, { current: 'Kaleido@2026', next: 'my-own-password' });

    expect(await screen.findByRole('heading', { name: users.visitor.fullName })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Main' })).toBeInTheDocument();
    expect(localStorage.getItem('kaleido.token')).toBe('fresh-token');
    expect(calls.find((call) => call.path === '/api/auth/change-password').body).toEqual({
      currentPassword: 'Kaleido@2026',
      newPassword: 'my-own-password',
    });
  });

  it('goes back to the change screen if any request says a change is required', async () => {
    fakeApi({
      ...signedInAs(users.admin),
      'GET /api/admin/users': () =>
        apiError(403, 'password_change_required', 'Choose a new password before continuing.'),
    });
    renderApp('/account');

    expect(await screen.findByRole('heading', { name: 'Choose your own password' })).toBeInTheDocument();
  });
});

describe('sign-in errors', () => {
  it('show the message with its code and request id', async () => {
    fakeApi({
      'POST /api/auth/login': () =>
        apiError(401, 'invalid_credentials', 'Email or password is incorrect.', { requestId: 'req-42' }),
    });
    const user = userEvent.setup();
    renderApp('/');

    await user.type(screen.getByLabelText('Email'), 'student@kaleido.test');
    await user.type(screen.getByLabelText('Password'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Email or password is incorrect.');
    expect(alert).toHaveTextContent('invalid_credentials');
    expect(alert).toHaveTextContent('req-42');
    await waitFor(() => expect(localStorage.getItem('kaleido.token')).toBeNull());
  });
});
