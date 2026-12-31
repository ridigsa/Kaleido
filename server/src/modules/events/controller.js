// Parses and validates each request, calls the service, and shapes the JSON
// that goes back. Only the fields listed here leave the server; pass nonces,
// for one, never do.

import { parseOr400 } from '../../lib/errors.js';
import { attendeesCsv, attendeesFileName } from './attendees-csv.js';
import { summariseStats } from './stats.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

// ---------------------------------------------------------------------------
// Handlers
// ---------------------------------------------------------------------------

export async function listEvents(req, res) {
  const query = parseOr400(schemas.listEventsQuery, req.query);
  const { rows, total } = await service.listEvents({ user: req.user, ...query });
  res.json({
    events: rows.map((row) => toEventCard(row, req.user)),
    page: query.page,
    pageSize: query.pageSize,
    total,
  });
}

export async function listEventDays(req, res) {
  res.json({ days: await service.listEventDays() });
}

export async function getEvent(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  res.json(toEventPage(await service.getEvent({ user: req.user, eventId: id })));
}

export async function createEvent(req, res) {
  const input = parseOr400(schemas.createEventBody, req.body);
  res.status(201).json(toEventPage(await service.createEvent({ user: req.user, input, req })));
}

export async function reviewEvent(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const { decision, note } = parseOr400(schemas.reviewEventBody, req.body);
  res.json(toEventPage(await service.reviewEvent({ user: req.user, eventId: id, decision, note, req })));
}

export async function updateEvent(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const changes = parseOr400(schemas.updateEventBody, req.body);
  res.json(toEventPage(await service.updateEvent({ user: req.user, eventId: id, changes, req })));
}

export async function getPoster(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const poster = await service.getPoster({ user: req.user, eventId: id });
  res.set({
    'Content-Type': poster.mime_type,
    'Cache-Control': 'private, max-age=300',
    'ETag': `"${poster.etag}"`,
    'Last-Modified': poster.updated_at.toUTCString(),
  });
  if (req.fresh) return res.status(304).end();
  res.send(poster.bytes);
}

export async function savePoster(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const page = await service.savePoster({
    user: req.user,
    eventId: id,
    declaredType: req.get('content-type')?.split(';')[0].trim().toLowerCase(),
    bytes: req.body,
    req,
  });
  res.json(toEventPage(page));
}

export async function addSlot(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const slot = parseOr400(schemas.addSlotBody, req.body);
  res.status(201).json(toEventPage(await service.addSlot({ user: req.user, eventId: id, slot, req })));
}

export async function updateSlot(req, res) {
  const { id, slotId } = parseOr400(schemas.slotParams, req.params);
  const changes = parseOr400(schemas.updateSlotBody, req.body);
  res.json(toEventPage(await service.updateSlot({ user: req.user, eventId: id, slotId, changes, req })));
}

export async function removeSlot(req, res) {
  const { id, slotId } = parseOr400(schemas.slotParams, req.params);
  res.json(toEventPage(await service.removeSlot({ user: req.user, eventId: id, slotId, req })));
}

export async function register(req, res) {
  const { id, slotId } = parseOr400(schemas.slotParams, req.params);
  res.status(201).json(toRegistration(await service.register({ user: req.user, eventId: id, slotId, req })));
}

export async function mySchedule(req, res) {
  const rows = await service.mySchedule({ user: req.user });
  res.json({ registrations: rows.map(toRegistration) });
}

export async function myPass(req, res) {
  const { id } = parseOr400(schemas.passParams, req.params);
  res.json(toRegistration(await service.myPass({ user: req.user, passId: id })));
}

export async function lookupPass(req, res) {
  const { code } = parseOr400(schemas.lookupPassQuery, req.query);
  const { pass, checkIn } = await service.lookupPass({ user: req.user, code });
  res.json({ pass: toGatePass(pass, req.user), checkedInToday: checkIn ? toCheckIn(checkIn) : null });
}

export async function reissuePass(req, res) {
  const { id } = parseOr400(schemas.passParams, req.params);
  const pass = await service.reissuePass({ user: req.user, passId: id, req });
  res.json({ pass: { id: pass.id, version: pass.version, status: pass.status, reissuedAt: pass.reissued_at } });
}

export async function checkIn(req, res) {
  const { token, gate } = parseOr400(schemas.checkInBody, req.body);
  res.status(201).json(toAdmission(await service.checkInWithToken({ user: req.user, token, gate, req })));
}

export async function checkInByCode(req, res) {
  const { code, gate } = parseOr400(schemas.checkInByCodeBody, req.body);
  res.status(201).json(toAdmission(await service.checkInWithCode({ user: req.user, code, gate, req })));
}

