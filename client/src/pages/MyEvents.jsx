import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { PosterUpload, SlotsTable } from '../components/EventEditing.jsx';
import { REVIEW_LABELS, eventTypeLabel } from '../components/EventFields.jsx';
import { FootfallSummary } from '../components/Footfall.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import { festDayKey, formatDay, formatRupees, formatTime, formatTimeRange, hostName } from '../format.js';

const PAGE_SIZE = 50;
const number = new Intl.NumberFormat('en-IN');

/**
 * Clubs and departments: every event they host, as tiles; picking one opens
 * it below, with its poster, slots and footfall. "All clubs" shows everyone
 * else's upcoming events, read-only. Admins see the requests waiting for
 * them, then every upcoming event, and can manage any of them the same way.
 */
export default function MyEvents() {
  const { user, can } = useAuth();
  const isAdmin = user.role === 'admin';
  const title = isAdmin ? 'Manage events' : 'My events';
  useDocumentTitle(title);
  const [params, setParams] = useSearchParams();
  const allClubs = !isAdmin && params.get('view') === 'all';

  const own = useQuery({
    queryKey: ['events', 'list', 'manage', isAdmin],
    queryFn: () => api(`/events?${new URLSearchParams({ mine: String(!isAdmin), pageSize: String(PAGE_SIZE) })}`),
  });
  const others = useQuery({
    queryKey: ['events', 'list', 'all-clubs'],
    queryFn: () => api(`/events?${new URLSearchParams({ pageSize: String(PAGE_SIZE) })}`),
    enabled: allClubs,
  });

  const events = own.data?.events ?? [];
  const selectedId = allClubs ? null : (params.get('event') ?? firstToShow(events)?.id ?? null);
  const selectedCard = events.find((event) => event.id === selectedId);

  // Picking a tile brings its event into view once it has loaded (the page
  // is too short to scroll there before); the one shown on arrival stays put.
  const [pickedId, setPickedId] = useState(null);

  return (
    <>
      <PageHeader
        title={title}
        subtitle={
          isAdmin
            ? 'Approve event requests, then manage any event’s slots and posters.'
            : 'Manage your events, slots and posters.'
        }
        actions={
          can('booking:request') && (
            <Link className="button primary" to="/requests">
              Request an event
            </Link>
          )
        }
        stats={own.data && <EventStats events={own.data.events} />}
      />
      {isAdmin && <WaitingForApproval />}
      <Card
        title={allClubs ? 'All clubs' : isAdmin ? 'Upcoming events' : 'Your events'}
        subtitle={
          allClubs ? 'Upcoming events from every club and department, to look at only.' : 'Pick one to manage it below.'
        }
        actions={
          !isAdmin && (
            <div className="chip-row" role="group" aria-label="Whose events">
              <button type="button" className="chip" aria-pressed={!allClubs} onClick={() => setParams({})}>
                Mine
              </button>
              <button type="button" className="chip" aria-pressed={allClubs} onClick={() => setParams({ view: 'all' })}>
                All clubs
              </button>
            </div>
          )
        }
      >
        {allClubs ? (
          <QueryView
            query={others}
            loadingLabel="Loading events"
            isEmpty={(data) => data.events.length === 0}
            empty={<p className="muted">No upcoming events yet.</p>}
          >
            {(data) => <EventTiles events={data.events} total={data.total} readOnly />}
          </QueryView>
        ) : (
          <QueryView
            query={own}
            loadingLabel="Loading events"
            isEmpty={(data) => data.events.length === 0}
            empty={
              <Empty title={isAdmin ? 'No upcoming events' : 'You have no events yet'}>
                {!isAdmin && (
                  <p>
                    <Link to="/requests">Request an event</Link>. Once an admin approves it, book a room for it and add
                    slots.
                  </p>
                )}
              </Empty>
            }
          >
            {(data) => (
              <EventTiles
                events={data.events}
                total={data.total}
                selectedId={selectedId}
                showHost={isAdmin}
                onPick={setPickedId}
              />
            )}
          </QueryView>
        )}
      </Card>
      {selectedId && (
        <SelectedEvent
          key={selectedId}
          eventId={selectedId}
          card={selectedCard}
          bringIntoView={pickedId === selectedId}
          onInView={() => setPickedId(null)}
        />
      )}
    </>
  );
}

