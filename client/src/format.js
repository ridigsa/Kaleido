// Display formats. Every date and time is shown in fest time (IST), whatever
// the time zone of the phone or laptop showing it, so a visitor's screen and
// the gate agree.

export const FEST_TIME_ZONE = 'Asia/Kolkata';
// IST has no daylight saving, so a fest-day date maps to a fixed offset.
const FEST_UTC_OFFSET = '+05:30';

const rupeeFormats = {
  whole: new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }),
  paise: new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 2 }),
};

/** ₹150, ₹99.50, or `zero` (default "Free") for 0 paise. */
export function formatRupees(paise, { zero = 'Free' } = {}) {
  if (paise === 0) return zero;
  return (paise % 100 === 0 ? rupeeFormats.whole : rupeeFormats.paise).format(paise / 100);
}

const dayFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: FEST_TIME_ZONE,
  weekday: 'short',
  day: 'numeric',
  month: 'short',
});
const longDayFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: FEST_TIME_ZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});
const timeFormat = new Intl.DateTimeFormat('en-IN', {
  timeZone: FEST_TIME_ZONE,
  hour: '2-digit',
  minute: '2-digit',
  // Not hour12: false, which some browsers render as "24:00" at midnight.
  hourCycle: 'h23',
});
// en-CA writes dates as YYYY-MM-DD, which sorts and compares as text.
const dayKeyFormat = new Intl.DateTimeFormat('en-CA', {
  timeZone: FEST_TIME_ZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const toDate = (value) => (value instanceof Date ? value : new Date(value));

/** "Fri, 15 Jan" */
export const formatDay = (value) => dayFormat.format(toDate(value));
/** "Friday, 15 January" */
export const formatLongDay = (value) => longDayFormat.format(toDate(value));
/** "18:30" */
export const formatTime = (value) => timeFormat.format(toDate(value));
/** The fest day as YYYY-MM-DD, for grouping and for date inputs. */
export const festDayKey = (value) => dayKeyFormat.format(toDate(value));

/** "Fri, 15 Jan, 18:30–20:00", or with both days when it runs past midnight. */
export function formatTimeRange(startsAt, endsAt) {
  const start = `${formatDay(startsAt)}, ${formatTime(startsAt)}`;
  if (festDayKey(startsAt) === festDayKey(endsAt)) return `${start}–${formatTime(endsAt)}`;
  return `${start} – ${formatDay(endsAt)}, ${formatTime(endsAt)}`;
}

/** The instant a fest day (YYYY-MM-DD) starts, as an ISO string for the API. */
export function festDayStart(day) {
  return new Date(`${day}T00:00:00${FEST_UTC_OFFSET}`).toISOString();
}

/** The instant of a fest-day date and a time from form inputs (YYYY-MM-DD and HH:MM). */
export function festDateTime(day, time) {
  return new Date(`${day}T${time}:00${FEST_UTC_OFFSET}`).toISOString();
}

/** The instant after a fest day ends: the start of the next day. */
export function festDayEnd(day) {
  const start = new Date(festDayStart(day));
  return new Date(start.getTime() + 24 * 60 * 60 * 1000).toISOString();
}

/** "Department of Computer Science", or the person's name for hosts without an organisation. */
export const hostName = (host) => host.orgName ?? host.name;
