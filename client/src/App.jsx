import { Navigate, Route, Routes } from 'react-router';
import { useAuth } from './auth.jsx';
import Layout from './components/Layout.jsx';
import { Loading } from './components/States.jsx';
import Account from './pages/Account.jsx';
import ChangePassword from './pages/ChangePassword.jsx';
import Login from './pages/Login.jsx';
import NotFound from './pages/NotFound.jsx';

export default function App() {
  const { status, user } = useAuth();

  if (status === 'loading') {
    return (
      <div className="center">
        <Loading label="Signing you in" />
      </div>
    );
  }
  // Any address works as a deep link: sign in first, then land on it.
  if (status !== 'signed-in') return <Login />;
  // A password someone else chose must be replaced before anything else.
  if (user.mustChangePassword) return <ChangePassword required />;

  return (
    <Routes>
      <Route element={<Layout />}>
        <Route index element={<Navigate to="/account" replace />} />
        <Route path="account" element={<Account />} />
        <Route path="account/password" element={<ChangePassword />} />
        <Route path="*" element={<NotFound />} />
      </Route>
    </Routes>
  );
}