/** On arrival: an event on right now, else the next one still to come, else the first. */
function firstToShow(events) {
  return (
    events.find((event) => event.liveNow) ??
    events.find((event) => !hasEnded(event) && event.review?.status !== 'rejected') ??
    events[0]
  );
}

const hasEnded = (event) => Boolean(event.endsAt) && new Date(event.endsAt) <= new Date();

/** Where an event is: its review until approved, then Draft, Published, Live or Done by its slots. */
export function eventStatus(event) {
  if (event.review && event.review.status !== 'approved') {
    return { key: event.review.status, label: REVIEW_LABELS[event.review.status] };
  }
  if (event.slotCount === 0) return { key: 'draft', label: 'Draft' };
  if (event.liveNow) return { key: 'live', label: 'Live' };
  if (hasEnded(event)) return { key: 'done', label: 'Done' };
  return { key: 'published', label: 'Published' };
}

function EventStats({ events }) {
  let registered = 0;
  let capacity = 0;
  for (const event of events) {
    registered += event.seats?.registered ?? 0;
    capacity += event.seats?.capacity ?? 0;
  }
  return (
    <>
      <StatCard icon="activity" label="Live now" value={events.filter((event) => event.liveNow).length} />
      <StatCard
        icon="chart"
        label="Seats filled"
        value={capacity > 0 ? `${Math.round((registered / capacity) * 100)}%` : '–'}
      />
      <StatCard icon="ticket" label="Registrations" value={number.format(registered)} />
    </>
  );
}

function EventTiles({ events, total, selectedId, readOnly = false, showHost = readOnly, onPick }) {
  return (
    <>
      <ul className="event-tiles">
        {events.map((event) => {
          const status = eventStatus(event);
          const selected = event.id === selectedId;
          return (
            <li key={event.id} className={selected ? 'event-tile is-selected' : 'event-tile'}>
              <Poster url={event.posterUrl} title={event.title} />
              <div className="event-tile-body">
                <p className="event-tile-title">
                  {readOnly ? (
                    <Link to={`/events/${event.id}`}>{event.title}</Link>
                  ) : (
                    <Link
                      to={{ search: `?${new URLSearchParams({ event: event.id })}` }}
                      aria-current={selected ? 'true' : undefined}
                      preventScrollReset
                      onClick={selected ? undefined : () => onPick(event.id)}
                    >
                      {event.title}
                    </Link>
                  )}
                </p>
                {showHost && <p className="muted small">{hostName(event.host)}</p>}
                <p className="muted small">{whenText(event)}</p>
                <p className="muted small">{event.venues.length > 0 ? event.venues.join(', ') : 'No room yet'}</p>
                <span className={`tag status-${status.key}`}>{status.label}</span>
              </div>
            </li>
          );
        })}
      </ul>
      {total > events.length && (
        <p className="muted small">
          Showing the first {events.length} of {total}. Search for others on the Events page.
        </p>
      )}
    </>
  );
}

function whenText(event) {
  if (!event.startsAt) {
    return event.preferredStartsAt ? `Preferred ${formatDay(event.preferredStartsAt)}` : 'No slots yet';
  }
  const when =
    festDayKey(event.startsAt) === festDayKey(event.endsAt)
      ? formatTimeRange(event.startsAt, event.endsAt)
      : `${formatDay(event.startsAt)} – ${formatDay(event.endsAt)}`;
  return event.slotCount > 1 ? `${when} (${event.slotCount} slots)` : when;
}

