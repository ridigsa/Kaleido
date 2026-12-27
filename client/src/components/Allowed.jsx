import { Link } from 'react-router';
import { useAuth } from '../auth.jsx';
import { Empty } from './States.jsx';

/**
 * Shows the page only to accounts with the permission. The API refuses the
 * requests anyway; this keeps people from landing on a page of errors.
 */
export default function Allowed({ permission, children }) {
  const { can } = useAuth();
  if (can(permission)) return children;
  return (
    <Empty title="This page is not available for your account">
      <Link to="/events">Go to events</Link>
    </Empty>
  );
}
