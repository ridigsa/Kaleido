/**
 * Returns shutdown(signal), which stops the API without cutting requests off:
 *   1. the server stops accepting connections and closes idle keep-alive ones
 *   2. requests already running finish and get their responses
 *   3. only then is the database pool closed, so none of them loses its
 *      connection halfway through a transaction
 * If the requests take longer than timeoutMs, their connections are closed by
 * force. The promise resolves to true for a clean stop and false for a forced
 * one. Calling it again while it runs returns the same promise.
 */
export function createShutdown({ server, pool, log, timeoutMs = 10_000 }) {
  let stopping = null;
  return function shutdown(signal) {
    stopping ??= stop({ server, pool, log, timeoutMs, signal });
    return stopping;
  };
}

async function stop({ server, pool, log, timeoutMs, signal }) {
  log.info({ signal }, 'shutting down: no new connections, finishing requests in flight');
  let forced = false;
  const deadline = setTimeout(() => {
    forced = true;
    log.error({ timeoutMs }, 'requests still running at the time limit, closing their connections');
    server.closeAllConnections();
  }, timeoutMs);

  // close() ends the connections that are idle now. One that finishes its
  // last request later would stay open until its keep-alive timeout, so idle
  // connections are swept again while the requests drain.
  const sweep = setInterval(() => server.closeIdleConnections(), 100);

  // The callback runs once every connection has ended.
  await new Promise((resolve) => server.close(resolve));
  clearInterval(sweep);
  clearTimeout(deadline);

  await pool.end();
  log.info({ forced }, 'database pool closed, shutdown complete');
  return !forced;
}
