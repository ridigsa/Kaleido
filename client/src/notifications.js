// Notifications in words: one line for each kind, made from the values the
// server kept when it happened, and the kinds each kind of account gets.
import { FEST_TIME_ZONE, festDayKey, formatDay, formatTime, formatTimeRange } from './format.js';

const weekday = new Intl.DateTimeFormat('en-IN', { timeZone: FEST_TIME_ZONE, weekday: 'short' });

const withNote = (text, note) => (note ? `${text} Note: ${note}` : text);

const KINDS = {
  slot_moved: {
    icon: 'pin',
    text: (d) =>
      `${d.eventTitle} now starts at ${formatTime(d.startsAt)} on ${formatDay(d.startsAt)} in the ${d.room}.`,
  },
  event_approved: { icon: 'check', text: (d) => `Approved: ${d.eventTitle}.` },
  event_rejected: { icon: 'alert', text: (d) => withNote(`Not approved: ${d.eventTitle}.`, d.note) },
  booking_approved: {
    icon: 'door',
    text: (d) => `${d.room} booked for ${formatTimeRange(d.startsAt, d.endsAt)}.`,
  },
  booking_rejected: {
    icon: 'alert',
    text: (d) => withNote(`Not booked: ${d.room} for ${formatTimeRange(d.startsAt, d.endsAt)}.`, d.note),
  },
  slot_nearly_full: {
    icon: 'users',
    text: (d) =>
      `${d.eventTitle}, ${weekday.format(new Date(d.startsAt))} ${formatTime(d.startsAt)}, is ` +
      `${Math.floor((d.registered * 100) / d.capacity)}% full (${d.registered} of ${d.capacity}).`,
  },
};

/** What a notification says, as one sentence. */
export function notificationText({ kind, details }) {
  return KINDS[kind]?.text(details) ?? 'Something of yours changed.';
}

export function notificationIcon({ kind }) {
  return KINDS[kind]?.icon ?? 'sparkle';
}

/** "Today, 18:30", or "Fri, 15 Jan, 18:30" for any other day. */
export function notificationWhen(createdAt, now = new Date()) {
  const day = festDayKey(createdAt) === festDayKey(now) ? 'Today' : formatDay(createdAt);
  return `${day}, ${formatTime(createdAt)}`;
}

// What each kind of account is told about, in its own words.
const ATTENDING = ['A slot you registered for moves to another room or time.'];
const HOSTING = [
  'An event you asked to host is approved or not.',
  'A room you asked for is booked or not.',
  'A slot of one of your events reaches 95% full.',
];

export function kindsFor(role) {
  if (role === 'student' || role === 'visitor') return ATTENDING;
  if (role === 'club') return HOSTING;
  return [];
}
