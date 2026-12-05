/**
 * Domain-level HTTP errors. Routes translate these into a stable JSON envelope;
 * anything else becomes a generic 500 so internals never leak to clients.
 */
export class AppError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields?: Record<string, string>,
  ) {
    super(message);
    this.name = 'AppError';
  }
}

export const notFound = (what: string): AppError => new AppError(404, 'not_found', `${what} not found`);
export const conflict = (message: string): AppError => new AppError(409, 'conflict', message);
