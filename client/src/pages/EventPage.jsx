import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, QueryView, TraceLine } from '../components/States.jsx';
import { festDayKey, formatRupees, formatTime, formatTimeRange, hostName } from '../format.js';

// What a refused registration means for the person who pressed the button.
export const REGISTER_MESSAGES = {
  slot_full: 'This slot filled up just before you. Try another slot if there is one.',
  already_registered: 'You are already registered for this slot.',
  registration_closed: 'This slot has ended, so registration is closed.',
  insufficient_funds: 'There is not enough in your wallet for the entry fee.',
};

export default function EventPage() {
  const { id } = useParams();
  const event = useQuery({ queryKey: ['events', 'detail', id], queryFn: () => api(`/events/${id}`) });
  useDocumentTitle(event.data?.title ?? 'Event');

  if (event.error?.status === 404) {
    return (
      <Empty title="Event not found">
        <p>It may have been removed, or the link is wrong.</p>
        <Link to="/events">See all events</Link>
      </Empty>
    );
  }

  return (
    <>
      <Link to="/events" className="back-link">
        ← All events
      </Link>
      <QueryView query={event} loadingLabel="Loading event">
        {(data) => <EventDetails event={data} />}
      </QueryView>
    </>
  );
}

/**
 * An event's poster, details and slots with their Register buttons: the
 * event page, and the drawer on the Events page. `level` is the title's
 * heading level; `titleId` names a drawer after the title.
 */
export function EventDetails({ event, level = 1, titleId }) {
  const { can } = useAuth();
  const canRegister = can('event:register');
  const slotsId = useId();
  const Title = `h${level}`;
  const SlotsHeading = `h${level + 1}`;

  return (
    <article className="event-page">
      <header className={`card event-header${event.posterUrl ? ' has-poster' : ''}`}>
        {event.posterUrl && <Poster url={event.posterUrl} title={event.title} size="large" />}
        <div className="event-header-body">
          <Title id={titleId}>{event.title}</Title>
          <p className="muted">by {hostName(event.host)}</p>
          {event.canManage && (
            <p>
              <Link to={`/manage/${event.id}`}>Manage this event</Link>
            </p>
          )}
          <p>
            {event.feePaise === 0 ? (
              <strong>Free entry</strong>
            ) : (
              <>
                <strong>Entry fee {formatRupees(event.feePaise)}</strong>{' '}
                <span className="muted small">Paid from the wallet on registering. No refunds.</span>
              </>
            )}
          </p>
          {event.details && <p className="details">{event.details}</p>}
        </div>
      </header>

      <section className="card" aria-labelledby={slotsId}>
        <SlotsHeading id={slotsId}>{event.slots.length === 1 ? 'When and where' : 'Slots'}</SlotsHeading>
        {!canRegister && !event.canManage && (
          <p className="muted small">Students and visitors register for events here.</p>
        )}
        {event.slots.length === 0 ? (
          <p className="muted">No slots yet.</p>
        ) : (
          <ul className="slot-list">
            {event.slots.map((slot) => (
              <SlotRow key={slot.id} event={event} slot={slot} canRegister={canRegister} />
            ))}
          </ul>
        )}
      </section>
    </article>
  );
}

function SlotRow({ event, slot, canRegister }) {
  const eventId = event.id;
  const fee = event.feePaise;
  const queryClient = useQueryClient();
  // A paid slot asks once more before money leaves the wallet.
  const [confirming, setConfirming] = useState(false);
  const registration = useMutation({
    mutationFn: () => api(`/events/${eventId}/slots/${slot.id}/register`, { method: 'POST' }),
    // Refused or not, the seat counts may have changed: show the current ones.
    onSettled: () => {
      setConfirming(false);
      queryClient.invalidateQueries({ queryKey: ['events'] });
      queryClient.invalidateQueries({ queryKey: ['schedule'] });
      if (fee > 0) queryClient.invalidateQueries({ queryKey: ['wallet'] });
    },
  });
  const label = `Slot ${slot.number}`;

  return (
    <li className="slot">
      <div className="slot-main">
        <p className="slot-title">
          <span className="muted">{label}</span> {formatTimeRange(slot.startsAt, slot.endsAt)}
        </p>
        <p className="muted small">
          {slot.venue.name}
          {slot.venue.building && `, ${slot.venue.building}`}
        </p>
        {slot.capacity !== undefined && <OrganiserNumbers event={event} slot={slot} />}
      </div>
      <div className="slot-action">
        <SlotStatus
          slot={slot}
          canRegister={canRegister}
          pending={registration.isPending}
          waiting={confirming}
          onRegister={() => (fee > 0 ? setConfirming(true) : registration.mutate())}
          label={label}
        />
      </div>
      {confirming && (
        <div className="slot-feedback order-confirm" role="group" aria-label={`Pay for ${label}`}>
          <p>{formatRupees(fee)} comes out of your wallet now. A registration can&apos;t be cancelled or refunded.</p>
          <div className="actions">
            <button className="primary" type="button" disabled={registration.isPending} onClick={() => registration.mutate()}>
              {registration.isPending ? 'Paying…' : `Pay ${formatRupees(fee)} and register`}
            </button>
            <button type="button" disabled={registration.isPending} onClick={() => setConfirming(false)}>
              Cancel
            </button>
          </div>
        </div>
      )}
      {registration.isSuccess && (
        <p className="success slot-feedback" role="status">
          You are registered.{' '}
          {registration.data.feePaise > 0 && `${formatRupees(registration.data.feePaise)} was paid from your wallet. `}
          {registration.data.pass ? (
            <>
              Your pass and its QR code are in <Link to="/schedule">My schedule</Link>.
            </>
          ) : (
            'No pass is needed for this event.'
          )}
        </p>
      )}
      {registration.isError && (
        <div className="error-box slot-feedback" role="alert">
          <p>{REGISTER_MESSAGES[registration.error.code] ?? registration.error.message}</p>
          {registration.error.code === 'insufficient_funds' && <Link to="/wallet">Top up your wallet</Link>}
          <TraceLine error={registration.error} />
        </div>
      )}
    </li>
  );
}

// `waiting`: the pay-and-register question is open below, so the button rests.
function SlotStatus({ slot, canRegister, pending, waiting, onRegister, label }) {
  if (slot.isRegistered) return <span className="tag tag-ok">Registered</span>;
  if (slot.hasEnded) return <span className="tag">Ended</span>;
  if (slot.isFull) return <span className="tag tag-full">Full</span>;
  if (!canRegister) return null;
  return (
    <button
      className="primary"
      type="button"
      disabled={pending || waiting}
      onClick={onRegister}
      aria-label={`Register for ${label}`}
    >
      {pending ? 'Registering…' : 'Register'}
    </button>
  );
}

// Only the host and admins get these numbers from the API.
function OrganiserNumbers({ event, slot }) {
  const { can } = useAuth();
  return (
    <>
      <p className="small">
        {slot.registered} of {slot.capacity} seats taken
      </p>
      {slot.nearlyFull && (
        <div className="warning small" role="note">
          <p>{slot.warning}</p>
          {can('booking:request') && !slot.hasEnded && <Link to={biggerRoomLink(event, slot)}>Book a bigger room</Link>}
        </div>
      )}
    </>
  );
}

// The request form for this event, filled in with this slot's time and more seats than its room.
export function biggerRoomLink(event, slot) {
  const params = new URLSearchParams({
    event: event.id,
    day: festDayKey(slot.startsAt),
    start: formatTime(slot.startsAt),
    end: formatTime(slot.endsAt),
    people: String(slot.capacity + 1),
  });
  return `/bookings/new?${params}`;
}
