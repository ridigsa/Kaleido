// Who an announcement is for, in the words the pages use.
export const AUDIENCES = [
  ['everyone', 'Everyone'],
  ['students', 'Students'],
  ['guests', 'Guests'],
  ['organisers', 'Clubs and departments'],
  ['vendors', 'Vendors'],
];
export const audienceLabel = Object.fromEntries(AUDIENCES);

export const STATUS_LABELS = { scheduled: 'Scheduled', showing: 'Showing', ended: 'Ended' };

export const TITLE_MAX = 60;
export const BODY_MAX = 280;
