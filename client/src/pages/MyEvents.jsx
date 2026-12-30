import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { REVIEW_LABELS } from '../components/EventFields.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTimeRange, festDayKey, hostName } from '../format.js';

const PAGE_SIZE = 50;

/**
 * Clubs and departments: every event they host, past, waiting for approval
 * and without slots included. Admins host none themselves; they see the
 * requests waiting for them, then every upcoming event.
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
            Request an event
          </Link>
        )}
      </div>
      {isAdmin && <WaitingForApproval />}
      {isAdmin && <p className="muted">Upcoming events from every club and department.</p>}
      <QueryView
        query={events}
        loadingLabel="Loading events"
        isEmpty={(data) => data.events.length === 0}
        empty={
          <Empty title={isAdmin ? 'No upcoming events' : 'You have no events yet'}>
            {!isAdmin && <p>Request an event. Once an admin approves it, book a room for it and add slots.</p>}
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
                  </Link>{' '}
                  {event.review && event.review.status !== 'approved' && (
                    <span className={`tag status-${event.review.status}`}>{REVIEW_LABELS[event.review.status]}</span>
                  )}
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

/** Event requests from every club and department, for an admin to decide. */
function WaitingForApproval() {
  const pending = useQuery({
    queryKey: ['events', 'list', 'pending'],
    queryFn: () => api(`/events?${new URLSearchParams({ review: 'pending', pageSize: String(PAGE_SIZE) })}`),
  });
  return (
    <section className="card" aria-labelledby="waiting-heading">
      <h2 id="waiting-heading">Waiting for approval</h2>
      <QueryView
        query={pending}
        loadingLabel="Loading event requests"
        isEmpty={(data) => data.events.length === 0}
        empty={<p className="muted">Nothing waiting. New event requests from clubs and departments show up here.</p>}
      >
        {(data) => (
          <ul className="manage-list">
            {data.events.map((event) => (
              <li key={event.id}>
                <Link to={`/manage/${event.id}`}>
                  <strong>{event.title}</strong>
                </Link>
                <span className="muted small">
                  {[hostName(event.host), formatRupees(event.feePaise), event.preferredStartsAt && `preferred ${formatDay(event.preferredStartsAt)}`]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </section>
  );
}

function whenText({ startsAt, endsAt, slotCount }) {
  if (!startsAt) return 'No slots yet';
  const when =
    festDayKey(startsAt) === festDayKey(endsAt) ? formatTimeRange(startsAt, endsAt) : `${formatDay(startsAt)} – ${formatDay(endsAt)}`;
  return slotCount > 1 ? `${when} (${slotCount} slots)` : when;
}
