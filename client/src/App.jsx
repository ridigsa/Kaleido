import { useAuth } from './auth.jsx';
import Login from './pages/Login.jsx';
import Home from './pages/Home.jsx';

export default function App() {
  const { status } = useAuth();
  if (status === 'loading') return <div className="center muted">Loading…</div>;
  return status === 'signed-in' ? <Home /> : <Login />;
}