export async function gateToday(req, res) {
  const { eventId } = parseOr400(schemas.gateTodayQuery, req.query);
  const { checkedInToday, openSlotCount, stillToCome, openSlots } = await service.gateToday({ eventId });
  res.json({
    checkedInToday,
    openSlotCount,
    stillToCome,
    openSlots: openSlots.map((row) => ({
      id: row.slot_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      venue: { name: row.room_name, building: row.room_building },
      event: { id: row.event_id, title: row.event_title },
      registered: row.registered,
      withPass: row.with_pass,
      checkedIn: row.checked_in,
    })),
  });
}

export async function eventStats(req, res) {
  const { host } = parseOr400(schemas.statsQuery, req.query);
  const { hosts, ...rows } = await service.eventStats({ user: req.user, host });
  const body = summariseStats(rows);
  // Only an admin picks a club.
  res.json(hosts ? { ...body, hosts: hosts.map((h) => ({ id: h.id, name: h.name, orgType: h.org_type })) } : body);
}

// Who registered: first name and student ID only (null for guests), never
// the surname, email or balance.
export async function listAttendees(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const { page, pageSize, ...filters } = parseOr400(schemas.attendeesQuery, req.query);
  const { rows, total } = await service.listAttendees({ user: req.user, eventId: id, filters, page, pageSize });
  res.json({
    registrations: rows.map(toAttendee),
    total,
    page,
    pageSize,
    nextPage: page * pageSize < total ? page + 1 : null,
  });
}

export async function downloadAttendees(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const filters = parseOr400(schemas.attendeesDownloadQuery, req.query);
  const { event, rows } = await service.attendeesForDownload({
    user: req.user,
    eventId: id,
    filters,
    cap: schemas.ATTENDEE_LIMITS.download,
  });
  res.attachment(attendeesFileName(event.title)).type('text/csv; charset=utf-8').send(attendeesCsv(rows));
}

export async function attendeeActivity(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const { totals, latest } = await service.attendeeActivity({ user: req.user, eventId: id });
  res.json({
    totals: { registrations: totals.registrations, passes: totals.passes, checkedIn: totals.checked_in },
    latest: latest.map((row) => ({
      kind: row.kind === 'checked_in' ? 'checkedIn' : 'registered',
      at: row.at,
      registrationId: row.registration_id,
      firstName: row.first_name,
      studentId: row.student_id,
      slot: { id: row.slot_id, startsAt: row.starts_at, endsAt: row.ends_at },
    })),
  });
}

function toAttendee(row) {
  return {
    id: row.id,
    firstName: row.first_name,
    studentId: row.student_id,
    role: row.role,
    slot: { id: row.slot_id, startsAt: row.starts_at, endsAt: row.ends_at },
    registeredAt: row.registered_at,
    pass: row.pass_state,
    checkedInAt: row.checked_in_at,
  };
}

export async function footfall(req, res) {
  const { id } = parseOr400(schemas.eventParams, req.params);
  const { event, slots, hours } = await service.footfall({ user: req.user, eventId: id });
  const bySlot = slots.map((slot, i) => ({
    slotId: slot.id,
    number: i + 1,
    startsAt: slot.starts_at,
    endsAt: slot.ends_at,
    venue: slot.room_name,
    registered: slot.registered_count,
    capacity: slot.capacity,
    checkedIn: slot.checked_in,
    registeredWithoutPass: slot.without_pass,
    footfall: slot.checked_in + slot.without_pass,
  }));
  res.json({
    event: { id: event.id, title: event.title },
    total: {
      checkedIn: sum(bySlot, 'checkedIn'),
      registeredWithoutPass: sum(bySlot, 'registeredWithoutPass'),
      footfall: sum(bySlot, 'footfall'),
    },
    bySlot,
    byHour: hours.map((hour) => ({
      hour: hour.hour,
      checkedIn: hour.checked_in,
      registeredWithoutPass: hour.without_pass,
      footfall: hour.checked_in + hour.without_pass,
    })),
  });
}

const sum = (items, key) => items.reduce((total, item) => total + item[key], 0);

// ---------------------------------------------------------------------------
// Response shapes
// ---------------------------------------------------------------------------

function toHost(row) {
  return { id: row.host_id, name: row.host_name, orgName: row.host_org, orgType: row.host_org_type };
}

// The ?v= part changes with the image, so browsers never show a stale poster.
function posterUrl(row) {
  return row.poster_etag ? `/api/events/${row.id}/poster?v=${row.poster_etag.slice(0, 16)}` : null;
}

// Where an event request stands. Only the host and admins see this: everyone
// else only ever sees approved events.
function toReview(row) {
  return { status: row.review_status, note: row.review_note, at: row.reviewed_at };
}

