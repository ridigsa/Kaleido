import { Link } from 'react-router';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty } from '../components/States.jsx';

export default function NotFound() {
  useDocumentTitle('Not found');
  return (
    <section className="card">
      <h1>Page not found</h1>
      <Empty title="There is nothing at this address.">
        <Link to="/">Go to the start page</Link>
      </Empty>
    </section>
  );
}
