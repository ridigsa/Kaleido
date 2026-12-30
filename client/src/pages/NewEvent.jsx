import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useFieldArray, useForm } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { z } from 'zod';
import { Link, useNavigate } from 'react-router';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import {
  MAX_SLOTS,
  NoBookingsYet,
  SettingsFields,
  SlotFields,
  emptySlot,
  rupeesToPaise,
  settingsSchema,
  slotSchema,
  toSlotBody,
  useUsableBookings,
} from '../components/EventFields.jsx';
import { useDocumentTitle } from '../components/Layout.jsx';
import { ErrorState, Loading } from '../components/States.jsx';

const newEventSchema = settingsSchema.extend({
  slots: z.array(slotSchema).min(1, 'Add at least one slot').max(MAX_SLOTS),
});

export default function NewEvent() {
  useDocumentTitle('New event');
  const { user } = useAuth();
  const bookings = useUsableBookings(user.id);

  return (
    <>
      <Link to="/manage" className="back-link">
        ← My events
      </Link>
      <h1>New event</h1>
      {bookings.isPending ? (
        <Loading label="Loading your room bookings" />
      ) : bookings.isError ? (
        <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : bookings.usable.length === 0 ? (
        <NoBookingsYet />
      ) : (
        <NewEventForm bookings={bookings.usable} />
      )}
    </>
  );
}

function NewEventForm({ bookings }) {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const {
    register,
    control,
    handleSubmit,
    setValue,
    getValues,
    watch,
    formState: { errors },
  } = useForm({
    resolver: zodResolver(newEventSchema),
    defaultValues: { title: '', details: '', fee: '0', studentPasses: false, slots: [emptySlot] },
  });
  const slots = useFieldArray({ control, name: 'slots' });
  const create = useMutation({
    mutationFn: (form) =>
      api('/events', {
        method: 'POST',
        body: {
          title: form.title,
          details: form.details,
          feePaise: rupeesToPaise(form.fee),
          studentPasses: form.studentPasses,
          slots: form.slots.map(toSlotBody),
        },
      }),
    onSuccess: (event) => {
      queryClient.setQueryData(['events', 'detail', event.id], event);
      queryClient.invalidateQueries({ queryKey: ['events', 'list'] });
      navigate(`/manage/${event.id}`);
    },
  });

  return (
    <form className="card form-stack" onSubmit={handleSubmit((form) => create.mutate(form))} noValidate>
      <SettingsFields register={register} errors={errors} watch={watch} />
      <fieldset className="slot-set">
        <legend>Slots</legend>
        <p className="hint">Each slot runs inside one of your approved room bookings and takes its seats.</p>
        {slots.fields.map((field, index) => (
          <div key={field.id} className="slot-entry">
            <p className="slot-entry-head">
              <strong>Slot {index + 1}</strong>
              {slots.fields.length > 1 && (
                <button type="button" className="link-button" onClick={() => slots.remove(index)}>
                  Remove slot {index + 1}
                </button>
              )}
            </p>
            <SlotFields
              register={register}
              errors={errors.slots?.[index]}
              setValue={setValue}
              getValues={getValues}
              bookings={bookings}
              name={`slots.${index}.`}
            />
          </div>
        ))}
        {slots.fields.length < MAX_SLOTS && (
          <button type="button" onClick={() => slots.append(emptySlot)}>
            Add another slot
          </button>
        )}
      </fieldset>
      {create.isError && <ErrorState error={create.error} />}
      <div className="actions">
        <button className="primary" type="submit" disabled={create.isPending}>
          {create.isPending ? 'Creating…' : 'Create event'}
        </button>
      </div>
    </form>
  );
}
