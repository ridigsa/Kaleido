// Shapes an organiser's statistics for the page: per-event figures sorted by
// seats filled, registrations per day as one row of counts per event and one
// for all of them together, who came, footfall by hour of the day, and the
// three headline numbers.

/** How many days of registrations the by-day chart shows at most (the latest). */
export const STATS_DAYS = 30;

const DAY_MS = 86_400_000;
const FEST_DAY = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

/** The campus-clock day of a time, as YYYY-MM-DD. */
export const festDay = (date) => FEST_DAY.format(date);

const percent = (part, whole) => (whole > 0 ? Math.round((part * 100) / whole) : null);

/** Every day from the first to the last given (YYYY-MM-DD), keeping the latest `max`. */
export function daySpan(days, max = STATS_DAYS) {
  if (days.length === 0) return [];
  const sorted = [...days].sort();
  const first = Date.parse(`${sorted[0]}T00:00:00Z`);
  const last = Date.parse(`${sorted.at(-1)}T00:00:00Z`);
  const span = [];
  for (let t = Math.max(first, last - (max - 1) * DAY_MS); t <= last; t += DAY_MS) {
    span.push(new Date(t).toISOString().slice(0, 10));
  }
  return span;
}

// The fest's day runs from 06:00 to past midnight, so the small hours come last.
const festHourOrder = (hour) => (hour + 18) % 24;

export function summariseStats({ events, byDay, who, hours }) {
  const byEvent = events
    .map((row) => ({
      id: row.id,
      title: row.title,
      host: { id: row.host_id, name: row.host_name },
      slots: row.slots,
      seats: row.seats,
      registered: row.registered,
      filledPercent: percent(row.registered, row.seats) ?? 0,
      checkedIn: row.checked_in,
      firstSlotDay: festDay(row.first_starts_at),
      // Pass holders who came, of those in slots that have started; null with none yet.
      showUp:
        row.passes_due > 0 ? { came: row.came, due: row.passes_due, percent: percent(row.came, row.passes_due) } : null,
    }))
    .sort((a, b) => b.filledPercent - a.filledPercent || a.title.localeCompare(b.title) || a.id.localeCompare(b.id));

  const days = daySpan([...new Set(byDay.map((row) => row.day))]);
  const dayIndex = new Map(days.map((day, i) => [day, i]));
  const counts = new Map();
  for (const row of byDay) {
    if (!dayIndex.has(row.day)) continue;
    if (!counts.has(row.event_id)) counts.set(row.event_id, new Array(days.length).fill(0));
    counts.get(row.event_id)[dayIndex.get(row.day)] = row.n;
  }

  const byHour = hours
    .map((row) => ({ hour: row.hour, checkedIn: row.checked_in, registeredWithoutPass: row.without_pass }))
    .sort((a, b) => festHourOrder(a.hour) - festHourOrder(b.hour));
  const busiest = byHour.reduce(
    (best, row) =>
      row.checkedIn + row.registeredWithoutPass > (best?.total ?? 0)
        ? { ...row, total: row.checkedIn + row.registeredWithoutPass }
        : best,
    null,
  );

  const sum = (key) => byEvent.reduce((total, event) => total + event[key], 0);
  const due = byEvent.reduce((total, event) => total + (event.showUp?.due ?? 0), 0);
  const came = byEvent.reduce((total, event) => total + (event.showUp?.came ?? 0), 0);

  return {
    totals: {
      registrations: sum('registered'),
      checkedIn: sum('checkedIn'),
      showUpPercent: percent(came, due),
      busiestHour: busiest ? busiest.hour : null,
    },
    byDay: {
      days,
      events: [...counts].map(([id, perDay]) => ({ id, counts: perDay })),
      // Every event together: the whole fest's line, for an admin.
      total: days.map((_, i) => [...counts.values()].reduce((sum, perDay) => sum + perDay[i], 0)),
    },
    who: { students: who.students, guests: who.guests, withPass: who.with_pass, withoutPass: who.without_pass },
    byEvent,
    byHour,
  };
}
