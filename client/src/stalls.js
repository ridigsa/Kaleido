// Small helpers shared by the vendor's Stall profile and the attendees' Stalls page.

export const STALL_KINDS = [
  ['food', 'Food'],
  ['drinks', 'Drinks'],
  ['merch', 'Merch'],
  ['games', 'Games'],
  ['other', 'Other'],
];

export const kindLabel = (kind) => STALL_KINDS.find(([value]) => value === kind)?.[1] ?? 'Other';

/** "Food court, stall 14", or null when neither is set. */
export function stallPlace({ area, stallNumber }) {
  if (area && stallNumber) return `${area}, stall ${stallNumber}`;
  if (stallNumber) return `Stall ${stallNumber}`;
  return area ?? null;
}

/** "10:00–22:00", "Closed" or "Not set". */
export function hoursText(hours) {
  if (!hours) return 'Not set';
  if (hours.closed) return 'Closed';
  return `${hours.opensAt}–${hours.closesAt}`;
}
