export class HttpError extends Error {
  // `cause` is the error this one translates (a Postgres error, say). It is
  // logged, never sent to the client.
  constructor(status, message, { code, details, cause } = {}) {
    super(message, cause === undefined ? undefined : { cause });
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

// Named errors for the common cases. Each has a default code that callers
// can replace with a more specific one, such as 'slot_full'.
export class ValidationError extends HttpError {
  constructor(message = 'Invalid request', { code = 'validation_failed', details } = {}) {
    super(400, message, { code, details });
    this.name = 'ValidationError';
  }
}

export class ForbiddenError extends HttpError {
  constructor(message = 'You are not allowed to do this', { code = 'forbidden', details } = {}) {
    super(403, message, { code, details });
    this.name = 'ForbiddenError';
  }
}

export class NotFoundError extends HttpError {
  constructor(message = 'Not found', { code = 'not_found', details } = {}) {
    super(404, message, { code, details });
    this.name = 'NotFoundError';
  }
}

export class ConflictError extends HttpError {
  constructor(message, { code = 'conflict', details } = {}) {
    super(409, message, { code, details });
    this.name = 'ConflictError';
  }
}

/** Parses data with a zod schema, or throws a 400 listing what was wrong. */
export function parseOr400(schema, data) {
  const result = schema.safeParse(data);
  if (!result.success) {
    throw new ValidationError('Invalid request', {
      details: result.error.issues.map((issue) => ({
        path: issue.path.join('.'),
        message: issue.message,
      })),
    });
  }
  return result.data;
}
