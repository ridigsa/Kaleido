import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link, useParams } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { PosterUpload, SlotsTable, useEventChange } from '../components/EventEditing.jsx';
import {
  REVIEW_LABELS,
  SettingsFields,
  bookRoomLink,
  eventTypeLabel,
  paiseToRupees,
  rupeesToPaise,
  settingsSchema,
} from '../components/EventFields.jsx';
import { TextField } from '../components/Field.jsx';
import Footfall from '../components/Footfall.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import Poster from '../components/Poster.jsx';
import { Empty, ErrorState, QueryView } from '../components/States.jsx';
import { formatDay, formatRupees, formatTime } from '../format.js';

const lockedSettingsSchema = settingsSchema.pick({ title: true, eventType: true, details: true });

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
          That decision is final. <Link to="/requests">Send a new request</Link> with the changes the admin asked for.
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
  return (
    <section className="card poster-section" aria-labelledby="poster-heading">
      <h2 id="poster-heading">Poster</h2>
      {event.posterUrl ? (
        <Poster url={event.posterUrl} title={event.title} size="large" />
      ) : (
        <p className="muted small">No poster yet. Events without one show their first letter.</p>
      )}
      <PosterUpload event={event} />
    </section>
  );
}

function SlotsSection({ event }) {
  return (
    <section className="card" aria-labelledby="manage-slots-heading">
      <h2 id="manage-slots-heading">Slots</h2>
      <SlotsTable event={event} />
    </section>
  );
}
