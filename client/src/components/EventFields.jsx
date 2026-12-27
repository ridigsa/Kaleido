import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { z } from 'zod';
import { api } from '../api.js';
import { festDateTime, festDayKey, formatTime, formatTimeRange } from '../format.js';
import { TextField } from './Field.jsx';

// The same limits the server applies (server/src/modules/events/schemas.js).
export const MAX_SLOTS = 20;
const MAX_FEE_PAISE = 10_000_000;

/** "150" or "99.50" rupees as paise, without floating-point rounding. */
export function rupeesToPaise(text) {
  const [rupees, paise = ''] = text.trim().split('.');
  return Number(rupees) * 100 + Number(paise.padEnd(2, '0'));
}

export const paiseToRupees = (paise) => (paise % 100 === 0 ? String(paise / 100) : (paise / 100).toFixed(2));

export const settingsSchema = z.object({
  title: z.string().trim().min(1, 'Give the event a name').max(120, 'Keep the name under 120 characters'),
  details: z.string().trim().max(5000, 'Keep the details under 5,000 characters'),
  fee: z
    .string()
    .trim()
    .regex(/^\d{1,6}(\.\d{1,2})?$/, 'Enter rupees, like 150 or 99.50')
    .refine((fee) => rupeesToPaise(fee) <= MAX_FEE_PAISE, 'At most ₹1,00,000'),
  studentPasses: z.boolean(),
});

const time = (error) => z.iso.time({ precision: -1, error });

export const slotSchema = z
  .object({
    bookingId: z.string().min(1, 'Pick one of your approved room bookings'),
    day: z.iso.date('Pick the day'),
    start: time('Pick a start time'),
    end: time('Pick an end time'),
  })
  .refine((slot) => slot.end > slot.start, { path: ['end'], message: 'End after the start, on the same day' });

export const emptySlot = { bookingId: '', day: '', start: '', end: '' };

export const toSlotBody = ({ bookingId, day, start, end }) => ({
  bookingId,
  startsAt: festDateTime(day, start),
  endsAt: festDateTime(day, end),
});

/** A slot from the API as form values. */
export const slotToForm = (slot) => ({
  bookingId: slot.bookingId,
  day: festDayKey(slot.startsAt),
  start: formatTime(slot.startsAt),
  end: formatTime(slot.endsAt),
});

/**
 * Title, details, fee and student passes. With `locked` (someone has
 * registered) the fee and passes are shown, not editable.
 */
export function SettingsFields({ register, errors, watch, locked = false, current }) {
  const paid = !locked && /^\d/.test(watch('fee') ?? '') && rupeesToPaise(watch('fee')) > 0;
  return (
    <>
      <TextField label="Event name" error={errors.title} {...register('title')} />
      <TextField label="Details" as="textarea" rows={5} error={errors.details} {...register('details')} />
      {locked ? (
        <p className="muted small">
          Entry fee {current.feePaise === 0 ? 'free' : `₹${paiseToRupees(current.feePaise)}`} · student passes{' '}
          {current.studentPasses ? 'on' : 'off'}. These are fixed now that people have registered, so nobody&apos;s
          pass changes under them.
        </p>
      ) : (
        <>
          <TextField
            label="Entry fee in rupees"
            inputMode="decimal"
            hint="0 for free. Shown to attendees; Kaleido doesn't collect it."
            error={errors.fee}
            {...register('fee')}
          />
          <div className="check-field">
            <input id="student-passes" type="checkbox" aria-describedby="student-passes-hint" {...register('studentPasses')} />
            <label htmlFor="student-passes">Give registered students a pass with a QR code</label>
            <p id="student-passes-hint" className="hint">
              {paid
                ? 'This is a paid event, so every registration gets a pass anyway.'
                : 'Visitors always get one. Without passes, students just register and their registration counts as footfall.'}
            </p>
          </div>
        </>
      )}
    </>
  );
}

/** The host's approved room bookings that haven't ended: the places a slot can go. */
export function useUsableBookings(hostId) {
  const bookings = useQuery({
    queryKey: ['bookings', 'approved'],
    queryFn: () => api('/bookings?status=approved').then((data) => data.bookings),
  });
  const usable = useMemo(
    () =>
      (bookings.data ?? []).filter(
        (booking) => booking.requestedBy.id === hostId && new Date(booking.endsAt) > new Date(),
      ),
    [bookings.data, hostId],
  );
  return { ...bookings, usable };
}

export function NoBookingsYet() {
  return (
    <p className="warning small">
      Slots go inside an approved room booking, and there is none yet.{' '}
      <Link to="/bookings/new">Request a room</Link>, and once an admin approves it, come back to add the slot.
    </p>
  );
}

/**
 * Where and when one slot runs. Picking a booking fills in its whole time
 * while the time is still empty, to be narrowed after; a slot that already
 * has a time keeps it, so moving it to another room doesn't move it in time.
 * `name` prefixes the fields, e.g. "slots.0.".
 */
export function SlotFields({ register, errors = {}, setValue, getValues, bookings, name = '' }) {
  function fillFromBooking(bookingId) {
    const booking = bookings.find((b) => b.id === bookingId);
    const [day, start, end] = getValues([`${name}day`, `${name}start`, `${name}end`]);
    if (!booking || day || start || end) return;
    setValue(`${name}day`, festDayKey(booking.startsAt));
    setValue(`${name}start`, formatTime(booking.startsAt));
    setValue(`${name}end`, formatTime(booking.endsAt));
  }

  return (
    <div className="slot-fields">
      <TextField
        label="Room booking"
        as="select"
        error={errors.bookingId}
        {...register(`${name}bookingId`, { onChange: (e) => fillFromBooking(e.target.value) })}
      >
        <option value="">Pick a booking</option>
        {bookings.map((booking) => (
          <option key={booking.id} value={booking.id}>
            {booking.room.name} · {formatTimeRange(booking.startsAt, booking.endsAt)} · {booking.room.capacity} seats
          </option>
        ))}
      </TextField>
      <TextField label="Day" type="date" error={errors.day} {...register(`${name}day`)} />
      <TextField label="From" type="time" error={errors.start} {...register(`${name}start`)} />
      <TextField label="To" type="time" error={errors.end} {...register(`${name}end`)} />
    </div>
  );
}
