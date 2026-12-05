type Level = 'debug' | 'info' | 'warn' | 'error';

const PRIORITY: Record<Level, number> = { debug: 10, info: 20, warn: 30, error: 40 };

let threshold: number = PRIORITY.info;

export function configureLogger(level: Level): void {
  threshold = PRIORITY[level];
}

/**
 * Structured, single-line logging. Callers pass codes and identifiers only —
 * report bodies, tokens and API keys never reach the log.
 */
function write(level: Level, message: string, context?: Record<string, unknown>): void {
  if (PRIORITY[level] < threshold) return;
  const line = JSON.stringify({
    level,
    message,
    time: new Date().toISOString(),
    ...(context ? { context } : {}),
  });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => write('debug', message, context),
  info: (message: string, context?: Record<string, unknown>) => write('info', message, context),
  warn: (message: string, context?: Record<string, unknown>) => write('warn', message, context),
  error: (message: string, context?: Record<string, unknown>) => write('error', message, context),
};
