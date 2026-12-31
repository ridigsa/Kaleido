import { useId, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router';
import { api, apiBlob } from '../api.js';
import { useAuth } from '../auth.jsx';
import Icon from '../components/Icon.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import PassLookup from '../components/PassLookup.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { festDayKey, formatDay, formatTime, formatTimeRange } from '../format.js';

const EVENTS_PAGE_SIZE = 50;
const PAGE_SIZE = 50;
const number = new Intl.NumberFormat('en-IN');
const when = (iso) => `${formatDay(iso)}, ${formatTime(iso)}`;
// Today's times need no date.
const shortWhen = (iso) => (festDayKey(iso) === festDayKey(new Date()) ? formatTime(iso) : when(iso));

export const PASS_LABELS = {
  ready: { text: 'Ready', className: 'tag tag-ok' },
  used: { text: 'Used', className: 'tag' },
  unused: { text: 'Not used', className: 'tag' },
  none: { text: 'No pass needed', className: 'tag tag-quiet' },
  withdrawn: { text: 'Withdrawn', className: 'tag tag-full' },
};

const PASS_FILTERS = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'used', label: 'Used' },
  { value: 'unused', label: 'Not used' },
  { value: 'none', label: 'No pass' },
];

/**
 * Clubs and departments: who registered for each of their events, where
 * every pass stands, and a pass looked up by its code. Attendees appear by
 * first name and student ID only.
 */
export default function Registrations() {
  useDocumentTitle('Registrations and passes');
  const { user } = useAuth();
  const isAdmin = user.role === 'admin';
  const [params, setParams] = useSearchParams();
  const pickerId = useId();

  // The same list My events shows; only events with slots can have registrations.
  const own = useQuery({
    queryKey: ['events', 'list', 'manage', isAdmin],
    queryFn: () =>
      api(`/events?${new URLSearchParams({ mine: String(!isAdmin), pageSize: String(EVENTS_PAGE_SIZE) })}`),
  });
  const events = (own.data?.events ?? []).filter((event) => event.slotCount > 0);
  const eventId = params.get('event') ?? firstToShow(events)?.id ?? null;

  const activity = useQuery({
    queryKey: ['events', 'activity', eventId],
    queryFn: () => api(`/events/${eventId}/activity`),
    enabled: Boolean(eventId),
    refetchInterval: 15_000,
  });
  const totals = activity.data?.totals;
  const figure = (value) => (value === undefined ? '–' : number.format(value));

  return (
    <>
      <PageHeader
        title="Registrations and passes"
        subtitle="Who registered for each slot, and where every pass stands."
        actions={
          events.length > 0 && (
            <div className="field event-picker">
              <label htmlFor={pickerId}>Event</label>
              <select id={pickerId} value={eventId ?? ''} onChange={(e) => setParams({ event: e.target.value })}>
                {events.map((event) => (
                  <option key={event.id} value={event.id}>
                    {event.title}
                  </option>
                ))}
              </select>
            </div>
          )
        }
        stats={
          eventId && (
            <>
              <StatCard label="Registrations" value={figure(totals?.registrations)} icon="users" />
              <StatCard label="Passes issued" value={figure(totals?.passes)} icon="ticket" />
              <StatCard label="Checked in" value={figure(totals?.checkedIn)} icon="scan" />
            </>
          )
        }
      />

      <QueryView
        query={own}
        loadingLabel="Loading your events"
        isEmpty={() => events.length === 0}
        empty={
          <Card>
            <Empty title="No registrations yet">
              <p>People show up here as they register for your slots.</p>
            </Empty>
          </Card>
        }
      >
        {() => (
          <>
            <div className="split-row">
              {/* A new event starts with fresh filters. */}
              <AttendeesCard key={eventId} eventId={eventId} />
              <SlotsCard eventId={eventId} />
            </div>
            <div className="split-row">
              <LatestCard query={activity} />
              <PassLookup />
            </div>
          </>
        )}
      </QueryView>
    </>
  );
}

// A slot running now, then the next one to come, then the most recent.
function firstToShow(events) {
  const now = new Date();
  return (
    events.find((event) => event.liveNow) ??
    events.find((event) => event.endsAt && new Date(event.endsAt) > now) ??
    events[0]
  );
}

