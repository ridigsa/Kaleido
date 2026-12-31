// Shapes the JSON for the admin pages. Only the fields listed here leave the server.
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
