import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { REVIEW_LABELS, bookRoomLink, eventTypeLabel } from '../components/EventFields.jsx';
import EventRequestForm from '../components/EventRequestForm.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime, formatTimeRange } from '../format.js';
import { BOOKING_STATUS_LABELS } from './Bookings.jsx';

const ROOM_BOOKINGS_SHOWN = 6;

/**
 * Clubs and departments: ask to host an event, see where each request
 * stands, and book a room for the approved ones.
 */
export default function EventRequests() {
  useDocumentTitle('Event requests');
  const requests = useQuery({
    queryKey: ['events', 'list', 'requests'],
    queryFn: () => api(`/events?${new URLSearchParams({ mine: 'true', pageSize: '50' })}`),
  });
  const [sent, setSent] = useState(null);
  const counts = countByReview(requests.data?.events ?? []);

  return (
    <>
      <PageHeader
        title="Event requests"
        subtitle="Apply to host, then book a room once approved."
        stats={
          requests.data && (
            <>
              <StatCard icon="clock" label="Pending" value={counts.pending} />
              <StatCard icon="sparkle" label="Approved" value={counts.approved} />
              <StatCard icon="flag" label="Rejected" value={counts.rejected} />
            </>
          )
        }
      />
      <div className="split-row">
        <Card title="New request" subtitle="An admin approves every event, free or paid.">
          {sent && (
            <div className="sent-note">
              <p className="success" role="status">
                Sent “{sent.event.title}”. It waits under Your requests until an admin decides.
              </p>
              {sent.posterError && (
                <p className="field-error" role="alert">
                  The poster didn’t upload: {sent.posterError.message} Add it from My events.
                </p>
              )}
            </div>
          )}
          <EventRequestForm onSent={(event, posterError) => setSent({ event, posterError })} />
        </Card>
        <Card title="How it works">
          <HowItWorks counts={counts} ready={requests.isSuccess} />
        </Card>
      </div>
      <div className="split-row even">
        <Card title="Your requests">
          <QueryView
            query={requests}
            loadingLabel="Loading your requests"
            isEmpty={(data) => data.events.length === 0}
            empty={<p className="muted">No requests yet. Send one with the form above.</p>}
          >
            {(data) => <RequestTable events={data.events} />}
          </QueryView>
        </Card>
        <RoomBookings />
      </div>
    </>
  );
}

function countByReview(events) {
  const counts = { pending: 0, approved: 0, rejected: 0 };
  for (const event of events) counts[event.review.status] += 1;
  return counts;
}

const STEPS = [
  {
    title: 'Apply',
    text: 'Send the event’s name, type and when you would like it.',
    count: (counts) => `${counts.pending} waiting`,
  },
  {
    title: 'Admin approves',
    text: 'An admin approves it, or turns it down with a note saying why.',
    count: (counts) => `${counts.approved} approved`,
  },
  {
    title: 'Book a room',
    text: 'Book a room for the approved event, then add its slots on My events.',
    count: null,
  },
];

function HowItWorks({ counts, ready }) {
  return (
    <ol className="steps">
      {STEPS.map((step, i) => (
        <li key={step.title} className="step">
          <span className="step-number" aria-hidden="true">
            {i + 1}
          </span>
          <div>
            <p className="step-title">{step.title}</p>
            <p className="muted small">{step.text}</p>
            {ready && step.count && <p className="small step-count">{step.count(counts)}</p>}
          </div>
        </li>
      ))}
    </ol>
  );
}

function RequestTable({ events }) {
  return (
    <div className="table-scroll">
      <table className="request-table">
        <thead>
          <tr>
            <th scope="col">Event</th>
            <th scope="col">When</th>
            <th scope="col">Status</th>
          </tr>
        </thead>
        <tbody>
          {events.map((event) => (
            <tr key={event.id}>
              <th scope="row">
                <Link to={`/manage/${event.id}`}>{event.title}</Link>
                <span className="muted small cell-sub">
                  {eventTypeLabel(event.eventType)} · {event.feePaise > 0 ? formatRupees(event.feePaise) : 'Free'}
                </span>
              </th>
              <td>{whenText(event)}</td>
              <td>
                <span className={`tag status-${event.review.status}`}>{REVIEW_LABELS[event.review.status]}</span>
                {event.review.status === 'rejected' && event.review.note && (
                  <p className="small review-note">Admin’s note: {event.review.note}</p>
                )}
                {canBookRoom(event) && (
                  <p className="small">
                    <Link className="button" to={bookRoomLink(event.id)} aria-label={`Book a room for ${event.title}`}>
                      Book a room
                    </Link>
                  </p>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// An approved event that hasn't finished can still take a room.
function canBookRoom(event) {
  return event.review.status === 'approved' && !(event.endsAt && new Date(event.endsAt) <= new Date());
}

function whenText(event) {
  if (event.startsAt) return `${formatDay(event.startsAt)}, ${formatTime(event.startsAt)}`;
  if (event.preferredStartsAt) {
    return `Preferred ${formatDay(event.preferredStartsAt)}, ${formatTime(event.preferredStartsAt)}`;
  }
  return 'No date yet';
}

/** The club's room bookings still to come, soonest first; the bookings page has the rest. */
function RoomBookings() {
  const bookings = useQuery({
    queryKey: ['bookings', 'all'],
    queryFn: () => api('/bookings').then((data) => data.bookings),
  });
  const upcoming = (list) => list.filter((booking) => new Date(booking.endsAt) > new Date());

  return (
    <Card title="Room bookings" actions={<Link to="/bookings">All room bookings</Link>}>
      <QueryView
        query={bookings}
        loadingLabel="Loading room bookings"
        isEmpty={(list) => upcoming(list).length === 0}
        empty={
          <Empty title="No room bookings coming up">
            <p>Once an admin approves an event, book a room for it from Your requests.</p>
          </Empty>
        }
      >
        {(list) => (
          <ul className="booking-summary">
            {upcoming(list)
              .slice(0, ROOM_BOOKINGS_SHOWN)
              .map((booking) => (
                <li key={booking.id}>
                  <div>
                    <strong>{booking.room.name}</strong>
                    <span className="muted small cell-sub">
                      {formatTimeRange(booking.startsAt, booking.endsAt)}
                      {booking.event && ` · ${booking.event.title}`}
                    </span>
                  </div>
                  <span className={`tag status-${booking.status}`}>{BOOKING_STATUS_LABELS[booking.status]}</span>
                </li>
              ))}
          </ul>
        )}
      </QueryView>
    </Card>
  );
}
