import { useMemo } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, QueryView } from '../components/States.jsx';
import {
  festDayEnd,
  festDayKey,
  festDayStart,
  formatDay,
  formatRupees,
  formatTimeRange,
  hostName,
} from '../format.js';

export const EVENTS_PAGE_SIZE = 12;

const day = z.union([z.literal(''), z.iso.date('Pick a date')]);
const filtersSchema = z
  .object({
    q: z.string().trim().max(100, 'Keep the search under 100 characters'),
    from: day,
    to: day,
    sort: z.enum(['asc', 'desc']),
  })
  .refine((f) => !f.from || !f.to || f.to >= f.from, { path: ['to'], message: 'Pick a date on or after the first one' });

// The filters live in the address, so Back, reload and shared links keep them.
function readFilters(params) {
  return {
    q: params.get('q') ?? '',
    from: params.get('from') ?? '',
    to: params.get('to') ?? '',
    sort: params.get('sort') === 'desc' ? 'desc' : 'asc',
  };
}

function toApiQuery(filters, page) {
  const query = new URLSearchParams({ sort: filters.sort, page: String(page), pageSize: String(EVENTS_PAGE_SIZE) });
  if (filters.q) query.set('q', filters.q);
  if (filters.from) query.set('from', festDayStart(filters.from));
  if (filters.to) query.set('to', festDayEnd(filters.to));
  return query.toString();
}

export default function Events() {
  useDocumentTitle('Events');
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => readFilters(params), [params]);
  const page = Math.max(1, Number(params.get('page')) || 1);
  const filtered = Boolean(filters.q || filters.from || filters.to);

  const events = useQuery({
    queryKey: ['events', 'list', filters, page],
    queryFn: () => api(`/events?${toApiQuery(filters, page)}`),
    placeholderData: keepPreviousData,
  });

  function applyFilters(next) {
    const entries = Object.entries({ ...next, sort: next.sort === 'asc' ? '' : next.sort }).filter(([, v]) => v);
    setParams(new URLSearchParams(entries));
  }

  function goToPage(nextPage) {
    const next = new URLSearchParams(params);
    next.set('page', String(nextPage));
    setParams(next);
    document.getElementById('main')?.focus();
  }

  return (
    <>
      <h1>Events</h1>
      <EventFilters filters={filters} onApply={applyFilters} />
      <QueryView
        query={events}
        loadingLabel="Loading events"
        isEmpty={(data) => data.events.length === 0}
        empty={
          <Empty title={filtered ? 'No events match these filters' : 'No upcoming events yet'}>
            {filtered ? (
              <button type="button" onClick={() => setParams({})}>
                Clear filters
              </button>
            ) : (
              <p>Clubs and departments are still adding them. Check back soon.</p>
            )}
          </Empty>
        }
      >
        {(data) => (
          <>
            <p className="muted small" role="status">
              {resultSummary(data)}
            </p>
            <ul className="event-grid">
              {data.events.map((event) => (
                <EventCard key={event.id} event={event} />
              ))}
            </ul>
            <Pager data={data} onPage={goToPage} />
          </>
        )}
      </QueryView>
    </>
  );
}

function EventFilters({ filters, onApply }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(filtersSchema), values: filters });

  return (
    <form className="card filters" role="search" aria-label="Find events" onSubmit={handleSubmit(onApply)} noValidate>
      <TextField
        label="Search"
        type="search"
        placeholder="Event, club or department"
        error={errors.q}
        {...register('q')}
      />
      <TextField label="From" type="date" error={errors.from} {...register('from')} />
      <TextField label="To" type="date" error={errors.to} {...register('to')} />
      <TextField label="Order" as="select" {...register('sort')}>
        <option value="asc">Soonest first</option>
        <option value="desc">Latest first</option>
      </TextField>
      <button className="primary" type="submit">
        Show events
      </button>
    </form>
  );
}

function resultSummary({ events, page, pageSize, total }) {
  if (total <= events.length) return `${total} ${total === 1 ? 'event' : 'events'}`;
  const first = (page - 1) * pageSize + 1;
  return `Events ${first}–${first + events.length - 1} of ${total}`;
}

// First slot to last: one time range on a single day, otherwise the days it spans.
function whenText({ startsAt, endsAt }) {
  if (!startsAt) return 'No slots yet';
  if (festDayKey(startsAt) === festDayKey(endsAt)) return formatTimeRange(startsAt, endsAt);
  return `${formatDay(startsAt)} – ${formatDay(endsAt)}`;
}

function EventCard({ event }) {
  return (
    <li className="card event-card">
      <Poster url={event.posterUrl} title={event.title} />
      <div className="event-card-body">
        <h2 className="event-card-title">
          <Link to={`/events/${event.id}`}>{event.title}</Link>
        </h2>
        <p className="muted small">{hostName(event.host)}</p>
        <p className="small">{whenText(event)}</p>
        {event.venues.length > 0 && <p className="small muted">{event.venues.join(', ')}</p>}
        <p className="small">
          <span className="fee">{formatRupees(event.feePaise)}</span>
          {event.slotCount > 1 && <> · {event.slotCount} slots</>}
        </p>
      </div>
    </li>
  );
}

function Pager({ data, onPage }) {
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  if (pages === 1) return null;
  return (
    <nav className="pager" aria-label="Pages">
      <button type="button" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>
        Previous
      </button>
      <span className="muted small">
        Page {data.page} of {pages}
      </span>
      <button type="button" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>
        Next
      </button>
    </nav>
  );
}
