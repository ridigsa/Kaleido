// Parses each stall request, calls the service and shapes the JSON that goes
// back. Only the fields listed here leave the server.

import { parseOr400 } from '../../lib/errors.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

export async function myStall(req, res) {
  res.json(toStallPage(await service.myStall({ user: req.user })));
}

export async function updateDetails(req, res) {
  const details = parseOr400(schemas.stallDetails, req.body);
  res.json(toStallPage(await service.updateDetails({ user: req.user, details, req })));
}

export async function saveHours(req, res) {
  const { hours } = parseOr400(schemas.hoursBody, req.body);
  res.json(toStallPage(await service.saveHours({ user: req.user, hours, req })));
}

export async function addItem(req, res) {
  const item = parseOr400(schemas.newItem, req.body);
  res.status(201).json(toItem(await service.addItem({ user: req.user, item, req })));
}

export async function changeItem(req, res) {
  const { id } = parseOr400(schemas.itemParams, req.params);
  const change = parseOr400(schemas.itemChange, req.body);
  res.json(toItem(await service.changeItem({ user: req.user, itemId: id, change, req })));
}

export async function removeItem(req, res) {
  const { id } = parseOr400(schemas.itemParams, req.params);
  await service.removeItem({ user: req.user, itemId: id, req });
  res.status(204).end();
}

export async function saveLogo(req, res) {
  const page = await service.saveLogo({
    user: req.user,
    declaredType: req.get('content-type')?.split(';')[0].trim().toLowerCase(),
    bytes: req.body,
    req,
  });
  res.json(toStallPage(page));
}

export async function listStalls(req, res) {
  const { today, stalls } = await service.listStalls();
  res.json({
    today,
    stalls: stalls.map(({ stall, items, hours }) => ({
      ...toStall(stall),
      todayHours: toHours(hours.find((row) => row.day === today)),
      hours: hours.map((row) => ({ day: row.day, ...toHours(row) })),
      items: items.map(({ id, name, price_paise: pricePaise }) => ({ id, name, pricePaise })),
    })),
  });
}

export async function getLogo(req, res) {
  const { id } = parseOr400(schemas.stallParams, req.params);
  const logo = await service.getLogo({ stallId: id });
  res.set({
    'Content-Type': logo.mime_type,
    'Cache-Control': 'private, max-age=300',
    'ETag': `"${logo.etag}"`,
    'Last-Modified': logo.updated_at.toUTCString(),
  });
  if (req.fresh) return res.status(304).end();
  res.send(logo.bytes);
}

// The ?v= part changes with the picture, so browsers never show a stale one.
function logoUrl(row) {
  return row.logo_etag ? `/api/stalls/${row.vendor_id}/logo?v=${row.logo_etag.slice(0, 16)}` : null;
}

export function toStall(row) {
  return {
    id: row.vendor_id,
    name: row.name,
    kind: row.kind,
    area: row.area,
    stallNumber: row.stall_number,
    description: row.description,
    logoUrl: logoUrl(row),
  };
}

export function toHours(row) {
  if (!row) return null;
  return { closed: row.closed, opensAt: row.opens_at, closesAt: row.closes_at };
}

export function toItem(row) {
  return { id: row.id, name: row.name, pricePaise: row.price_paise, available: row.available };
}

function toStallPage({ stall, today, days, items }) {
  return {
    stall: toStall(stall),
    today: { day: today.day, hours: toHours(today.hours) },
    days: days.map(({ day, hours }) => ({ day, hours: toHours(hours) })),
    items: items.map(toItem),
  };
}
