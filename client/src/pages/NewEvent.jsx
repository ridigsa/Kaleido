import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router';
import { api } from '../api.js';
import { SettingsFields, rupeesToPaise, settingsSchema } from '../components/EventFields.jsx';
import { TextField } from '../components/Field.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { ErrorState } from '../components/States.jsx';
import { festDateTime } from '../format.js';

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

/**
 * A club or department asks to host an event. An admin approves it, or turns
 * it down with a note; once it is approved, the club books a room for it and
 * adds slots.
 */
export default function NewEvent() {
  useDocumentTitle('Request an event');
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    register,
    handleSubmit,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(requestSchema),
    defaultValues: {
      title: '',
      eventType: 'other',
      details: '',
      fee: '0',
      studentPasses: false,
      preferredDay: '',
      preferredTime: '',
    },
  });
  const create = useMutation({
    mutationFn: (form) =>
      api('/events', {
        method: 'POST',
        body: {
          title: form.title,
          eventType: form.eventType,
          preferredStartsAt: form.preferredDay ? festDateTime(form.preferredDay, form.preferredTime || '10:00') : null,
          details: form.details,
          feePaise: rupeesToPaise(form.fee),
          studentPasses: form.studentPasses,
        },
      }),
    onSuccess: (event) => {
      queryClient.setQueryData(['events', 'detail', event.id], event);
      queryClient.invalidateQueries({ queryKey: ['events', 'list'] });
      navigate(`/manage/${event.id}`);
    },
  });

  return (
    <>
      <Link to="/manage" className="back-link">
        ← My events
      </Link>
      <h1>Request an event</h1>
      <p className="muted">
        An admin approves every event, free or paid. Once yours is approved, you book a room for it and add its slots.
      </p>
      <form className="card form-stack" onSubmit={handleSubmit((form) => create.mutate(form))} noValidate>
        <SettingsFields register={register} errors={errors} watch={watch} />
        <fieldset className="slot-set">
          <legend>When you would like it</legend>
          <p className="hint">Optional. The room you book sets the real time.</p>
          <div className="preferred-fields">
            <TextField label="Preferred day" type="date" error={errors.preferredDay} {...register('preferredDay')} />
            <TextField label="Preferred time" type="time" error={errors.preferredTime} {...register('preferredTime')} />
          </div>
        </fieldset>
        {create.isError && <ErrorState error={create.error} />}
        <div className="actions">
          <button className="primary" type="submit" disabled={create.isPending}>
            {create.isPending ? 'Sending…' : 'Send request'}
          </button>
        </div>
      </form>
    </>
  );
}