function toEventCard(row, viewer) {
  return {
    id: row.id,
    title: row.title,
    eventType: row.event_type,
    host: toHost(row),
    feePaise: row.fee_paise,
    startsAt: row.starts_at,
    endsAt: row.ends_at,
    slotCount: row.slot_count,
    venues: row.venues,
    posterUrl: posterUrl(row),
    // A slot in the main auditorium or on the library lawn.
    headliner: row.headliner,
    // Seats left across the slots still to come, and whether one is 80% taken.
    seatsLeft: row.seats_left,
    fillingFast: row.filling_fast,
    // A slot is running right now.
    liveNow: row.live_now,
    // Organisers: registrations and seats over every slot, past ones too.
    ...(service.canManage(viewer, row.host_id)
      ? {
          preferredStartsAt: row.preferred_starts_at,
          review: toReview(row),
          seats: { registered: row.registered, capacity: row.capacity },
        }
      : {}),
  };
}

function toEventPage({ event, slots, organiserView }) {
  return {
    id: event.id,
    title: event.title,
    eventType: event.event_type,
    details: event.details,
    host: toHost(event),
    feePaise: event.fee_paise,
    studentPasses: event.student_passes,
    posterUrl: posterUrl(event),
    canManage: organiserView,
    // Organisers: once anyone registers, the fee and student passes are fixed,
    // and once an admin approves the event, the fee is.
    ...(organiserView
      ? {
          settingsLocked: event.has_registrations,
          preferredStartsAt: event.preferred_starts_at,
          review: toReview(event),
        }
      : {}),
    slots: slots.map((slot, i) => toSlot(slot, i + 1, organiserView)),
  };
}

// Attendees see whether a slot is full; the host and admins also see the
// numbers and the early warning.
function toSlot(slot, number, organiserView) {
  const shape = {
    id: slot.id,
    number,
    startsAt: slot.starts_at,
    endsAt: slot.ends_at,
    venue: { roomId: slot.room_id, name: slot.room_name, building: slot.room_building },
    isFull: slot.registered_count >= slot.capacity,
    hasEnded: slot.ended,
    isRegistered: slot.viewer_registered,
  };
  if (!organiserView) return shape;

  const nearlyFull = service.isNearlyFull(slot);
  return {
    ...shape,
    bookingId: slot.booking_id,
    registered: slot.registered_count,
    capacity: slot.capacity,
    nearlyFull,
    warning: nearlyFull
      ? `Slot ${number} is ${slot.registered_count}/${slot.capacity} full. Consider booking a bigger room.`
      : null,
  };
}

function toRegistration(row) {
  return {
    id: row.registration_id,
    registeredAt: row.registered_at,
    // What the registration cost, paid from the wallet; 0 for a free event.
    feePaise: Number(row.fee_paise ?? 0),
    event: { id: row.event_id, title: row.event_title, host: { name: row.host_name, orgName: row.host_org } },
    slot: {
      id: row.slot_id,
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      hasEnded: row.ended,
      venue: { name: row.room_name, building: row.room_building },
    },
    pass: row.pass_id
      ? {
          id: row.pass_id,
          code: row.pass_code,
          status: row.pass_status,
          version: row.pass_version,
          // Only for an active pass: the text to show as a QR code.
          token: row.pass_token ?? null,
          expiresAt: row.ends_at,
          // When the pass was last scanned in at a gate, or null if never.
          lastCheckedInAt: row.pass_last_checked_in_at ?? null,
        }
      : null,
  };
}

// Admins at the gate see the holder's full name, to match a face to a pass.
// A club sees what it sees on its registrations list: first name and ID.
function toGatePass(pass, viewer) {
  return {
    id: pass.id,
    code: pass.code,
    status: pass.status,
    version: pass.version,
    holder:
      viewer.role === 'admin'
        ? { id: pass.holder_id, name: pass.holder_name, role: pass.holder_role }
        : {
            id: pass.holder_id,
            firstName: pass.holder_first_name,
            studentId: pass.holder_student_id,
            role: pass.holder_role,
          },
    event: { id: pass.event_id, title: pass.event_title },
    slot: { id: pass.slot_id, startsAt: pass.starts_at, endsAt: pass.ends_at },
  };
}

function toCheckIn(checkIn) {
  return {
    id: checkIn.id,
    at: checkIn.checked_in_at,
    gate: checkIn.gate,
    method: checkIn.method,
    ...(checkIn.checked_in_by_name ? { checkedInBy: checkIn.checked_in_by_name } : {}),
  };
}

function toAdmission({ pass, checkIn }) {
  return {
    checkIn: toCheckIn(checkIn),
    holder: { name: pass.holder_name, role: pass.holder_role },
    event: { id: pass.event_id, title: pass.event_title },
    slot: { id: pass.slot_id, startsAt: pass.starts_at, endsAt: pass.ends_at },
  };
}
