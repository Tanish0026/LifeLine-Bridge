import type { Context } from 'hono';
import type { ZodError, ZodTypeAny, z } from 'zod';
import { AppError } from '../errors';

/** Turns a zod failure into a 422 with per-field messages (never a stack trace). */
export function validationError(error: ZodError): AppError {
  const fields: Record<string, string> = {};
  for (const issue of error.issues) {
    // Zod 4 path segments may be symbols; String() keeps the join total.
    const path = issue.path.length > 0 ? issue.path.map((part) => String(part)).join('.') : 'body';
    if (!(path in fields)) fields[path] = issue.message;
  }
  return new AppError(422, 'validation_failed', 'Some fields need attention', fields);
}

export function parseWith<Schema extends ZodTypeAny>(schema: Schema, value: unknown): z.output<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) throw validationError(result.error);
  return result.data;
}

/** Parses a raw query string; repeated keys keep their first value. */
export function queryObject(url: URL): Record<string, string> {
  const output: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    if (!(key in output)) output[key] = value;
  }
  return output;
}

/**
 * Reads a JSON body defensively: a missing, empty or malformed body becomes an
 * empty object so schema validation produces a useful 422 instead of a 500.
 */
export async function readJson(c: Context): Promise<unknown> {
  try {
    return (await c.req.json()) as unknown;
  } catch {
    return {};
  }
}

export const CSRF_HEADER = 'x-csrf-token';
