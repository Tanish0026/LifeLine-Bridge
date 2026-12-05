/**
 * Tolerant decoding for JSON columns.
 *
 * SQLite gives us text, and a single corrupt row must degrade to a safe fallback
 * rather than turning the whole queue request into a 500. Every JSON column is
 * read through these helpers so the behaviour is identical everywhere.
 */

export function parseJsonColumn<T>(value: string, fallback: T): T {
  try {
    const parsed: unknown = JSON.parse(value);
    return parsed === null || parsed === undefined ? fallback : (parsed as T);
  } catch {
    return fallback;
  }
}

/** A JSON column that must hold an array; any other shape degrades to a list. */
export function parseJsonArray<T>(value: string, fallback: T[] = []): T[] {
  const parsed = parseJsonColumn<unknown>(value, fallback);
  return Array.isArray(parsed) ? (parsed as T[]) : fallback;
}

/** A JSON column that must hold a list of strings (tags, needs, hazards). */
export function parseStringArray(value: string): string[] {
  const parsed = parseJsonColumn<unknown>(value, []);
  return Array.isArray(parsed) ? parsed.filter((entry): entry is string => typeof entry === 'string') : [];
}
