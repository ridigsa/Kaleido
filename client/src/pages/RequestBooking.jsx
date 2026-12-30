import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useSearchParams } from 'react-router';
import { api } from '../api.js';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { festDateTime, festDayKey, formatTime, formatTimeRange } from '../format.js';

// The server's limits (server/src/routes/bookings.js), checked here first.
const MIN_MINUTES = 15;
const MAX_HOURS = 12;

const minutesOf = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export const whenSchema = z
  .object({
    day: z.iso.date('Pick the day'),
    start: z.iso.time({ precision: -1, error: 'Pick a start time' }),
    end: z.iso.time({ precision: -1, error: 'Pick an end time' }),
    people: z.coerce.number('Enter a number').int('Enter a whole number').min(1, 'At least 1 person').max(100_000),
  })
  .superRefine((when, ctx) => {
    const length = minutesOf(when.end) - minutesOf(when.start);
    if (length <= 0) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: 'End after the start, on the same day' });
    } else if (length < MIN_MINUTES) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: `A booking lasts at least ${MIN_MINUTES} minutes` });
    } else if (length > MAX_HOURS * 60) {
      ctx.addIssue({ code: 'custom', path: ['end'], message: `A booking lasts at most ${MAX_HOURS} hours` });
    }
  });

// The room is for one of the club's approved events, picked with the time.
const findSchema = z.intersection(z.object({ eventId: z.string().min(1, 'Pick the event the room is for') }), whenSchema);

const detailsSchema = z.object({
  roomId: z.string().min(1, 'Pick a room'),
  title: z.string().trim().max(120, 'Keep the name under 120 characters'),
  purpose: z.string().trim().min(3, 'Say what the room is for').max(2000),
  requirements: z.string().max(2000),
  notes: z.string().trim().max(2000),
});

// One need per line: "projector", "2 wireless mics".
const toRequirements = (text) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export default function RequestBooking() {
  useDocumentTitle('Request a room');
  const [params] = useSearchParams();
  const [when, setWhen] = useState(null);
  // Approved events of the club's that haven't ended: the ones a room can be booked for.
  const events = useQuery({
    queryKey: ['events', 'list', 'bookable'],
    queryFn: () =>
      api(`/events?${new URLSearchParams({ mine: 'true', review: 'approved', pageSize: '50' })}`).then((data) =>
        data.events.filter((event) => !event.endsAt || new Date(event.endsAt) > new Date()),
      ),
  });

  return (
    <>
      <Link to="/bookings" className="back-link">
        ← Room bookings
      </Link>
      <h1>Request a room</h1>
      <p className="muted">
        Rooms are booked for events an admin has approved. Pick the event and a time to see which rooms are free. An admin
        reviews each room request too; once it is approved, you can put the event&apos;s slots in it.
      </p>
      <QueryView
        query={events}
        loadingLabel="Loading your approved events"
        isEmpty={(list) => list.length === 0}
        empty={
          <Empty title="No approved event to book a room for">
            <p>
              <Link to="/manage/new">Request an event</Link> first. Once an admin approves it, come back to book its room.
            </p>
          </Empty>
        }
      >
        {(list) => {
          const linked = list.find((event) => event.id === params.get('event')) ?? (list.length === 1 ? list[0] : null);
          const preferred = linked?.preferredStartsAt;
          return (
            <>
              <WhenForm
                events={list}
                defaults={{
                  eventId: linked?.id ?? '',
                  day: params.get('day') ?? (preferred ? festDayKey(preferred) : ''),
                  start: params.get('start') ?? (preferred ? formatTime(preferred) : ''),
                  end: params.get('end') ?? '',
                  people: params.get('people') ?? '',
                }}
                onFind={setWhen}
              />
              {when && (
                <FreeRooms
                  key={JSON.stringify(when)}
                  when={when}
                  event={list.find((event) => event.id === when.eventId)}
                />
              )}
            </>
          );
        }}
      </QueryView>
    </>
  );
}

function WhenForm({ events, defaults, onFind }) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({ resolver: zodResolver(findSchema), defaultValues: defaults });

  return (
    <form className="card when-form" aria-label="When and how many" onSubmit={handleSubmit(onFind)} noValidate>
      <TextField label="Event" as="select" error={errors.eventId} {...register('eventId')}>
        <option value="">Pick the event</option>
        {events.map((event) => (
          <option key={event.id} value={event.id}>
            {event.title}
          </option>
        ))}
      </TextField>
      <TextField label="Day" type="date" error={errors.day} {...register('day')} />
      <TextField label="From" type="time" error={errors.start} {...register('start')} />
      <TextField label="To" type="time" error={errors.end} {...register('end')} />
      <TextField label="Expected people" type="number" min="1" inputMode="numeric" error={errors.people} {...register('people')} />
      <button className="primary" type="submit">
        Find free rooms
      </button>
    </form>
  );
}

