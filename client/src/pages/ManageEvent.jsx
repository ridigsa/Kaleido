import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  NoBookingsYet,
  REVIEW_LABELS,
  SettingsFields,
  bookRoomLink,
  SlotFields,
  emptySlot,
  paiseToRupees,
  rupeesToPaise,
  settingsSchema,
  slotSchema,
  slotToForm,
  eventTypeLabel,
  toSlotBody,
  useUsableBookings,
} from '../components/EventFields.jsx';
import { TextField } from '../components/Field.jsx';
import Footfall from '../components/Footfall.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime, formatTimeRange } from '../format.js';
import { biggerRoomLink } from './EventPage.jsx';

const POSTER_TYPES = ['image/jpeg', 'image/png', 'image/webp'];
const POSTER_MAX_BYTES = 1024 * 1024;

const lockedSettingsSchema = settingsSchema.pick({ title: true, eventType: true, details: true });

/** Every change returns the whole event page; show it straight away. */
function useEventChange(eventId, request) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: request,
    onSuccess: (event) => {
      queryClient.setQueryData(['events', 'detail', eventId], event);
      queryClient.invalidateQueries({ queryKey: ['events', 'list'] });
      queryClient.invalidateQueries({ queryKey: ['events', 'footfall', eventId] });
    },
  });
}

export default function ManageEvent() {
  const { id } = useParams();
  const event = useQuery({ queryKey: ['events', 'detail', id], queryFn: () => api(`/events/${id}`) });
  useDocumentTitle(event.data ? `Manage ${event.data.title}` : 'Manage event');

  if (event.error?.status === 404) {
    return (
      <Empty title="Event not found">
        <Link to="/manage">Back to your events</Link>
      </Empty>
    );
  }

  return (
    <>
      <Link to="/manage" className="back-link">
        ← My events
      </Link>
      <QueryView query={event} loadingLabel="Loading event">
        {(data) =>
          data.canManage ? (
            <ManageSections event={data} />
          ) : (
            <Empty title="Only the club or department hosting this event, or an admin, can manage it">
              <Link to={`/events/${data.id}`}>See the event page</Link>
            </Empty>
          )
        }
      </QueryView>
    </>
  );
}

// Rooms, slots and footfall come once an admin has approved the event.
function ManageSections({ event }) {
  const approved = event.review.status === 'approved';
  return (
    <>
      <div className="page-head">
        <h1>{event.title}</h1>
        {approved && <Link to={`/events/${event.id}`}>See it as attendees do</Link>}
      </div>
      <ReviewSection event={event} />
      <SettingsSection event={event} />
      <PosterSection event={event} />
      {approved && (
        <>
          <SlotsSection event={event} />
          <Footfall eventId={event.id} />
        </>
      )}
    </>
  );
}

/** Where the request stands; an admin decides here while it waits. */
function ReviewSection({ event }) {
  const { can } = useAuth();
  const { status, note } = event.review;
  const preferred = event.preferredStartsAt
    ? `preferred ${formatDay(event.preferredStartsAt)}, ${formatTime(event.preferredStartsAt)}`
    : null;

  return (
    <section className="card" aria-labelledby="review-heading">
      <div className="section-head">
        <h2 id="review-heading">Approval</h2>
        <span className={`tag status-${status}`}>{REVIEW_LABELS[status]}</span>
      </div>
      <p className="muted small">
        {[eventTypeLabel(event.eventType), event.feePaise === 0 ? 'free entry' : `${formatRupees(event.feePaise)} entry`, preferred]
          .filter(Boolean)
          .join(' · ')}
      </p>
      {note && (
        <p className="small">
          Admin note: <em>{note}</em>
        </p>
      )}
      {status === 'pending' &&
        (can('event:review') ? (
          <ReviewActions event={event} />
        ) : (
          <p className="small">An admin will look at this request. Once it is approved, you can book a room and add slots.</p>
        ))}
      {status === 'rejected' && (
        <p className="small">
          That decision is final. <Link to="/manage/new">Send a new request</Link> with the changes the admin asked for.
        </p>
      )}
      {status === 'approved' && can('booking:request') && (
        <p>
          <Link className="button" to={bookRoomLink(event.id)}>
            Book a room
          </Link>
        </p>
      )}
    </section>
  );
}

function ReviewActions({ event }) {
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState(null);
  const decide = useEventChange(event.id, (body) => api(`/events/${event.id}/review`, { method: 'POST', body }));

  function reject() {
    if (note.trim().length < 3) {
      setNoteError({ message: 'Give the club a reason' });
      return;
    }
    setNoteError(null);
    decide.mutate({ decision: 'reject', note: note.trim() });
  }

  return (
    <div className="form-stack">
      <TextField
        label="Note to the club"
        hint="Needed to turn it down."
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
          disabled={decide.isPending}
          onClick={() => decide.mutate({ decision: 'approve', ...(note.trim() ? { note: note.trim() } : {}) })}
        >
          Approve event
        </button>
        <button type="button" className="danger" disabled={decide.isPending} onClick={reject}>
          Turn it down
        </button>
      </div>
      {decide.isError && <ErrorState error={decide.error} />}
    </div>
  );
}

