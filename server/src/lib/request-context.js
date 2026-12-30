import { AsyncLocalStorage } from 'node:async_hooks';
import { logger } from './logger.js';

// Holds { requestId, log } for the request being handled. AsyncLocalStorage
// follows the request through every await, so code deep in a service can log
// with the request id without being handed `req`.
const storage = new AsyncLocalStorage();

/** Runs fn with `context` as the current request's context. */
export function runWithRequestContext(context, fn) {
  return storage.run(context, fn);
}

/** The current request's logger, bound to its id; the process logger outside a request. */
export function log() {
  return storage.getStore()?.log ?? logger;
}
