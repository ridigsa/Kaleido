import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { api } from '../api.js';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Card, PageHeader, StatCard } from '../components/Page.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { festDayKey, festDayStart, formatDay, formatTime } from '../format.js';

export const ROOM_KINDS = [
  ['auditorium', 'Auditorium'],
  ['seminar_hall', 'Seminar hall'],
  ['classroom', 'Classroom'],
  ['lab', 'Lab'],
  ['open_air', 'Open air'],
  ['other', 'Other'],
];
const kindLabel = Object.fromEntries(ROOM_KINDS);
const number = new Intl.NumberFormat('en-IN');
const HOUR = 3_600_000;

/** "projector, sound" from the list, and back. Amenities are kept in lower case. */
const amenitiesText = (list) => list.join(', ');
const amenitiesList = (text) =>
  text
    .split(',')
    .map((item) => item.trim().toLowerCase())
    .filter(Boolean);

// The server lists the smallest room first, for clubs picking one; admins look rooms up by name.
const byName = (rooms) => rooms.toSorted((a, b) => a.name.localeCompare(b.name, 'en', { numeric: true }));

function matches(room, { kind, search }) {
  if (kind && room.kind !== kind) return false;
  const words = search.trim().toLowerCase();
  return !words || `${room.name} ${room.building ?? ''}`.toLowerCase().includes(words);
}

/**
 * Admins: every room clubs can book, changed in place or switched off, a
 * form to add one, and one day's timetable across the rooms booked that day.
 */
