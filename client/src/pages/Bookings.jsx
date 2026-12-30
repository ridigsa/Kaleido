import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, QueryView, TraceLine } from '../components/States.jsx';
import { formatTimeRange, hostName } from '../format.js';

export const BOOKING_STATUS_LABELS = { pending: 'Waiting for review', approved: 'Approved', rejected: 'Rejected', cancelled: 'Cancelled' };

// Refusals worth explaining beyond the server's own message.
export const BOOKING_MESSAGES = {
  booking_conflict: 'Another booking for this room at an overlapping time was approved first, so this one cannot be.',
  booking_not_pending: 'This request was already decided. The list now shows its current state.',
  booking_started: 'This booking has already started, so it can no longer change.',
};

const bookingsQuery = (status) => ({
  queryKey: ['bookings', status ?? 'all'],
  queryFn: () => api(`/bookings${status ? `?status=${status}` : ''}`).then((data) => data.bookings),
});

export default function Bookings() {
  useDocumentTitle('Room bookings');
  const { can } = useAuth();
  const isReviewer = can('booking:review');

  return (
    <>
      <div className="page-head">
        <h1>Room bookings</h1>
        {can('booking:request') && (
          <Link className="button primary" to="/bookings/new">
            Request a room
          </Link>
        )}
      </div>
      {isReviewer && <PendingReview />}
      <BookingList title={isReviewer ? 'All bookings' : 'Your bookings'} />
    </>
  );
}

function PendingReview() {
  const pending = useQuery(bookingsQuery('pending'));
  return (
    <section className="card" aria-labelledby="pending-heading">
      <h2 id="pending-heading">Waiting for review</h2>
      <QueryView
        query={pending}
        loadingLabel="Loading requests"
        isEmpty={(bookings) => bookings.length === 0}
        empty={<p className="muted">Nothing waiting. New requests from clubs and departments show up here.</p>}
      >
        {(bookings) => (
          <ul className="booking-list">
            {bookings.map((booking) => (
              <BookingItem key={booking.id} booking={booking} review />
            ))}
          </ul>
        )}
      </QueryView>
    </section>
  );
}

function BookingList({ title }) {
  const [params, setParams] = useSearchParams();
  const status = BOOKING_STATUS_LABELS[params.get('status')] ? params.get('status') : null;
  const bookings = useQuery(bookingsQuery(status));

  return (
    <section className="card" aria-labelledby="bookings-heading">
      <div className="section-head">
        <h2 id="bookings-heading">{title}</h2>
        <TextField
          label="Show"
          as="select"
          value={status ?? ''}
          onChange={(e) => setParams(e.target.value ? { status: e.target.value } : {})}
        >
          <option value="">Every status</option>
          {Object.entries(BOOKING_STATUS_LABELS).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </TextField>
      </div>
      <QueryView
        query={bookings}
        loadingLabel="Loading bookings"
        isEmpty={(list) => list.length === 0}
        empty={<Empty title={status ? `No bookings ${BOOKING_STATUS_LABELS[status].toLowerCase()}` : 'No bookings yet'} />}
      >
        {(list) => (
          <ul className="booking-list">
            {list.map((booking) => (
              <BookingItem key={booking.id} booking={booking} />
            ))}
          </ul>
        )}
      </QueryView>
    </section>
  );
}

function BookingItem({ booking, review = false }) {
  const { user, can } = useAuth();
  const canCancel =
    can('booking:cancel') &&
    ['pending', 'approved'].includes(booking.status) &&
    new Date(booking.startsAt) > new Date() &&
    (user.role === 'admin' || booking.requestedBy.id === user.id);

  return (
    <li className="booking">
      <div className="booking-main">
        <p className="booking-title">
          <strong>{booking.title}</strong> <span className={`tag status-${booking.status}`}>{BOOKING_STATUS_LABELS[booking.status]}</span>
        </p>
        <p className="small">
          {booking.room.name} · {formatTimeRange(booking.startsAt, booking.endsAt)}
        </p>
        <p className="muted small">
          {hostName(booking.requestedBy)} · {booking.expectedHeadcount} people expected, room seats {booking.room.capacity}
        </p>
        {booking.purpose !== booking.title && <p className="small">{booking.purpose}</p>}
        {booking.requirements.length > 0 && <p className="small muted">Needs: {booking.requirements.join(', ')}</p>}
        {booking.notes && <p className="small muted">Notes: {booking.notes}</p>}
        {booking.review?.note && (
          <p className="small">
            Admin note: <em>{booking.review.note}</em>
          </p>
        )}
        {booking.cancellation && (
          <p className="small muted">
            Cancelled by {booking.cancellation.by.name}
            {booking.cancellation.reason && `: ${booking.cancellation.reason}`}
          </p>
        )}
      </div>
      {review && booking.status === 'pending' && <ReviewActions booking={booking} />}
      {!review && canCancel && <CancelAction booking={booking} />}
    </li>
  );
}

function useBookingAction(booking, action) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body) => api(`/bookings/${booking.id}/${action}`, { method: 'POST', body }),
    // Whatever happened, show the booking as it now is.
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['rooms'] });
    },
  });
}

function ReviewActions({ booking }) {
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState(null);
  const approve = useBookingAction(booking, 'approve');
  const reject = useBookingAction(booking, 'reject');
  const busy = approve.isPending || reject.isPending;
  const error = approve.error ?? reject.error;

  function onReject() {
    if (note.trim().length < 3) {
      setNoteError({ message: 'Give the club a reason' });
      return;
    }
    setNoteError(null);
    reject.mutate({ note: note.trim() });
  }

  return (
    <div className="booking-actions">
      <TextField
        label="Note to the organiser"
        hint="Needed to reject."
        as="textarea"
        rows={2}
        value={note}
        error={noteError}
        onChange={(e) => setNote(e.target.value)}
      />
      <div className="actions">
        <button
          className="primary"
          type="button"
          disabled={busy}
          onClick={() => approve.mutate(note.trim() ? { note: note.trim() } : {})}
        >
          Approve
        </button>
        <button type="button" className="danger" disabled={busy} onClick={onReject}>
          Reject
        </button>
      </div>
      {error && <ActionError error={error} />}
    </div>
  );
}

function CancelAction({ booking }) {
  const [confirming, setConfirming] = useState(false);
  const [reason, setReason] = useState('');
  const cancel = useBookingAction(booking, 'cancel');

  if (!confirming) {
    return (
      <div className="booking-actions">
        <button type="button" onClick={() => setConfirming(true)}>
          Cancel booking
        </button>
      </div>
    );
  }
  return (
    <div className="booking-actions">
      <TextField label="Reason (optional)" value={reason} onChange={(e) => setReason(e.target.value)} />
      <div className="actions">
        <button
          type="button"
          className="danger"
          disabled={cancel.isPending}
          onClick={() => cancel.mutate(reason.trim() ? { reason: reason.trim() } : {})}
        >
          Yes, cancel it
        </button>
        <button type="button" onClick={() => setConfirming(false)}>
          Keep it
        </button>
      </div>
      {cancel.isError && <ActionError error={cancel.error} />}
    </div>
  );
}

function ActionError({ error }) {
  return (
    <div className="error-box" role="alert">
      <p>{BOOKING_MESSAGES[error.code] ?? error.message}</p>
      <TraceLine error={error} />
    </div>
  );
}
