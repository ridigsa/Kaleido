// Links to the room request form, filled in for an event. Kept apart from the
// event forms, so the attendees' event page can use them without loading those.
import { festDayKey, formatTime } from './format.js';

/** The room request form, set to this event. */
export const bookRoomLink = (eventId) => `/bookings/new?${new URLSearchParams({ event: eventId })}`;

// The request form for this event, filled in with this slot's time and more seats than its room.
export function biggerRoomLink(event, slot) {
  const params = new URLSearchParams({
    event: event.id,
    day: festDayKey(slot.startsAt),
    start: formatTime(slot.startsAt),
    end: formatTime(slot.endsAt),
    people: String(slot.capacity + 1),
  });
  return `/bookings/new?${params}`;
}
