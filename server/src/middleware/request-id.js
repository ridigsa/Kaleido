import { randomUUID } from 'node:crypto';
import { runWithRequestContext } from '../lib/request-context.js';

// An id sent by a proxy or the client is kept, so one id follows the request
// across systems, but only if it is short and plain: it goes into every log
// line, so it must not be able to carry line breaks or markup.
const SAFE_REQUEST_ID = /^[A-Za-z0-9._:-]{1,128}$/;

/**
 * Gives every request an id (req.id, and the X-Request-Id response header)
 * and a logger bound to it (req.log), and runs the rest of the request with
 * both in the request context. Goes first, so even an early failure has an id.
 */
export function requestId(baseLogger) {
  return function assignRequestId(req, res, next) {
    const incoming = req.get('x-request-id');
    req.id = incoming && SAFE_REQUEST_ID.test(incoming) ? incoming : randomUUID();
    req.log = baseLogger.child({ requestId: req.id });
    res.set('X-Request-Id', req.id);
    runWithRequestContext({ requestId: req.id, log: req.log }, next);
  };
}
