import { parseTzBoundary } from '../../modules/analytics/analytics.service';

/**
 * Returns UTC moment of local midnight in the given timezone.
 * Fallbacks to 'Europe/Moscow' if timezone is unknown or invalid.
 */
export function localDayStart(tz: string, now = new Date()): Date {
  let validTz = (tz || '').trim();
  try {
    Intl.DateTimeFormat(undefined, { timeZone: validTz });
  } catch {
    validTz = 'Europe/Moscow';
  }

  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: validTz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const parts = formatter.formatToParts(now);
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  const dateStr = `${y}-${m}-${d}`;
  return parseTzBoundary(dateStr, validTz);
}
