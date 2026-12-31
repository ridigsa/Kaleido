// The organiser's "Download list": an event's registrations as CSV, with the
// same columns and words as the page. Times are on the campus clock.

const FEST_PARTS = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Asia/Kolkata',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

/** 2027-01-15 18:30 on the campus clock. */
export function festStamp(date) {
  const part = Object.fromEntries(FEST_PARTS.formatToParts(date).map(({ type, value }) => [type, value]));
  return `${part.year}-${part.month}-${part.day} ${part.hour}:${part.minute}`;
}

export const PASS_LABELS = Object.freeze({
  ready: 'Ready',
  used: 'Used',
  unused: 'Not used',
  none: 'No pass needed',
  withdrawn: 'Withdrawn',
});

const HEADER = ['First name', 'Student ID', 'Slot', 'Registered at', 'Pass', 'Checked in at'];

/**
 * One CSV field. Quoted when it holds a comma, quote or line break; a value
 * a spreadsheet would run as a formula (= + - @ or a tab first) gets a
 * leading apostrophe, since names are typed by the people registering.
 */
export function csvField(value) {
  let text = value == null ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function attendeesCsv(rows) {
  const lines = rows.map((row) =>
    [
      row.first_name,
      row.student_id ?? 'Guest',
      `${festStamp(row.starts_at)}–${festStamp(row.ends_at).slice(11)}`,
      festStamp(row.registered_at),
      PASS_LABELS[row.pass_state],
      row.checked_in_at ? festStamp(row.checked_in_at) : '',
    ]
      .map(csvField)
      .join(','),
  );
  // The byte-order mark makes Excel read the names as UTF-8.
  return `\uFEFF${[HEADER.join(','), ...lines].join('\r\n')}\r\n`;
}

/** A file name from the event's title: "Street Play Night" → street-play-night-registrations.csv */
export function attendeesFileName(title) {
  const slug = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
  return `${slug || 'event'}-registrations.csv`;
}