function SettingsSection({ event }) {
  const locked = Boolean(event.settingsLocked);
  const feeLocked = locked || event.review.status === 'approved';
  const [saved, setSaved] = useState(false);
  const {
    register,
    handleSubmit,
    watch,
    reset,
    setError,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(locked ? lockedSettingsSchema : settingsSchema),
    defaultValues: {
      title: event.title,
      eventType: event.eventType,
      details: event.details,
      fee: paiseToRupees(event.feePaise),
      studentPasses: event.studentPasses,
    },
  });
  const save = useEventChange(event.id, (changes) => api(`/events/${event.id}`, { method: 'PATCH', body: changes }));

  function submit(form) {
    setSaved(false);
    // Only what changed, so a locked fee is never even sent.
    const changes = {};
    if (form.title !== event.title) changes.title = form.title;
    if (form.eventType !== event.eventType) changes.eventType = form.eventType;
    if (form.details !== event.details) changes.details = form.details;
    if (!feeLocked && rupeesToPaise(form.fee) !== event.feePaise) changes.feePaise = rupeesToPaise(form.fee);
    if (!locked && form.studentPasses !== event.studentPasses) changes.studentPasses = form.studentPasses;
    if (Object.keys(changes).length === 0) {
      setError('title', { message: 'Nothing has changed yet' });
      return;
    }
    save.mutate(changes, {
      onSuccess: (updated) => {
        reset({ ...form, title: updated.title, details: updated.details });
        setSaved(true);
      },
    });
  }

  return (
    <section className="card" aria-labelledby="settings-heading">
      <h2 id="settings-heading">Details</h2>
      <form className="form-stack" onSubmit={handleSubmit(submit)} noValidate>
        <SettingsFields
          register={register}
          errors={errors}
          watch={watch}
          locked={locked}
          feeLocked={feeLocked}
          current={event}
        />
        {save.isError && <ErrorState error={save.error} />}
        {saved && (
          <p className="success" role="status">
            Saved.
          </p>
        )}
        <div className="actions">
          <button className="primary" type="submit" disabled={save.isPending}>
            {save.isPending ? 'Saving…' : 'Save details'}
          </button>
        </div>
      </form>
    </section>
  );
}

function PosterSection({ event }) {
  const [problem, setProblem] = useState(null);
  const upload = useEventChange(event.id, (file) => api(`/events/${event.id}/poster`, { method: 'PUT', file }));

  function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!POSTER_TYPES.includes(file.type)) return setProblem('Choose a JPEG, PNG or WebP image.');
    if (file.size > POSTER_MAX_BYTES) return setProblem('Choose an image of 1 MB or less.');
    setProblem(null);
    upload.mutate(file);
  }

  return (
    <section className="card poster-section" aria-labelledby="poster-heading">
      <h2 id="poster-heading">Poster</h2>
      {event.posterUrl ? (
        <Poster url={event.posterUrl} title={event.title} size="large" />
      ) : (
        <p className="muted small">No poster yet. Events without one show their first letter.</p>
      )}
      <div className="field">
        <label htmlFor="poster-file">{event.posterUrl ? 'Replace the poster' : 'Upload a poster'}</label>
        <p id="poster-hint" className="hint">
          JPEG, PNG or WebP, up to 1 MB. A tall image (3 by 4) fits best.
        </p>
        <input
          id="poster-file"
          type="file"
          accept={POSTER_TYPES.join(',')}
          aria-describedby="poster-hint"
          disabled={upload.isPending}
          onChange={choose}
        />
      </div>
      {upload.isPending && <p className="muted small" role="status">Uploading…</p>}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {upload.isError && <ErrorState error={upload.error} />}
    </section>
  );
}

function SlotsSection({ event }) {
  const bookings = useUsableBookings(event);
  const [adding, setAdding] = useState(false);
  const add = useEventChange(event.id, (slot) => api(`/events/${event.id}/slots`, { method: 'POST', body: slot }));

  return (
    <section className="card" aria-labelledby="manage-slots-heading">
      <h2 id="manage-slots-heading">Slots</h2>
      {event.slots.length === 0 ? (
        <p className="muted">No slots yet, so the event is not listed for attendees.</p>
      ) : (
        <ul className="slot-list">
          {event.slots.map((slot) => (
            <ManagedSlot key={slot.id} event={event} slot={slot} bookings={bookings.usable} />
          ))}
        </ul>
      )}
      {adding ? (
        <SlotEditor
          title="New slot"
          defaults={emptySlot}
          bookings={bookings.usable}
          mutation={add}
          submitLabel="Add slot"
          onSubmit={(form) => add.mutate(toSlotBody(form), { onSuccess: () => setAdding(false) })}
          onCancel={() => setAdding(false)}
        />
      ) : bookings.isSuccess && bookings.usable.length === 0 ? (
        <NoBookingsYet eventId={event.id} />
      ) : (
        <button type="button" onClick={() => setAdding(true)} disabled={!bookings.isSuccess}>
          Add a slot
        </button>
      )}
    </section>
  );
}

