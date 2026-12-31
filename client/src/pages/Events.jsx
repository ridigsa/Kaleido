import { useCallback, useId, useState } from 'react';
import { keepPreviousData, useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { LiveAnnouncements } from '../components/Announcements.jsx';
import Dialog from '../components/Dialog.jsx';
import Icon from '../components/Icon.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, ErrorState, Loading, QueryView } from '../components/States.jsx';
import { festDayEnd, festDayKey, festDayStart, formatDay, formatRupees, formatTimeRange, hostName } from '../format.js';
import { EventDetails } from './EventPage.jsx';

export const EVENTS_PAGE_SIZE = 24;

const SHOW_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'headliners', label: 'Headliners' },
  { value: 'clubs', label: 'Clubs' },
  { value: 'departments', label: 'Departments' },
];
const GROUP_OPTIONS = [
  { value: '', label: 'By event' },
  { value: 'club', label: 'By club' },
];

// The filters live in the address, so Back, reload and shared links keep
// them. `event` is the event open in the drawer.
function readFilters(params) {
  const show = params.get('show') ?? '';
  return {
    q: params.get('q') ?? '',
    day: /^\d{4}-\d{2}-\d{2}$/.test(params.get('day') ?? '') ? params.get('day') : '',
    show: SHOW_OPTIONS.some((o) => o.value === show) ? show : '',
  };
}

function toApiQuery({ q, day, show }, page, extra = {}) {
  const query = new URLSearchParams({ page: String(page), pageSize: String(EVENTS_PAGE_SIZE), ...extra });
  if (q) query.set('q', q);
  if (day) {
    query.set('from', festDayStart(day));
    query.set('to', festDayEnd(day));
  }
  if (show && !extra.show) query.set('show', show);
  return query.toString();
}

