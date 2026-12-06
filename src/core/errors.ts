export type ErrorCode =
  | "INVALID_INPUT"
  | "NOT_FOUND"
  | "CONFLICT"
  | "AUTH_EXPIRED"
  | "RATE_LIMITED"
  | "PLATFORM_REJECTED"
  | "NETWORK"
  | "NOT_IMPLEMENTED"
  | "INTERNAL";

/** Error whose message is safe to show to the user. Raw details go in `cause` and the log. */
export class AppError extends Error {
  constructor(
    readonly code: ErrorCode,
    message: string,
    options?: { cause?: unknown },
  ) {
    super(message, options);
    this.name = "AppError";
  }
}

export const toAppError = (e: unknown): AppError =>
  e instanceof AppError ? e : new AppError("INTERNAL", "Unexpected internal error", { cause: e });