function AttendeesCard({ eventId }) {
  const [pass, setPass] = useState('all');
  const [slotId, setSlotId] = useState('');
  const [search, setSearch] = useState('');
  const [text, setText] = useState('');
  const [download, setDownload] = useState({ busy: false, error: null });
  const ids = { search: useId(), slot: useId() };

  const event = useQuery({ queryKey: ['events', 'detail', eventId], queryFn: () => api(`/events/${eventId}`) });
  const filters = new URLSearchParams({ pass });
  if (slotId) filters.set('slotId', slotId);
  if (search) filters.set('q', search);

  const list = useInfiniteQuery({
    queryKey: ['events', 'registrations', eventId, { pass, slotId, search }],
    queryFn: ({ pageParam }) =>
      api(
        `/events/${eventId}/registrations?${filters}&${new URLSearchParams({ page: pageParam, pageSize: PAGE_SIZE })}`,
      ),
    initialPageParam: 1,
    getNextPageParam: (last) => last.nextPage ?? undefined,
    placeholderData: keepPreviousData,
  });
  const narrowed = pass !== 'all' || Boolean(slotId) || Boolean(search);
  const slotNumber = new Map((event.data?.slots ?? []).map((slot) => [slot.id, slot.number]));

  async function downloadList() {
    setDownload({ busy: true, error: null });
    try {
      const blob = await apiBlob(`/events/${eventId}/registrations.csv?${filters}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName(event.data?.title);
      link.click();
      URL.revokeObjectURL(url);
      setDownload({ busy: false, error: null });
    } catch (error) {
      setDownload({ busy: false, error });
    }
  }

  function showAll() {
    setPass('all');
    setSlotId('');
    setSearch('');
    setText('');
  }

  return (
    <Card
      title="Registrations"
      subtitle="First name and student ID only, as Profile promises attendees."
      actions={
        <button type="button" onClick={downloadList} disabled={download.busy}>
          <Icon name="list" size={18} /> {download.busy ? 'Preparing…' : 'Download list'}
        </button>
      }
    >
      <div className="filter-bar">
        <div className="chip-row" role="group" aria-label="Pass">
          {PASS_FILTERS.map((f) => (
            <button
              key={f.value}
              type="button"
              className="chip"
              aria-pressed={pass === f.value}
              onClick={() => setPass(f.value)}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="filter-bar-fields">
          <label htmlFor={ids.slot} className="visually-hidden">
            Slot
          </label>
          <select id={ids.slot} value={slotId} onChange={(e) => setSlotId(e.target.value)}>
            <option value="">All slots</option>
            {(event.data?.slots ?? []).map((slot) => (
              <option key={slot.id} value={slot.id}>
                Slot {slot.number} · {formatTimeRange(slot.startsAt, slot.endsAt)}
              </option>
            ))}
          </select>
          <form
            className="search-form small-search"
            role="search"
            aria-label="Search registrations"
            onSubmit={(e) => {
              e.preventDefault();
              setSearch(text.trim());
            }}
          >
            <label htmlFor={ids.search} className="visually-hidden">
              Search registrations
            </label>
            <span className="search-box">
              <Icon name="search" size={18} />
              <input
                id={ids.search}
                type="search"
                value={text}
                maxLength={80}
                placeholder="Name, ID or pass code"
                onChange={(e) => setText(e.target.value)}
              />
            </span>
          </form>
        </div>
      </div>
      {download.error && <ErrorState error={download.error} title="The list could not be downloaded" />}

      <QueryView
        query={list}
        loadingLabel="Loading registrations"
        isEmpty={(data) => data.pages[0].total === 0}
        empty={
          narrowed ? (
            <Empty title="Nobody matches">
              <button type="button" onClick={showAll}>
                Show all
              </button>
            </Empty>
          ) : (
            <Empty title="No registrations yet">
              <p>People show up here as they register for your slots.</p>
            </Empty>
          )
        }
      >
        {(data) => (
          <>
            <p className="muted small" role="status">
              {number.format(data.pages[0].total)} {data.pages[0].total === 1 ? 'registration' : 'registrations'}
              {narrowed ? ' match' : ''}
            </p>
            <div className="table-scroll">
              <table className="attendees">
                <thead>
                  <tr>
                    <th scope="col">Name</th>
                    <th scope="col">Student ID</th>
                    <th scope="col">Slot</th>
                    <th scope="col">Registered</th>
                    <th scope="col">Pass</th>
                    <th scope="col">Checked in</th>
                  </tr>
                </thead>
                <tbody>
                  {data.pages
                    .flatMap((page) => page.registrations)
                    .map((r) => (
                      <tr key={r.id}>
                        <th scope="row">{r.firstName}</th>
                        <td>{r.studentId ?? <span className="muted">Guest</span>}</td>
                        <td>
                          {slotNumber.has(r.slot.id) && <>Slot {slotNumber.get(r.slot.id)} </>}
                          <span className="cell-sub muted small">
                            {formatTimeRange(r.slot.startsAt, r.slot.endsAt)}
                          </span>
                        </td>
                        <td>{when(r.registeredAt)}</td>
                        <td>
                          <span className={PASS_LABELS[r.pass].className}>{PASS_LABELS[r.pass].text}</span>
                        </td>
                        <td>{r.checkedInAt ? shortWhen(r.checkedInAt) : <span className="muted">–</span>}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
            {list.hasNextPage && (
              <div className="more">
                <button type="button" onClick={() => list.fetchNextPage()} disabled={list.isFetchingNextPage}>
                  {list.isFetchingNextPage ? 'Loading…' : 'Show more'}
                </button>
              </div>
            )}
          </>
        )}
      </QueryView>
    </Card>
  );
}

/** "Street Play Night" → street-play-night-registrations.csv, as the server names it. */
function fileName(title = '') {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'event'}-registrations.csv`;
}

/** Each slot's registrations against its seats, with a note once it is 95% full. */
function SlotsCard({ eventId }) {
  const event = useQuery({ queryKey: ['events', 'detail', eventId], queryFn: () => api(`/events/${eventId}`) });
  return (
    <Card title="Slots" subtitle="Registrations against seats.">
      <QueryView query={event} loadingLabel="Loading slots" isEmpty={(data) => data.slots.length === 0} empty={null}>
        {(data) => (
          <ul className="slot-meters" aria-label="Seats by slot">
            {data.slots.map((slot) => (
              <li key={slot.id} className="slot-meter">
                <p className="slot-meter-head">
                  <span>
                    Slot {slot.number}{' '}
                    <span className="muted small">{formatTimeRange(slot.startsAt, slot.endsAt)}</span>
                  </span>
                  <span className="small">
                    {number.format(slot.registered)} of {number.format(slot.capacity)}
                  </span>
                </p>
                <div className="hour-bar meter-track" aria-hidden="true">
                  {slot.registered > 0 && (
                    <span
                      className="segment segment-pass"
                      style={{ width: `${Math.min(slot.registered / slot.capacity, 1) * 100}%` }}
                    />
                  )}
                </div>
                <p className="muted small">{slot.venue.name}</p>
                {slot.nearlyFull && (
                  <p className="warning small" role="note">
                    Slot {slot.number} is {slot.registered}/{slot.capacity} full.
                  </p>
                )}
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Card>
  );
}

/** The newest registrations and check-ins, refreshed while the page is open. */
function LatestCard({ query }) {
  return (
    <Card title="Latest" subtitle="New registrations and check-ins, as they happen.">
      <QueryView
        query={query}
        loadingLabel="Loading the latest"
        isEmpty={(data) => data.latest.length === 0}
        empty={<Empty title="Nothing yet" />}
      >
        {(data) => (
          <ul className="activity-list">
            {data.latest.map((item) => (
              <li key={`${item.kind}-${item.registrationId}-${item.at}`}>
                <span className={item.kind === 'checkedIn' ? 'tag tag-ok' : 'tag'}>
                  {item.kind === 'checkedIn' ? 'Checked in' : 'Registered'}
                </span>
                <span>
                  <strong>{item.firstName}</strong> <span className="muted">{item.studentId ?? 'Guest'}</span>
                  <span className="cell-sub muted small">{formatTimeRange(item.slot.startsAt, item.slot.endsAt)}</span>
                </span>
                <time className="small" dateTime={item.at}>
                  {shortWhen(item.at)}
                </time>
              </li>
            ))}
          </ul>
        )}
      </QueryView>
    </Card>
  );
}
