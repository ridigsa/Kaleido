// Parses each announcement request, calls the service and shapes the JSON
// that goes back. Only the fields listed here leave the server.
import { parseOr400 } from '../../lib/errors.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

const toAnnouncement = (row) => ({
  id: row.id,
  title: row.title,
  body: row.body,
  audience: row.audience,
  startsAt: row.starts_at,
  endsAt: row.ends_at,
  status: row.status,
  postedBy: { id: row.posted_by, name: row.posted_by_name },
  createdAt: row.created_at,
});

// What the strip needs, and nothing about who posted it.
const toShowing = (row) => ({ id: row.id, title: row.title, body: row.body, endsAt: row.ends_at });

export async function showing(req, res) {
  res.json({ announcements: (await service.showingFor(req.user)).map(toShowing) });
}

export async function listAll(req, res) {
  res.json({ announcements: (await service.listAll()).map(toAnnouncement) });
}

export async function create(req, res) {
  const fields = parseOr400(schemas.announcementBody, req.body);
  res.status(201).json(toAnnouncement(await service.create({ user: req.user, fields, req })));
}

export async function edit(req, res) {
  const { id } = parseOr400(schemas.idParam, req.params);
  const fields = parseOr400(schemas.announcementBody, req.body);
  res.json(toAnnouncement(await service.edit({ user: req.user, id, fields, req })));
}

export async function end(req, res) {
  const { id } = parseOr400(schemas.idParam, req.params);
  res.json(toAnnouncement(await service.end({ user: req.user, id, req })));
}
