import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTimeRange, festDayKey, hostName } from '../format.js';

const PAGE_SIZE = 50;

/**
 * Clubs and departments: every event they host, past and without slots
 * included. Admins host none themselves; they see every upcoming event.
 */
export default function MyEvents() {
  const { user, can } = useAuth();
  const isAdmin = user.role === 'admin';
  useDocumentTitle(isAdmin ? 'Manage events' : 'My events');
  const events = useQuery({
    queryKey: ['events', 'list', 'manage', isAdmin],
    queryFn: () => api(`/events?${new URLSearchParams({ mine: String(!isAdmin), pageSize: String(PAGE_SIZE) })}`),
  });

  return (
    <>
      <div className="page-head">
        <h1>{isAdmin ? 'Manage events' : 'My events'}</h1>
        {can('booking:request') && (
          <Link className="button primary" to="/manage/new">
            New event
          </Link>
        )}
      </div>
      {isAdmin && <p className="muted">Upcoming events from every club and department.</p>}
      <QueryView
        query={events}
        loadingLabel="Loading events"
        isEmpty={(data) => data.events.length === 0}
        empty={
          <Empty title={isAdmin ? 'No upcoming events' : 'You have no events yet'}>
            {!isAdmin && <p>Book a room, then create an event with slots inside the booking.</p>}
          </Empty>
        }
      >
        {(data) => (
          <section className="card">
            <ul className="manage-list">
              {data.events.map((event) => (
                <li key={event.id}>
                  <Link to={`/manage/${event.id}`}>
                    <strong>{event.title}</strong>
                  </Link>
                  <span className="muted small">
                    {[isAdmin && hostName(event.host), whenText(event), event.venues.join(', '), formatRupees(event.feePaise)]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
            {data.total > data.events.length && (
              <p className="muted small">
                Showing the first {data.events.length} of {data.total}. Search for others on the Events page.
              </p>
            )}
          </section>
        )}
      </QueryView>
    </>
  );
}

function whenText({ startsAt, endsAt, slotCount }) {
  if (!startsAt) return 'No slots yet';
  const when =
    festDayKey(startsAt) === festDayKey(endsAt) ? formatTimeRange(startsAt, endsAt) : `${formatDay(startsAt)} – ${formatDay(endsAt)}`;
  return slotCount > 1 ? `${when} (${slotCount} slots)` : when;
}