/** The picked event: its description, poster and slots, with footfall beside them. */
function SelectedEvent({ eventId, card, bringIntoView, onInView }) {
  const event = useQuery({ queryKey: ['events', 'detail', eventId], queryFn: () => api(`/events/${eventId}`) });
  const panel = useRef(null);
  const loaded = !event.isPending;
  useEffect(() => {
    if (!bringIntoView || !loaded) return;
    panel.current?.scrollIntoView?.({ block: 'start' });
    onInView();
  }, [bringIntoView, loaded, onInView]);

  return (
    <div ref={panel} className="selected-panel">
      <SelectedContent event={event} card={card} />
    </div>
  );
}

function SelectedContent({ event, card }) {
  if (event.error?.status === 404) {
    return (
      <Card>
        <Empty title="Event not found">
          <Link to="/manage">Back to your events</Link>
        </Empty>
      </Card>
    );
  }

  return (
    <QueryView query={event} loadingLabel="Loading the event">
      {(data) =>
        data.canManage ? (
          <SelectedSections event={data} status={card && eventStatus(card)} />
        ) : (
          <Card>
            <Empty title="Only the club or department hosting this event, or an admin, can manage it">
              <Link to={`/events/${data.id}`}>See the event page</Link>
            </Empty>
          </Card>
        )
      }
    </QueryView>
  );
}

function SelectedSections({ event, status }) {
  const approved = event.review.status === 'approved';
  const fee = event.feePaise > 0 ? `${formatRupees(event.feePaise)} entry` : 'Free entry';

  return (
    <div className="split-row">
      <Card
        title={event.title}
        subtitle={`${eventTypeLabel(event.eventType)} · ${fee}`}
        actions={
          <>
            <Link to={`/manage/${event.id}`}>Edit details</Link>
            {approved && <Link to={`/events/${event.id}`}>See it as attendees do</Link>}
          </>
        }
      >
        <div className="selected-head">
          <Poster url={event.posterUrl} title={event.title} />
          <div className="selected-text">
            {status && <span className={`tag status-${status.key}`}>{status.label}</span>}
            <p>{event.details || <span className="muted">No description yet.</span>}</p>
          </div>
        </div>
        <PosterUpload event={event} />
        {approved ? (
          <>
            <h3 className="selected-sub">Slots</h3>
            <SlotsTable event={event} warnings={false} />
          </>
        ) : (
          <ReviewNote event={event} />
        )}
      </Card>
      {approved ? (
        <FootfallSummary event={event} />
      ) : (
        <Card title="Footfall">
          <p className="muted small">Footfall shows here once the event is approved and has slots.</p>
        </Card>
      )}
    </div>
  );
}

function ReviewNote({ event }) {
  const { status, note } = event.review;
  if (status === 'pending') {
    const preferred = event.preferredStartsAt
      ? ` You asked for ${formatDay(event.preferredStartsAt)}, ${formatTime(event.preferredStartsAt)}.`
      : '';
    return <p className="small">Waiting for an admin to approve it. Rooms and slots come after that.{preferred}</p>;
  }
  return (
    <div className="small">
      <p>Not approved, and that decision is final.</p>
      {note && <p>Admin’s note: {note}</p>}
      <p>
        <Link to="/requests">Send a new request</Link> with the changes the admin asked for.
      </p>
    </div>
  );
}

/** Event requests from every club and department, for an admin to decide. */
function WaitingForApproval() {
  const pending = useQuery({
    queryKey: ['events', 'list', 'pending'],
    queryFn: () => api(`/events?${new URLSearchParams({ review: 'pending', pageSize: String(PAGE_SIZE) })}`),
  });
  return (
    <Card title="Waiting for approval">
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
                  {[
                    hostName(event.host),
                    formatRupees(event.feePaise),
                    event.preferredStartsAt && `preferred ${formatDay(event.preferredStartsAt)}`,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Card>
  );
}