function FreeRooms({ when, event }) {
  const startsAt = festDateTime(when.day, when.start);
  const endsAt = festDateTime(when.day, when.end);
  const rooms = useQuery({
    queryKey: ['rooms', 'free', startsAt, endsAt, when.people],
    queryFn: () =>
      api(`/rooms?${new URLSearchParams({ startsAt, endsAt, minCapacity: String(when.people) })}`).then((data) =>
        data.rooms.filter((room) => room.available),
      ),
  });

  return (
    <section className="card" aria-labelledby="free-rooms-heading">
      <h2 id="free-rooms-heading">Free rooms for {formatTimeRange(startsAt, endsAt)}</h2>
      <QueryView
        query={rooms}
        loadingLabel="Finding free rooms"
        isEmpty={(free) => free.length === 0}
        empty={
          <Empty title="No room is free for that many people then">
            <p>Try another time, or fewer people.</p>
          </Empty>
        }
      >
        {(free) => <BookingDetails rooms={free} when={when} event={event} startsAt={startsAt} endsAt={endsAt} />}
      </QueryView>
    </section>
  );
}

function BookingDetails({ rooms, when, event, startsAt, endsAt }) {
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(detailsSchema),
    defaultValues: { roomId: '', title: '', purpose: '', requirements: '', notes: '' },
  });
  const request = useMutation({
    mutationFn: (form) =>
      api('/bookings', {
        method: 'POST',
        body: {
          eventId: event.id,
          roomId: form.roomId,
          ...(form.title ? { title: form.title } : {}),
          purpose: form.purpose,
          startsAt,
          endsAt,
          expectedHeadcount: when.people,
          requirements: toRequirements(form.requirements),
          ...(form.notes ? { notes: form.notes } : {}),
        },
      }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['bookings'] }),
  });

  if (request.isSuccess) {
    return (
      <div className="success" role="status">
        <p>
          Requested {request.data.room.name} for {formatTimeRange(request.data.startsAt, request.data.endsAt)}. An admin
          will review it.
        </p>
        <Link to="/bookings">See your bookings</Link>
      </div>
    );
  }

  return (
    <form className="form-stack" onSubmit={handleSubmit((form) => request.mutate(form))} noValidate>
      <fieldset className="room-choices" aria-describedby={errors.roomId ? 'room-error' : undefined}>
        <legend>Room</legend>
        {rooms.map((room) => (
          // Named by the room alone; seats and the rest are its description.
          <label key={room.id} className="room-choice">
            <input
              type="radio"
              value={room.id}
              aria-labelledby={`room-${room.id}-name`}
              aria-describedby={`room-${room.id}-meta`}
              {...register('roomId')}
            />
            <span>
              <span id={`room-${room.id}-name`}>
                <strong>{room.name}</strong>
                {room.building && <span className="muted">, {room.building}</span>}
              </span>
              <span id={`room-${room.id}-meta`} className="muted small room-meta">
                Seats {room.capacity}
                {room.amenities.length > 0 && ` · ${room.amenities.join(', ')}`}
                {room.pendingRequests > 0 &&
                  ` · ${room.pendingRequests} other ${room.pendingRequests === 1 ? 'request' : 'requests'} waiting`}
              </span>
            </span>
          </label>
        ))}
        {errors.roomId && (
          <p id="room-error" className="field-error">
            {errors.roomId.message}
          </p>
        )}
      </fieldset>
      <TextField
        label="Booking name"
        hint={`Leave empty to use the event's name, ${event.title}.`}
        error={errors.title}
        {...register('title')}
      />
      <TextField label="What is it for?" as="textarea" rows={3} error={errors.purpose} {...register('purpose')} />
      <TextField
        label="What you need"
        as="textarea"
        rows={3}
        hint="One per line, like “projector” or “2 wireless mics”."
        error={errors.requirements}
        {...register('requirements')}
      />
      <TextField label="Notes for the admin" as="textarea" rows={2} error={errors.notes} {...register('notes')} />
      {request.isError && <ErrorState error={request.error} />}
      <div className="actions">
        <button className="primary" type="submit" disabled={request.isPending}>
          {request.isPending ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </form>
  );
}
