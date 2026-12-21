/** Ошибка, которую можно безопасно показать пользователю мини-приложения. */
export class HttpError extends Error {
  readonly status: number;
  readonly code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.name = "HttpError";
    this.status = status;
    this.code = code;
  }
}

export function badRequest(message: string, code = "BAD_REQUEST"): HttpError {
  return new HttpError(400, code, message);
}

export function unauthorized(message: string, code = "UNAUTHORIZED"): HttpError {
  return new HttpError(401, code, message);
}

export function forbidden(message: string, code = "FORBIDDEN"): HttpError {
  return new HttpError(403, code, message);
}

export function notFound(message: string, code = "NOT_FOUND"): HttpError {
  return new HttpError(404, code, message);
}
