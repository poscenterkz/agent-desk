/**
 * Schedule utilities for Agent working hours.
 */

export interface ScheduleInterval {
  from: string; // 'HH:MM'
  to: string;   // 'HH:MM', can be '24:00'
}

export interface ScheduleConfig {
  enabled?: boolean;
  days?: Record<string, ScheduleInterval[]>; // mon, tue, wed, thu, fri, sat, sun
  offHoursMode?: 'silent' | 'message' | 'reply';
  offHoursMessage?: string;
}

const WEEKDAY_ORDER = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

/**
 * Returns time parts of date in the specified IANA timezone.
 */
export function getZonedParts(date: Date, tz: string) {
  let validTz = (tz || '').trim();
  try {
    Intl.DateTimeFormat(undefined, { timeZone: validTz });
  } catch {
    validTz = 'Europe/Moscow';
  }

  const dtf = new Intl.DateTimeFormat('en-US', {
    timeZone: validTz,
    weekday: 'short',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const parts = dtf.formatToParts(date);
  const map: Record<string, string> = {};
  for (const p of parts) {
    map[p.type] = p.value;
  }

  const rawDay = (map.weekday || '').toLowerCase().slice(0, 3);
  let hour = parseInt(map.hour || '0', 10);
  if (hour === 24) hour = 0; // Some engines return 24 for midnight
  const minute = parseInt(map.minute || '0', 10);
  const second = parseInt(map.second || '0', 10);

  return {
    dayOfWeek: rawDay, // 'mon'|'tue'|'wed'|'thu'|'fri'|'sat'|'sun'
    year: parseInt(map.year || '1970', 10),
    month: parseInt(map.month || '1', 10),
    day: parseInt(map.day || '1', 10),
    hour,
    minute,
    second,
    totalMinutes: hour * 60 + minute,
    validTz,
  };
}

export function parseMinutes(timeStr: string): number {
  if (!timeStr) return 0;
  const [h, m] = timeStr.split(':').map((v) => parseInt(v, 10));
  return (h || 0) * 60 + (m || 0);
}

/**
 * Converts a local (year, month 1-12, day, hour, minute) in timezone tz to a UTC Date.
 */
export function parseZonedDateTime(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  tz: string,
): Date {
  let validTz = (tz || '').trim();
  try {
    Intl.DateTimeFormat(undefined, { timeZone: validTz });
  } catch {
    validTz = 'Europe/Moscow';
  }

  let utcDate = new Date(Date.UTC(year, month - 1, day, hour, minute, 0));

  for (let i = 0; i < 3; i++) {
    const dtf = new Intl.DateTimeFormat('en-US', {
      timeZone: validTz,
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      second: 'numeric',
      hour12: false,
    });
    const parts = dtf.formatToParts(utcDate);
    const m: Record<string, number> = {};
    for (const p of parts) {
      if (p.type !== 'literal') m[p.type] = parseInt(p.value, 10);
    }
    const currentHour = m.hour === 24 ? 0 : m.hour;
    const asUtc = Date.UTC(m.year, m.month - 1, m.day, currentHour, m.minute, m.second || 0);
    const targetUtc = Date.UTC(year, month - 1, day, hour, minute, 0);
    const diff = targetUtc - asUtc;
    if (diff === 0) break;
    utcDate = new Date(utcDate.getTime() + diff);
  }

  return utcDate;
}

/**
 * Checks if current moment is within agent's schedule.
 */
export function isWithinSchedule(
  config: ScheduleConfig | null | undefined,
  tz: string,
  now = new Date(),
): boolean {
  if (!config || !config.enabled) {
    return true;
  }

  const zoned = getZonedParts(now, tz);
  const intervals = config.days?.[zoned.dayOfWeek] || [];

  if (!Array.isArray(intervals) || intervals.length === 0) {
    return false; // Day off
  }

  for (const interval of intervals) {
    const fromMin = parseMinutes(interval.from);
    const toMin = parseMinutes(interval.to);
    if (zoned.totalMinutes >= fromMin && zoned.totalMinutes < toMin) {
      return true;
    }
  }

  return false;
}

/**
 * Calculates next upcoming work start Date in UTC.
 * Returns null if schedule is disabled or no work intervals exist in the next 7 days.
 */
export function nextWorkStart(
  config: ScheduleConfig | null | undefined,
  tz: string,
  now = new Date(),
): Date | null {
  if (!config || !config.enabled || !config.days) {
    return null;
  }

  const zonedNow = getZonedParts(now, tz);

  // Check up to 8 days ahead
  for (let dayOffset = 0; dayOffset <= 7; dayOffset++) {
    // Current target date candidate
    const candidateDate = new Date(now.getTime() + dayOffset * 24 * 3600 * 1000);
    const zonedCandidate = getZonedParts(candidateDate, tz);
    const intervals = config.days[zonedCandidate.dayOfWeek] || [];

    if (!Array.isArray(intervals) || intervals.length === 0) {
      continue;
    }

    // Sort intervals by from time
    const sorted = [...intervals].sort((a, b) => parseMinutes(a.from) - parseMinutes(b.from));

    for (const interval of sorted) {
      const fromMin = parseMinutes(interval.from);
      if (dayOffset === 0 && fromMin <= zonedNow.totalMinutes) {
        // Interval already started or in past for today
        continue;
      }

      const h = Math.floor(fromMin / 60);
      const m = fromMin % 60;
      return parseZonedDateTime(
        zonedCandidate.year,
        zonedCandidate.month,
        zonedCandidate.day,
        h,
        m,
        tz,
      );
    }
  }

  return null;
}
