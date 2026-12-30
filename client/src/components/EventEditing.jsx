// The parts of an event its organisers change in place: the poster and the
// slots. The event's own page and My events both use them.
import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { Link } from 'react-router';
import { api } from '../api.js';
import { formatTimeRange } from '../format.js';
import { biggerRoomLink } from '../room-links.js';
import {
  NoBookingsYet,
  SlotFields,
  emptySlot,
  slotSchema,
  slotToForm,
  toSlotBody,
  useUsableBookings,
} from './EventFields.jsx';
import { POSTER_HINT, POSTER_TYPES, posterProblem } from './Poster.jsx';
import { ErrorState } from './States.jsx';

/** Every change returns the whole event page; show it straight away. */
export function useEventChange(eventId, request) {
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

/** Choose an image and it goes up straight away, after a quick check here. */
export function PosterUpload({ event }) {
  const id = useId();
  const [problem, setProblem] = useState(null);
  const upload = useEventChange(event.id, (file) => api(`/events/${event.id}/poster`, { method: 'PUT', file }));

  function choose(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const issue = posterProblem(file);
    setProblem(issue);
    if (!issue) upload.mutate(file);
  }

  return (
    <div className="field poster-upload">
      <label htmlFor={id}>{event.posterUrl ? 'Replace the poster' : 'Upload a poster'}</label>
      <p id={`${id}-hint`} className="hint">
        {POSTER_HINT}
      </p>
      <input
        id={id}
        type="file"
        accept={POSTER_TYPES.join(',')}
        aria-describedby={`${id}-hint`}
        disabled={upload.isPending}
        onChange={choose}
      />
      {upload.isPending && (
        <p className="muted small" role="status">
          Uploading…
        </p>
      )}
      {problem && (
        <p className="field-error" role="alert">
          {problem}
        </p>
      )}
      {upload.isError && <ErrorState error={upload.error} />}
    </div>
  );
}

/**
 * The event's slots as a table, with one editor open below it at a time:
 * adding a slot, editing one, or confirming a removal. `warnings` shows the
 * server's nearly-full notes above the table, with a way to a bigger room.
 */
export function SlotsTable({ event, warnings = true }) {
  const bookings = useUsableBookings(event);
  const [open, setOpen] = useState(null);
  const close = () => setOpen(null);
  const add = useEventChange(event.id, (slot) => api(`/events/${event.id}/slots`, { method: 'POST', body: slot }));
  const openSlot = open?.slotId ? event.slots.find((slot) => slot.id === open.slotId) : null;
  const keepHintId = useId();
  const someKept = event.slots.some((slot) => slot.registered > 0 && !slot.hasEnded);

  return (
    <div className="slots-block">
      {warnings && <NearlyFull event={event} />}
      {event.slots.length === 0 ? (
        <p className="muted">No slots yet, so the event is not listed for attendees.</p>
      ) : (
        <div className="table-scroll">
          <table className="slots-table">
            <thead>
              <tr>
                <th scope="col">Time</th>
                <th scope="col">Room</th>
                <th scope="col" className="num">
                  Capacity
                </th>
                <th scope="col" className="num">
                  Registered
                </th>
                <th scope="col">
                  <span className="visually-hidden">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {event.slots.map((slot) => (
                <tr key={slot.id} className={open?.slotId === slot.id ? 'is-open' : undefined}>
                  <th scope="row">
                    Slot {slot.number}
                    <span className="muted small cell-sub">
                      {formatTimeRange(slot.startsAt, slot.endsAt)}
                      {slot.hasEnded && ' · ended'}
                    </span>
                  </th>
                  <td>{slot.venue.name}</td>
                  <td className="num">{slot.capacity}</td>
                  <td className="num">{slot.registered}</td>
                  <td className="row-actions">
                    {!slot.hasEnded && (
                      <>
                        <button
                          type="button"
                          aria-label={`Edit slot ${slot.number}`}
                          onClick={() => setOpen({ slotId: slot.id, mode: 'edit' })}
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          className="danger"
                          aria-label={`Remove slot ${slot.number}`}
                          disabled={slot.registered > 0}
                          aria-describedby={slot.registered > 0 ? keepHintId : undefined}
                          onClick={() => setOpen({ slotId: slot.id, mode: 'remove' })}
                        >
                          Remove
                        </button>
                      </>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {someKept && (
        <p id={keepHintId} className="hint">
          A slot people have registered for can move to another booking, but not be removed.
        </p>
      )}
      {openSlot && open.mode === 'edit' && (
        <SlotChange key={openSlot.id} event={event} slot={openSlot} bookings={bookings.usable} onDone={close} />
      )}
      {openSlot && open.mode === 'remove' && (
        <SlotRemove key={openSlot.id} event={event} slot={openSlot} onDone={close} />
      )}
      {open?.mode === 'add' ? (
        <SlotEditor
          title="New slot"
          defaults={emptySlot}
          bookings={bookings.usable}
          mutation={add}
          submitLabel="Add slot"
          onSubmit={(form) => add.mutate(toSlotBody(form), { onSuccess: close })}
          onCancel={close}
        />
      ) : bookings.isSuccess && bookings.usable.length === 0 ? (
        <NoBookingsYet eventId={event.id} />
      ) : (
        <p>
          <button type="button" onClick={() => setOpen({ mode: 'add' })} disabled={!bookings.isSuccess}>
            Add a slot
          </button>
        </p>
      )}
    </div>
  );
}

/** The server's note for each slot at 95% or more, with a way to a bigger room. */
export function NearlyFull({ event }) {
  const slots = event.slots.filter((slot) => slot.nearlyFull);
  if (slots.length === 0) return null;
  return slots.map((slot) => (
    <div key={slot.id} className="warning small" role="note">
      <p>{slot.warning}</p>
      {!slot.hasEnded && <Link to={biggerRoomLink(event, slot)}>Book a bigger room</Link>}
    </div>
  ));
}

function SlotChange({ event, slot, bookings, onDone }) {
  const change = useEventChange(event.id, (changes) =>
    api(`/events/${event.id}/slots/${slot.id}`, { method: 'PATCH', body: changes }),
  );

  // Send only what moved: the booking, the times, or both.
  function submit(form) {
    const next = toSlotBody(form);
    const changes = {};
    if (form.bookingId !== slot.bookingId) changes.bookingId = form.bookingId;
    if (
      next.startsAt !== new Date(slot.startsAt).toISOString() ||
      next.endsAt !== new Date(slot.endsAt).toISOString()
    ) {
      changes.startsAt = next.startsAt;
      changes.endsAt = next.endsAt;
    }
    if (Object.keys(changes).length === 0) return onDone();
    change.mutate(changes, { onSuccess: onDone });
  }

  return (
    <SlotEditor
      title={`Edit slot ${slot.number}`}
      defaults={slotToForm(slot)}
      bookings={bookings}
      mutation={change}
      submitLabel="Save slot"
      hint={
        slot.registered > 0
          ? 'People have registered, so its time stays; pick another booking to move it to a different room.'
          : 'Move it to another of your bookings, change its time, or both.'
      }
      onSubmit={submit}
      onCancel={onDone}
    />
  );
}

function SlotRemove({ event, slot, onDone }) {
  const remove = useEventChange(event.id, () => api(`/events/${event.id}/slots/${slot.id}`, { method: 'DELETE' }));
  return (
    <div className="slot-editor confirm">
      <p>Remove slot {slot.number}? Its booking stays yours, to use or cancel.</p>
      <div className="actions">
        <button
          type="button"
          className="danger"
          disabled={remove.isPending}
          onClick={() => remove.mutate(undefined, { onSuccess: onDone })}
        >
          Yes, remove it
        </button>
        <button type="button" onClick={onDone}>
          Keep it
        </button>
      </div>
      {remove.isError && <ErrorState error={remove.error} />}
    </div>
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
