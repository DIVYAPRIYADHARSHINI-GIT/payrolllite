// Errors that are safe to show to the person using the app. Anything else becomes a generic 500.

export type FieldErrors = Record<string, string>;

export class HttpError extends Error {
  status: number;
  /** A stable machine-readable code, for example "run_locked". */
  code: string;
  fields?: FieldErrors;
  details?: unknown;

  constructor(status: number, code: string, message: string, extra: { fields?: FieldErrors; details?: unknown } = {}) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
    this.fields = extra.fields;
    this.details = extra.details;
  }
}

/** A request that cannot be accepted. With `fields`, each form field is told what is wrong with it. */
export const badRequest = (message: string, fields?: FieldErrors) => new HttpError(400, fields ? 'validation_failed' : 'bad_request', message, { fields });

/** Throws when at least one field has a problem. The first problem is the headline. */
export function assertNoFieldErrors(fields: FieldErrors): void {
  const messages = Object.values(fields);
  const first = messages[0];
  if (first === undefined) return;
  const more = messages.length - 1;
  throw badRequest(more > 0 ? `${first} (${more} more ${more === 1 ? 'problem' : 'problems'}.)` : first, fields);
}
export const unauthorized = (message = 'Please sign in to continue.') => new HttpError(401, 'unauthorized', message);
export const forbidden = (message = 'Your role does not have permission to do that.') => new HttpError(403, 'forbidden', message);
export const notFound = (message = 'Not found.') => new HttpError(404, 'not_found', message);
export const conflict = (message: string, code = 'conflict', details?: unknown) => new HttpError(409, code, message, { details });
/** The request was understood but breaks a payroll rule (HTTP 422). */
export const unprocessable = (message: string, code = 'unprocessable', details?: unknown) => new HttpError(422, code, message, { details });
