import type { AgentScheduleConfig, DayOfWeek, TimeInterval } from './types';

export interface DayInfo {
  key: DayOfWeek;
  label: string;
  short: string;
}

export const DAYS_OF_WEEK: DayInfo[] = [
  { key: 'mon', label: 'Понедельник', short: 'Пн' },
  { key: 'tue', label: 'Вторник', short: 'Вт' },
  { key: 'wed', label: 'Среда', short: 'Ср' },
  { key: 'thu', label: 'Четверг', short: 'Чт' },
  { key: 'fri', label: 'Пятница', short: 'Пт' },
  { key: 'sat', label: 'Суббота', short: 'Сб' },
  { key: 'sun', label: 'Воскресенье', short: 'Вс' },
];

export function validateIntervals(intervals: TimeInterval[]): string | null {
  for (let i = 0; i < intervals.length; i++) {
    const it = intervals[i];
    if (!it.from || !it.to) {
      return 'Заполните время начала и окончания';
    }
    if (it.from >= it.to && it.to !== '24:00' && it.to !== '00:00') {
      return 'Время начала должно быть раньше окончания';
    }
  }

  // Check overlaps
  for (let i = 0; i < intervals.length; i++) {
    for (let j = i + 1; j < intervals.length; j++) {
      const a = intervals[i];
      const b = intervals[j];
      const aTo = a.to === '00:00' ? '24:00' : a.to;
      const bTo = b.to === '00:00' ? '24:00' : b.to;
      if (a.from < bTo && b.from < aTo) {
        return 'Интервалы не должны пересекаться';
      }
    }
  }
  return null;
}

export function isCurrentlyWorking(
  config?: AgentScheduleConfig,
  timezone = 'Europe/Moscow',
): boolean {
  if (!config || !config.enabled) return true;

  try {
    const now = new Date();
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const parts = formatter.formatToParts(now);
    const rawWeekday = parts
      .find(p => p.type === 'weekday')
      ?.value.toLowerCase();
    const rawHour = parts.find(p => p.type === 'hour')?.value.padStart(2, '0');
    const rawMin = parts
      .find(p => p.type === 'minute')
      ?.value.padStart(2, '0');

    if (!rawWeekday || !rawHour || !rawMin) return true;
    const currentTime = `${rawHour}:${rawMin}`;

    const map: Record<string, DayOfWeek> = {
      mon: 'mon',
      tue: 'tue',
      wed: 'wed',
      thu: 'thu',
      fri: 'fri',
      sat: 'sat',
      sun: 'sun',
    };
    const dayKey = map[rawWeekday.slice(0, 3)];
    if (!dayKey) return true;

    const intervals = config.days[dayKey];
    if (!intervals || intervals.length === 0) return false;

    for (const it of intervals) {
      const to = it.to === '00:00' ? '24:00' : it.to;
      if (currentTime >= it.from && currentTime < to) {
        return true;
      }
    }
    return false;
  } catch {
    return true;
  }
}
