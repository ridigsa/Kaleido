// Announcements: admins post short notices for everyone or one group, and
// each signed-in person reads the ones showing for them.
import { pool, withTransaction } from '../../db.js';
import { audit } from '../../lib/audit.js';
import { ConflictError, HttpError, NotFoundError } from '../../lib/errors.js';
import * as repo from './repository.js';

export const AUDIENCES = ['everyone', 'students', 'guests', 'organisers', 'vendors'];

// The group each role belongs to. DoSM is a department; admins see what is for everyone.
const AUDIENCE_OF_ROLE = {
  student: 'students',
  visitor: 'guests',
  club: 'organisers',
  coupon_desk: 'organisers',
  vendor: 'vendors',
};

/** Who sees announcements for each audience: what the signed-in role reads. */
export function audiencesFor(role) {
  return AUDIENCE_OF_ROLE[role] ? ['everyone', AUDIENCE_OF_ROLE[role]] : ['everyone'];
}

/** What is showing now for this person. */
export function showingFor(user) {
  return repo.showingFor(pool, audiencesFor(user.role));
}

export function listAll() {
  return repo.listAll(pool);
}

const notFound = () => new NotFoundError('No such announcement', { code: 'announcement_not_found' });

function mustEndLater(endsAt) {
  if (Date.parse(endsAt) <= Date.now()) {
    throw new HttpError(400, 'Pick an end that is still to come', { code: 'ends_in_past' });
  }
}

const auditDetails = ({ title, audience, startsAt, endsAt }) => ({ title, audience, startsAt, endsAt });

export async function create({ user, fields, req }) {
  mustEndLater(fields.endsAt);
  return withTransaction(async (client) => {
    const id = await repo.insert(client, { ...fields, postedBy: user.id });
    await audit(client, {
      actor: user,
      action: 'announcement.create',
      entityType: 'announcement',
      entityId: id,
      details: auditDetails(fields),
      req,
    });
    return repo.findOne(client, id);
  });
}

/** Changes a scheduled announcement; one that is showing or has ended stays as it is. */
export async function edit({ user, id, fields, req }) {
  mustEndLater(fields.endsAt);
  return withTransaction(async (client) => {
    if (!(await repo.updateScheduled(client, id, fields))) {
      if (!(await repo.findOne(client, id))) throw notFound();
      throw new ConflictError('Only an announcement that hasn’t started can be changed', { code: 'not_scheduled' });
    }
    await audit(client, {
      actor: user,
      action: 'announcement.update',
      entityType: 'announcement',
      entityId: id,
      details: auditDetails(fields),
      req,
    });
    return repo.findOne(client, id);
  });
}

/** Ends a showing announcement now. */
export async function end({ user, id, req }) {
  return withTransaction(async (client) => {
    if (!(await repo.endShowing(client, id))) {
      if (!(await repo.findOne(client, id))) throw notFound();
      throw new ConflictError('Only an announcement that is showing can be ended', { code: 'not_showing' });
    }
    const announcement = await repo.findOne(client, id);
    await audit(client, {
      actor: user,
      action: 'announcement.end',
      entityType: 'announcement',
      entityId: id,
      details: { title: announcement.title, audience: announcement.audience },
      req,
    });
    return announcement;
  });
}
