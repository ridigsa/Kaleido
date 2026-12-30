// Load balancers call these every few seconds; at info they would bury the
// requests people make.
const PROBE_ROUTES = new Set(['/health', '/ready']);

/**
 * Writes one line per request once the response is done: who asked, which
 * route, the status and how long it took. The route is the matched pattern
 * (/api/bookings/:id/approve), never the URL: URLs carry ids and, for
 * /api/passes/lookup?code=, a pass code.
 */
export function logRequests(req, res, next) {
  const startedAt = process.hrtime.bigint();
  res.on('close', () => {
    const route = routeOf(req);
    const level = PROBE_ROUTES.has(route) ? 'debug' : 'info';
    req.log[level](
      {
        userId: req.user?.id,
        role: req.user?.role,
        method: req.method,
        route,
        status: res.statusCode,
        durationMs: Math.round(Number(process.hrtime.bigint() - startedAt) / 1e5) / 10,
        // The client went away before the whole response was sent.
        ...(res.writableFinished ? {} : { aborted: true }),
      },
      'request completed',
    );
  });
  next();
}

/**
 * Marks where a router is mounted. Express resets req.baseUrl when an error
 * leaves the router, so the route of a failed request would lose its prefix.
 */
export function rememberMountPath(req, res, next) {
  req.mountPath = req.baseUrl;
  next();
}

function routeOf(req) {
  const mount = req.mountPath ?? req.baseUrl;
  // Refused before any route matched, for example by the router's sign-in
  // check: name the router, since no single route applies.
  if (!req.route) return req.mountPath ? `${req.mountPath}/*` : undefined;
  if (req.route.path === '/' && mount) return mount;
  return mount + req.route.path;
}
