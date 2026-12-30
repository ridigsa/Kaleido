import { useId, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { api } from '../api.js';
import { festDateTime } from '../format.js';
import { SettingsFields, rupeesToPaise, settingsSchema } from './EventFields.jsx';
import { TextField } from './Field.jsx';
import { POSTER_HINT, POSTER_TYPES, posterProblem } from './Poster.jsx';
import { ErrorState } from './States.jsx';

// The preferred day and time are optional, but a time needs its day.
const requestSchema = settingsSchema
  .extend({
    preferredDay: z.union([z.literal(''), z.iso.date('Pick the day')]),
    preferredTime: z.union([z.literal(''), z.iso.time({ precision: -1, error: 'Pick a time' })]),
  })
  .refine((form) => !form.preferredTime || form.preferredDay, {
    path: ['preferredDay'],
    message: 'Pick the day too, or clear the time',
  });

const emptyRequest = {
  title: '',
  eventType: 'other',
  details: '',
  fee: '0',
  studentPasses: false,
  preferredDay: '',
  preferredTime: '',
};

/**
 * A club or department asks to host an event, with an optional poster. An
 * admin approves it, or turns it down with a note; once it is approved, the
 * club books a room for it and adds slots. `onSent(event, posterError)` runs
 * once the request is in; a poster that fails to upload doesn't undo it.
 */
export default function EventRequestForm({ onSent }) {
  const queryClient = useQueryClient();
  const posterId = useId();
  const [poster, setPoster] = useState(null);
  const [posterIssue, setPosterIssue] = useState(null);
  // A new key clears the file input once a request is sent.
  const [posterKey, setPosterKey] = useState(0);
  const {
    register,
    handleSubmit,
    watch,
    reset,
    formState: { errors },
  } = useForm({ resolver: zodResolver(requestSchema), defaultValues: emptyRequest });

  const send = useMutation({
    mutationFn: async (form) => {
      const event = await api('/events', {
        method: 'POST',
        body: {
          title: form.title,
          eventType: form.eventType,
          preferredStartsAt: form.preferredDay ? festDateTime(form.preferredDay, form.preferredTime || '10:00') : null,
          details: form.details,
          feePaise: rupeesToPaise(form.fee),
          studentPasses: form.studentPasses,
        },
      });
      if (!poster) return { event, posterError: null };
      try {
        return { event: await api(`/events/${event.id}/poster`, { method: 'PUT', file: poster }), posterError: null };
      } catch (posterError) {
        return { event, posterError };
      }
    },
    onSuccess: ({ event, posterError }) => {
      queryClient.setQueryData(['events', 'detail', event.id], event);
      queryClient.invalidateQueries({ queryKey: ['events', 'list'] });
      reset(emptyRequest);
      setPoster(null);
      setPosterKey((key) => key + 1);
      onSent?.(event, posterError);
    },
  });

  function choosePoster(e) {
    const file = e.target.files?.[0] ?? null;
    const problem = file && posterProblem(file);
    setPosterIssue(problem);
    setPoster(problem ? null : file);
    if (problem) e.target.value = '';
  }

  return (
    <form
      className="form-stack"
      aria-label="New request"
      onSubmit={handleSubmit((form) => send.mutate(form))}
      noValidate
    >
      <SettingsFields register={register} errors={errors} watch={watch} />
      <fieldset className="slot-set">
        <legend>When you would like it</legend>
        <p className="hint">Optional. The room you book sets the real time.</p>
        <div className="preferred-fields">
          <TextField label="Preferred day" type="date" error={errors.preferredDay} {...register('preferredDay')} />
          <TextField label="Preferred time" type="time" error={errors.preferredTime} {...register('preferredTime')} />
        </div>
      </fieldset>
      <div className="field">
        <label htmlFor={posterId}>Poster (optional)</label>
        <p id={`${posterId}-hint`} className="hint">
          {POSTER_HINT} You can add or change it later on My events.
        </p>
        <input
          key={posterKey}
          id={posterId}
          type="file"
          accept={POSTER_TYPES.join(',')}
          aria-describedby={`${posterId}-hint`}
          onChange={choosePoster}
        />
        {posterIssue && (
          <p className="field-error" role="alert">
            {posterIssue}
          </p>
        )}
      </div>
      {send.isError && <ErrorState error={send.error} />}
      <div className="actions">
        <button className="primary" type="submit" disabled={send.isPending}>
          {send.isPending ? 'Sending…' : 'Send request'}
        </button>
      </div>
    </form>
  );
}