function useEventList(filters, extra = {}, enabled = true) {
  return useInfiniteQuery({
    queryKey: ['events', 'browse', filters, extra],
    queryFn: ({ pageParam }) => api(`/events?${toApiQuery(filters, pageParam, extra)}`),
    initialPageParam: 1,
    getNextPageParam: (last) => (last.page * last.pageSize < last.total ? last.page + 1 : undefined),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export default function Events() {
  useDocumentTitle('Events');
  const { can } = useAuth();
  const [params, setParams] = useSearchParams();
  const filters = readFilters(params);
  const group = params.get('group') === 'club' ? 'club' : '';
  const openId = params.get('event');
  const filtered = Boolean(filters.q || filters.day || filters.show);

  // With no kind chosen, headliners get a row of their own above the rest.
  const headliners = useEventList(filters, { show: 'headliners' }, !filters.show);
  const events = useEventList(filters);
  const days = useQuery({ queryKey: ['events', 'days'], queryFn: () => api('/events/days') });
  const schedule = useQuery({
    queryKey: ['schedule'],
    queryFn: () => api('/events/schedule'),
    enabled: can('event:register'),
  });

  const setParam = useCallback(
    (name, value) => {
      setParams(
        (current) => {
          const next = new URLSearchParams(current);
          if (value) next.set(name, value);
          else next.delete(name);
          return next;
        },
        { replace: name === 'event' ? false : true },
      );
    },
    [setParams],
  );
  const closeDrawer = useCallback(() => setParam('event', ''), [setParam]);

  const today = festDayKey(new Date());
  const allEvents = (query) => query.data?.pages.flatMap((page) => page.events) ?? [];

  return (
    <>
      <LiveAnnouncements page="/events" />
      <PageHeader
        title="Events"
        subtitle="Everything on at the fest."
        stats={
          days.data && (
            <>
              <StatCard
                icon="calendar"
                label="Events today"
                value={days.data.days.find((d) => d.day === today)?.events ?? 0}
              />
              <StatCard icon="flag" label="Fest days ahead" value={days.data.days.length} />
              {schedule.data && (
                <StatCard
                  icon="ticket"
                  label="Registered"
                  value={schedule.data.registrations.filter((r) => !r.slot.hasEnded).length}
                />
              )}
            </>
          )
        }
      />

      <Card className="filters-card">
        <SearchForm key={filters.q} q={filters.q} onSearch={(q) => setParam('q', q.trim())} />
        <div className="filter-rows">
          <ChipGroup
            label="Day"
            value={filters.day}
            onChange={(day) => setParam('day', day)}
            options={[
              { value: '', label: 'All days' },
              ...(days.data?.days ?? []).map((d) => ({ value: d.day, label: formatDay(festDayStart(d.day)) })),
            ]}
          />
          <ChipGroup label="Show" value={filters.show} onChange={(show) => setParam('show', show)} options={SHOW_OPTIONS} />
          <ChipGroup label="Group" value={group} onChange={(value) => setParam('group', value)} options={GROUP_OPTIONS} />
        </div>
      </Card>

      {!filters.show && <HeadlinerRow query={headliners} events={allEvents(headliners)} onOpen={(id) => setParam('event', id)} />}

      <QueryView
        query={events}
        loadingLabel="Loading events"
        isEmpty={(data) => data.pages[0].total === 0}
        empty={
          <Card>
            <Empty title={filtered ? 'No events match these filters' : 'No upcoming events yet'}>
              {filtered ? (
                <button type="button" onClick={() => setParams({})}>
                  Clear filters
                </button>
              ) : (
                <p>Clubs and departments are still adding them. Check back soon.</p>
              )}
            </Empty>
          </Card>
        }
      >
        {() => {
          const shown = filters.show ? allEvents(events) : allEvents(events).filter((e) => !e.headliner);
          const title = filters.show
            ? SHOW_OPTIONS.find((o) => o.value === filters.show).label
            : 'Clubs and departments';
          return (
            // Counts include the headliners shown above, so they are given only for one kind.
            <Card title={title} subtitle={filters.show ? resultSummary(events.data) : undefined}>
              {shown.length === 0 ? (
                <p className="muted">Nothing here beyond the headliners above.</p>
              ) : group === 'club' ? (
                <ClubGroups events={shown} onOpen={(id) => setParam('event', id)} />
              ) : (
                <EventGrid events={shown} onOpen={(id) => setParam('event', id)} />
              )}
              <MoreButton query={events} />
            </Card>
          );
        }}
      </QueryView>

      {openId && <EventDrawer id={openId} onClose={closeDrawer} />}
    </>
  );
}

function SearchForm({ q, onSearch }) {
  const [text, setText] = useState(q);
  const id = useId();
  return (
    <form
      className="search-form"
      role="search"
      aria-label="Find events"
      onSubmit={(e) => {
        e.preventDefault();
        onSearch(text);
      }}
    >
      <label htmlFor={id} className="visually-hidden">
        Search
      </label>
      <span className="search-box">
        <Icon name="search" size={18} />
        <input
          id={id}
          type="search"
          value={text}
          maxLength={100}
          placeholder="Search events, clubs or departments"
          onChange={(e) => setText(e.target.value)}
        />
      </span>
      <button type="submit" className="primary">
        Search
      </button>
    </form>
  );
}

function ChipGroup({ label, value, options, onChange }) {
  return (
    <div className="chip-filter">
      <span className="chip-filter-label" id={`filter-${label}`}>
        {label}
      </span>
      <div className="chip-row" role="group" aria-labelledby={`filter-${label}`}>
        {options.map((option) => (
          <button
            key={option.value || 'all'}
            type="button"
            className="chip"
            aria-pressed={option.value === value}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function HeadlinerRow({ query, events, onOpen }) {
  if (query.isPending) return null;
  if (query.isError) return <ErrorState error={query.error} title="Headliners could not be loaded" />;
  if (events.length === 0) return null;
  return (
    <Card title="Headliners" subtitle="On the main auditorium stage and the library lawn">
      <EventGrid events={events} onOpen={onOpen} featured />
      <MoreButton query={query} />
    </Card>
  );
}

function ClubGroups({ events, onOpen }) {
  const groups = new Map();
  for (const event of events) {
    const name = hostName(event.host);
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name).push(event);
  }
  return (
    <div className="club-groups">
      {[...groups].map(([name, list]) => (
        <section key={name} className="club-group" aria-label={name}>
          <h3 className="club-group-name">{name}</h3>
          <EventGrid events={list} onOpen={onOpen} />
        </section>
      ))}
    </div>
  );
}

function EventGrid({ events, onOpen, featured }) {
  return (
    <ul className={featured ? 'event-grid featured' : 'event-grid'}>
      {events.map((event) => (
        <EventCard key={event.id} event={event} onOpen={onOpen} />
      ))}
    </ul>
  );
}

function EventCard({ event, onOpen }) {
  return (
    <li className="event-card">
      <Poster url={event.posterUrl} title={event.title} />
      <div className="event-card-body">
        <h3 className="event-card-title">
          <Link
            to={`/events/${event.id}`}
            onClick={(e) => {
              // A plain click opens the drawer; a new tab still gets the full page.
              if (e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
              e.preventDefault();
              onOpen(event.id);
            }}
          >
            {event.title}
          </Link>
        </h3>
        <p className="muted small">{hostName(event.host)}</p>
        <p className="small">{whenText(event)}</p>
        {event.venues.length > 0 && <p className="small muted">{event.venues.join(', ')}</p>}
        <p className="small event-card-meta">
          <span className="fee">{formatRupees(event.feePaise)}</span>
          {event.slotCount > 1 && <> · {event.slotCount} slots</>}
          <SeatsTag event={event} />
        </p>
      </div>
    </li>
  );
}

function SeatsTag({ event }) {
  if (event.seatsLeft === undefined || !event.startsAt) return null;
  if (event.seatsLeft === 0) return <span className="tag tag-full">Full</span>;
  if (event.fillingFast) return <span className="tag tag-strong">Filling fast</span>;
  return (
    <span className="tag">
      {event.seatsLeft} {event.seatsLeft === 1 ? 'seat' : 'seats'} left
    </span>
  );
}

function MoreButton({ query }) {
  if (!query.hasNextPage) return null;
  return (
    <div className="more">
      <button type="button" onClick={() => query.fetchNextPage()} disabled={query.isFetchingNextPage}>
        {query.isFetchingNextPage ? 'Loading…' : 'Show more events'}
      </button>
    </div>
  );
}

function EventDrawer({ id, onClose }) {
  const titleId = useId();
  const event = useQuery({ queryKey: ['events', 'detail', id], queryFn: () => api(`/events/${id}`) });

  return (
    <Dialog titleId={titleId} onClose={onClose} variant="drawer" className="drawer">
      <div className="drawer-bar">
        <Link to={`/events/${id}`}>Open full page</Link>
        <button type="button" onClick={onClose}>
          Close
        </button>
      </div>
      {event.isPending && <Loading label="Loading event" />}
      {event.isError && (
        <>
          <h2 id={titleId} className="card-title">
            Event not available
          </h2>
          <ErrorState error={event.error} />
        </>
      )}
      {event.data && <EventDetails event={event.data} level={2} titleId={titleId} />}
    </Dialog>
  );
}

function resultSummary(data) {
  const total = data.pages[0].total;
  const loaded = data.pages.reduce((n, page) => n + page.events.length, 0);
  const word = total === 1 ? 'event' : 'events';
  return loaded < total ? `Showing ${loaded} of ${total} ${word}` : `${total} ${word}`;
}

// First slot to last: one time range on a single day, otherwise the days it spans.
function whenText({ startsAt, endsAt }) {
  if (!startsAt) return 'No slots yet';
  if (festDayKey(startsAt) === festDayKey(endsAt)) return formatTimeRange(startsAt, endsAt);
  return `${formatDay(startsAt)} – ${formatDay(endsAt)}`;
}
