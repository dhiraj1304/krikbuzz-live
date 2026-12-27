export class HttpError extends Error {
  constructor(status, code, message, extra = {}) {
    super(message);
    Object.assign(this, { status, code, extra });
  }
}
export const badRequest = (message, code = 'invalid_input') => new HttpError(400, code, message);
