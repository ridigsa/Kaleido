// Parses each notification request, calls the service and shapes the JSON
// that goes back. Only the fields listed here leave the server.
import { parseOr400 } from '../../lib/errors.js';
import * as schemas from './schemas.js';
import * as service from './service.js';

const toNotification = (row) => ({
  id: row.id,
  kind: row.kind,
  details: row.details,
  link: row.link,
  createdAt: row.created_at,
  readAt: row.read_at,
});

export async function list(req, res) {
  const { unread, before, limit } = parseOr400(schemas.listQuery, req.query);
  const { rows, nextBefore } = await service.listFor(req.user, { unreadOnly: unread, before, limit });
  res.json({ notifications: rows.map(toNotification), nextBefore });
}

export async function count(req, res) {
  res.json(await service.countsFor(req.user));
}

export async function markRead(req, res) {
  res.json(await service.markRead(req.user, parseOr400(schemas.readBody, req.body)));
}