export default function Rooms() {
  useDocumentTitle('Rooms');
  const today = festDayKey(new Date());
  const [kind, setKind] = useState('');
  const [search, setSearch] = useState('');
  const [day, setDay] = useState(today);
  const searchId = useId();

  const rooms = useQuery({ queryKey: ['rooms', 'all'], queryFn: () => api('/rooms?includeInactive=true') });
  const timetable = useQuery({
    queryKey: ['rooms', 'timetable', day],
    queryFn: () => api(`/rooms/timetable?${new URLSearchParams({ day })}`),
  });
  const filters = { kind, search };
  const all = rooms.data?.rooms ?? [];
  const switchedOff = all.filter((room) => !room.isActive).length;

  return (
    <>
      <PageHeader
        title="Rooms"
        subtitle="Every room clubs can book, and what's on in each today."
        stats={
          rooms.data &&
          timetable.data && (
            <>
              <StatCard
                label="Rooms"
                value={number.format(all.length - switchedOff)}
                icon="door"
                hint={switchedOff > 0 ? `${number.format(switchedOff)} switched off` : 'All open for booking'}
              />
              <StatCard label="Booked today" value={number.format(timetable.data.today.bookedRooms)} icon="calendar" />
              <StatCard label="Free now" value={number.format(timetable.data.today.freeNow)} icon="clock" />
            </>
          )
        }
      />

      <div className="filter-bar room-filters" role="search" aria-label="Find rooms">
        <div className="chip-row" role="group" aria-label="Kind of room">
          {[['', 'All'], ...ROOM_KINDS].map(([value, label]) => (
            <button
              key={label}
              type="button"
              className="chip"
              aria-pressed={kind === value}
              onClick={() => setKind(value)}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="field">
          <label htmlFor={searchId}>Search</label>
          <input
            id={searchId}
            type="search"
            placeholder="A room or building"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
      </div>

      <div className="split-row">
        <Card title="All rooms" subtitle="Switching a room off hides it from new bookings.">
          <QueryView
            query={rooms}
            loadingLabel="Loading rooms"
            isEmpty={(body) => body.rooms.length === 0}
            empty={
              <Empty title="No rooms yet">
                <p>Add one so clubs can book it.</p>
              </Empty>
            }
          >
            {(body) => <RoomTable rooms={byName(body.rooms.filter((room) => matches(room, filters)))} />}
          </QueryView>
        </Card>
        <AddRoomForm />
      </div>

      <Timetable query={timetable} day={day} today={today} onDay={setDay} filters={filters} />
    </>
  );
}

function useRoomChange(roomId) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (change) => api(`/rooms/${roomId}`, { method: 'PATCH', body: change }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rooms'] }),
  });
}

function RoomTable({ rooms }) {
  const [editing, setEditing] = useState(null);
  if (rooms.length === 0) return <p className="muted small">No rooms match.</p>;
  return (
    <div className="table-scroll tall-scroll" tabIndex={0} role="region" aria-label="Every room">
      <table className="room-table">
        <thead>
          <tr>
            <th scope="col">Room</th>
            <th scope="col">Kind</th>
            <th scope="col" className="num">
              Seats
            </th>
            <th scope="col">Status</th>
            <th scope="col">
              <span className="visually-hidden">Changes</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rooms.map((room) =>
            editing === room.id ? (
              <EditRoomRow key={room.id} room={room} onDone={() => setEditing(null)} />
            ) : (
              <RoomRow key={room.id} room={room} onEdit={() => setEditing(room.id)} />
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function RoomRow({ room, onEdit }) {
  const change = useRoomChange(room.id);
  return (
    <>
      <tr className={room.isActive ? undefined : 'is-past'}>
        <th scope="row">
          {room.name}
          {room.isHeadline && <span className="tag status-approved headline-tag">Headline venue</span>}
          {room.building && <span className="cell-sub muted small">{room.building}</span>}
        </th>
        <td>{kindLabel[room.kind] ?? room.kind}</td>
        <td className="num">{number.format(room.capacity)}</td>
        <td>{room.isActive ? 'On' : 'Off'}</td>
        <td className="row-actions">
          <button type="button" aria-label={`Edit ${room.name}`} onClick={onEdit}>
            Edit
          </button>
          <button
            type="button"
            className={room.isActive ? 'danger' : undefined}
            aria-label={`${room.isActive ? 'Switch off' : 'Switch on'} ${room.name}`}
            disabled={change.isPending}
            onClick={() => change.mutate({ isActive: !room.isActive })}
          >
            {room.isActive ? 'Switch off' : 'Switch on'}
          </button>
        </td>
      </tr>
      {change.isError && (
        <tr className="is-open">
          <td colSpan={5}>
            <ErrorState error={change.error} />
          </td>
        </tr>
      )}
    </>
  );
}

function EditRoomRow({ room, onDone }) {
  const id = useId();
  const [form, setForm] = useState({
    name: room.name,
    building: room.building ?? '',
    kind: room.kind,
    capacity: String(room.capacity),
    amenities: amenitiesText(room.amenities),
  });
  const [checked, setChecked] = useState(false);
  const save = useRoomChange(room.id);
  const problem = roomProblem(form);
  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  function submit() {
    setChecked(true);
    if (problem) return;
    save.mutate(
      {
        name: form.name.trim(),
        building: form.building.trim() || null,
        kind: form.kind,
        capacity: Number(form.capacity),
        amenities: amenitiesList(form.amenities),
      },
      { onSuccess: onDone },
    );
  }

  return (
    <tr className="is-open">
      <td colSpan={5}>
        <div className="room-edit" role="group" aria-label={`Change ${room.name}`}>
          <RoomFields id={id} form={form} set={set} />
          <div className="actions">
            <button type="button" className="primary" disabled={save.isPending} onClick={submit}>
              {save.isPending ? 'Saving…' : 'Save'}
            </button>
            <button type="button" onClick={onDone}>
              Cancel
            </button>
          </div>
        </div>
        {checked && problem && <p className="field-error">{problem}</p>}
        {save.isError && <ErrorState error={save.error} />}
      </td>
    </tr>
  );
}

function roomProblem(form) {
  if (form.name.trim().length < 2) return 'Give the room a name of at least 2 letters';
  const seats = Number(form.capacity);
  if (!/^\d+$/.test(form.capacity.trim()) || seats < 1 || seats > 100_000) return 'Seats is a whole number from 1';
  return null;
}

function RoomFields({ id, form, set }) {
  return (
    <div className="room-fields">
      <div className="field">
        <label htmlFor={`${id}-name`}>Name</label>
        <input id={`${id}-name`} value={form.name} maxLength={80} onChange={set('name')} />
      </div>
      <div className="field">
        <label htmlFor={`${id}-building`}>Building</label>
        <input
          id={`${id}-building`}
          value={form.building}
          maxLength={80}
          placeholder="I block"
          onChange={set('building')}
        />
      </div>
      <div className="field">
        <label htmlFor={`${id}-kind`}>Kind</label>
        <select id={`${id}-kind`} value={form.kind} onChange={set('kind')}>
          {ROOM_KINDS.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label htmlFor={`${id}-capacity`}>Seats</label>
        <input id={`${id}-capacity`} inputMode="numeric" value={form.capacity} onChange={set('capacity')} />
      </div>
      <div className="field wide-field">
        <label htmlFor={`${id}-amenities`}>Amenities</label>
        <input
          id={`${id}-amenities`}
          value={form.amenities}
          placeholder="projector, sound, stage"
          aria-describedby={`${id}-amenities-hint`}
          onChange={set('amenities')}
        />
        <p id={`${id}-amenities-hint`} className="hint">
          Separated by commas. Clubs see these when they book.
        </p>
      </div>
    </div>
  );
}

const EMPTY_ROOM = { name: '', building: '', kind: 'classroom', capacity: '', amenities: '' };

function AddRoomForm() {
  const id = useId();
  const queryClient = useQueryClient();
  const [form, setForm] = useState(EMPTY_ROOM);
  const [checked, setChecked] = useState(false);
  const add = useMutation({
    mutationFn: (room) => api('/rooms', { method: 'POST', body: room }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['rooms'] }),
  });
  const problem = roomProblem(form);
  const set = (field) => (e) => setForm({ ...form, [field]: e.target.value });

  function submit(e) {
    e.preventDefault();
    setChecked(true);
    if (problem) return;
    const building = form.building.trim();
    add.mutate(
      {
        name: form.name.trim(),
        ...(building && { building }),
        kind: form.kind,
        capacity: Number(form.capacity),
        amenities: amenitiesList(form.amenities),
      },
      {
        onSuccess: () => {
          setForm(EMPTY_ROOM);
          setChecked(false);
        },
      },
    );
  }

  return (
    <Card title="Add a room" subtitle="It can be booked as soon as it's added.">
      <form onSubmit={submit} noValidate aria-label="Add a room">
        <RoomFields id={id} form={form} set={set} />
        {checked && problem && <p className="field-error">{problem}</p>}
        <button type="submit" className="primary" disabled={add.isPending}>
          {add.isPending ? 'Adding…' : 'Add room'}
        </button>
        {add.isSuccess && (
          <p className="success" role="status">
            Added {add.data.name}.
          </p>
        )}
        {add.isError && <ErrorState error={add.error} />}
      </form>
    </Card>
  );
}

const FIRST_HOUR = 8;
const LAST_HOUR = 23;

/** Where a booking sits on the day's scale, in hours from midnight on the campus clock, cut to the day. */
function hoursIntoDay(iso, dayStart) {
  return Math.min(24, Math.max(0, (Date.parse(iso) - dayStart) / HOUR));
}

function Timetable({ query, day, today, onDay, filters }) {
  const dayId = useId();
  const days = useQuery({ queryKey: ['events', 'days'], queryFn: () => api('/events/days') });
  const choices = [...new Set([today, ...(days.data?.days ?? []).map((d) => d.day)])].sort();

  return (
    <Card
      title="Timetable"
      subtitle="The rooms booked that day, each approved booking a bar."
      actions={
        <div className="field">
          <label htmlFor={dayId}>Day</label>
          <select id={dayId} value={day} onChange={(e) => onDay(e.target.value)}>
            {choices.map((choice) => (
              <option key={choice} value={choice}>
                {choice === today ? `Today, ${formatDay(festDayStart(choice))}` : formatDay(festDayStart(choice))}
              </option>
            ))}
          </select>
        </div>
      }
    >
      <QueryView query={query} loadingLabel="Loading the timetable">
        {(body) => (
          <TimetableGrid
            day={body.day}
            rooms={body.rooms.filter((room) => matches(room, filters))}
            bookedThatDay={body.rooms.length}
          />
        )}
      </QueryView>
    </Card>
  );
}

function TimetableGrid({ day, rooms, bookedThatDay }) {
  if (bookedThatDay === 0) return <p className="muted small">No rooms booked that day.</p>;
  if (rooms.length === 0) return <p className="muted small">None of the rooms booked that day match.</p>;
  const dayStart = Date.parse(festDayStart(day));
  const bookings = rooms.flatMap((room) => room.bookings);
  // 08:00 to 23:00, widened for anything booked earlier or later that day.
  const first = Math.min(FIRST_HOUR, ...bookings.map((b) => Math.floor(hoursIntoDay(b.startsAt, dayStart))));
  const last = Math.max(LAST_HOUR, ...bookings.map((b) => Math.ceil(hoursIntoDay(b.endsAt, dayStart))));
  const span = last - first;
  const at = (hours) => `${((hours - first) / span) * 100}%`;
  // Each hour labelled where it starts; the closing hour would hang off the end.
  const ticks = Array.from({ length: span }, (_, i) => first + i);

  return (
    <div className="timetable">
      <div className="timetable-scale" aria-hidden="true">
        {ticks.map((hour) => (
          <span key={hour} style={{ left: at(hour) }}>
            {String(hour % 24).padStart(2, '0')}
          </span>
        ))}
      </div>
      <ul className="timetable-rows" aria-label={`Bookings on ${formatDay(festDayStart(day))}`}>
        {rooms.map((room) => (
          <li key={room.id} className="timetable-row">
            <p className="timetable-room">
              {room.name}
              {room.building && <span className="cell-sub muted small">{room.building}</span>}
            </p>
            <div className="timetable-track">
              {room.bookings.map((booking) => {
                const from = hoursIntoDay(booking.startsAt, dayStart);
                const to = hoursIntoDay(booking.endsAt, dayStart);
                const name = booking.eventTitle ?? booking.title;
                const when = `${formatTime(booking.startsAt)}–${formatTime(booking.endsAt)}`;
                return (
                  <Link
                    key={booking.id}
                    to="/bookings?status=approved"
                    className="timetable-bar"
                    style={{ left: at(from), width: `calc(${at(to)} - ${at(from)})` }}
                    aria-label={`${name}, ${when}, ${booking.organiser}`}
                    title={`${name}, ${when}, ${booking.organiser}`}
                  >
                    {name}
                  </Link>
                );
              })}
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
