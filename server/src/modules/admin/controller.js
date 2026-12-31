// Shapes the JSON for the admin pages. Only the fields listed here leave the server.
import { parseOr400 } from '../../lib/errors.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

export async function listUsers(req, res) {
  const rows = await service.listUsers();
  res.json({
    users: rows.map((row) => ({
      id: row.id,
      email: row.email,
      fullName: row.full_name,
      role: row.role,
      orgName: row.org_name,
      isActive: row.is_active,
      lastLoginAt: row.last_login_at,
      createdAt: row.created_at,
      balancePaise: row.balance_paise,
    })),
  });
}

export async function home(req, res) {
  const { slots, counts, hours, waiting, money } = await service.home();
  const paise = (kind) => money.find((row) => row.kind === kind)?.paise ?? 0;
  res.json({
    liveNow: counts.live_now,
    checkedInToday: counts.checked_in_today,
    slots: slots.map((slot) => ({
      slotId: slot.slot_id,
      eventId: slot.event_id,
      eventTitle: slot.event_title,
      hostName: slot.host_name,
      startsAt: slot.starts_at,
      endsAt: slot.ends_at,
      room: { name: slot.room_name, building: slot.room_building },
      seats: slot.capacity,
      registered: slot.registered,
      withPass: slot.with_pass,
      checkedIn: slot.checked_in,
      live: slot.live,
    })),
    checkInsByHour: hours,
    waiting: {
      eventRequests: { count: waiting.event_requests, oldestAt: waiting.oldest_event_request },
      bookings: { count: waiting.bookings, oldestAt: waiting.oldest_booking },
    },
    moneyToday: {
      topUpsPaise: paise('topup'),
      eventFeesPaise: paise('event_fee'),
      couponsPaise: paise('coupon_purchase'),
    },
  });
}

export async function auditLog(req, res) {
  const query = parseOr400(schemas.auditQuery, req.query);
  const { rows, nextCursor } = await service.auditLog(query);
  res.json({
    entries: rows.map((row) => ({
      id: row.id,
      at: row.created_at,
      action: row.action,
      group: row.group,
      // Nobody is signed in for a failed sign-in; the email tried is in details.
      actor: row.actor_id
        ? {
            id: row.actor_id,
            name: row.actor_name,
            email: row.actor_email,
            role: row.actor_role,
            orgType: row.actor_org_type,
          }
        : null,
      subject: row.subject,
      room: row.room,
      details: row.details,
    })),
    nextCursor,
  });
}

export async function auditToday(req, res) {
  const { counts, byGroup, failed } = await service.auditToday();
  res.json({
    actions: counts.actions,
    people: counts.people,
    failedSignIns: counts.failed_sign_ins,
    byGroup,
    latestFailedSignIns: failed.map((row) => ({ id: row.id, at: row.created_at, email: row.email })),
  });
}