function ManagedSlot({ event, slot, bookings }) {
  const [mode, setMode] = useState('view');
  const change = useEventChange(event.id, (changes) =>
    api(`/events/${event.id}/slots/${slot.id}`, { method: 'PATCH', body: changes }),
  );
  const remove = useEventChange(event.id, () => api(`/events/${event.id}/slots/${slot.id}`, { method: 'DELETE' }));
  const current = slotToForm(slot);

  // Send only what moved: the booking, the times, or both.
  function submitChange(form) {
    const next = toSlotBody(form);
    const changes = {};
    if (form.bookingId !== slot.bookingId) changes.bookingId = form.bookingId;
    if (next.startsAt !== new Date(slot.startsAt).toISOString() || next.endsAt !== new Date(slot.endsAt).toISOString()) {
      changes.startsAt = next.startsAt;
      changes.endsAt = next.endsAt;
    }
    if (Object.keys(changes).length === 0) return setMode('view');
    change.mutate(changes, { onSuccess: () => setMode('view') });
  }

  return (
    <li className="slot managed-slot">
      <div className="slot-main">
        <p className="slot-title">
          <span className="muted">Slot {slot.number}</span> {formatTimeRange(slot.startsAt, slot.endsAt)}
        </p>
        <p className="muted small">{slot.venue.name}</p>
        <p className="small">
          {slot.registered} of {slot.capacity} seats taken
          {slot.hasEnded && ' · ended'}
        </p>
        {slot.nearlyFull && (
          <div className="warning small" role="note">
            <p>{slot.warning}</p>
            {!slot.hasEnded && <Link to={biggerRoomLink(event, slot)}>Book a bigger room</Link>}
          </div>
        )}
      </div>
      {mode === 'view' && !slot.hasEnded && (
        <div className="slot-action actions">
          <button type="button" onClick={() => setMode('edit')}>
            Change
          </button>
          <button
            type="button"
            className="danger"
            onClick={() => setMode('remove')}
            disabled={slot.registered > 0}
            aria-describedby={slot.registered > 0 ? `keep-${slot.id}` : undefined}
          >
            Remove
          </button>
        </div>
      )}
      {mode === 'view' && slot.registered > 0 && !slot.hasEnded && (
        <p id={`keep-${slot.id}`} className="hint slot-feedback">
          People have registered, so this slot can move to another booking but not be removed.
        </p>
      )}
      {mode === 'edit' && (
        <div className="slot-feedback">
          <SlotEditor
            title={`Change slot ${slot.number}`}
            defaults={current}
            bookings={bookings}
            mutation={change}
            submitLabel="Save slot"
            hint={
              slot.registered > 0
                ? 'People have registered, so its time stays; pick another booking to move it to a different room.'
                : 'Move it to another of your bookings, change its time, or both.'
            }
            onSubmit={submitChange}
            onCancel={() => setMode('view')}
          />
        </div>
      )}
      {mode === 'remove' && (
        <div className="slot-feedback confirm">
          <p>Remove slot {slot.number}? Its booking stays yours, to use or cancel.</p>
          <div className="actions">
            <button type="button" className="danger" disabled={remove.isPending} onClick={() => remove.mutate()}>
              Yes, remove it
            </button>
            <button type="button" onClick={() => setMode('view')}>
              Keep it
            </button>
          </div>
          {remove.isError && <ErrorState error={remove.error} />}
        </div>
      )}
    </li>
  );
}

function SlotEditor({ title, defaults, bookings, mutation, submitLabel, hint, onSubmit, onCancel }) {
  const {
    register,
    handleSubmit,
    setValue,
    getValues,
    formState: { errors },
  } = useForm({ resolver: zodResolver(slotSchema), defaultValues: defaults });

  return (
    <form className="slot-editor form-stack" aria-label={title} onSubmit={handleSubmit(onSubmit)} noValidate>
      <p className="slot-entry-head">
        <strong>{title}</strong>
      </p>
      {hint && <p className="hint">{hint}</p>}
      <SlotFields register={register} errors={errors} setValue={setValue} getValues={getValues} bookings={bookings} />
      {mutation.isError && <ErrorState error={mutation.error} />}
      <div className="actions">
        <button className="primary" type="submit" disabled={mutation.isPending}>
          {mutation.isPending ? 'Saving…' : submitLabel}
        </button>
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </div>
    </form>
  );
}
