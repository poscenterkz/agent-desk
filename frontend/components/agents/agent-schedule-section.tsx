'use client';

import { useMemo } from 'react';
import { Copy, Plus, Trash2 } from 'lucide-react';
import { Button, Switch, Textarea } from '@/components/ui';
import { DAYS_OF_WEEK, isCurrentlyWorking, validateIntervals } from '@/lib/schedule';
import type { AgentScheduleConfig, DayOfWeek, OffHoursMode, TimeInterval } from '@/lib/types';

interface AgentScheduleSectionProps {
  value: AgentScheduleConfig;
  onChange: (value: AgentScheduleConfig) => void;
  timezone?: string;
  disabled?: boolean;
}

const OFF_HOURS_OPTIONS: {
  value: OffHoursMode;
  label: string;
  description: string;
}[] = [
  {
    value: 'silent',
    label: 'Молчать',
    description: 'Вне расписания ИИ не отвечает на сообщения клиента',
  },
  {
    value: 'message',
    label: 'Отправить сообщение',
    description:
      'Один раз отправляет автоответ ' +
      'и не ведёт диалог до начала работы',
  },
  {
    value: 'reply',
    label: 'Отвечать как обычно',
    description:
      'ИИ отвечает клиентам в любое время, ' +
      'расписание учитывается только для дожимов',
  },
];

export function AgentScheduleSection({
  value,
  onChange,
  timezone = 'Europe/Moscow',
  disabled = false,
}: AgentScheduleSectionProps) {
  const isWorkingNow = useMemo(
    () => isCurrentlyWorking(value, timezone),
    [value, timezone],
  );

  function handleToggleEnabled(enabled: boolean) {
    onChange({
      ...value,
      enabled,
      days: enabled && Object.keys(value.days).length === 0
        ? {
            mon: [{ from: '09:00', to: '18:00' }],
            tue: [{ from: '09:00', to: '18:00' }],
            wed: [{ from: '09:00', to: '18:00' }],
            thu: [{ from: '09:00', to: '18:00' }],
            fri: [{ from: '09:00', to: '18:00' }],
          }
        : value.days,
    });
  }

  function handleToggleDay(day: DayOfWeek, isDayEnabled: boolean) {
    const nextDays = { ...value.days };
    if (isDayEnabled) {
      nextDays[day] = [{ from: '09:00', to: '18:00' }];
    } else {
      delete nextDays[day];
    }
    onChange({ ...value, days: nextDays });
  }

  function handleIntervalChange(
    day: DayOfWeek,
    index: number,
    field: 'from' | 'to',
    val: string,
  ) {
    const current = value.days[day] || [];
    const nextIntervals = current.map((it, i) =>
      i === index ? { ...it, [field]: val } : it,
    );
    onChange({
      ...value,
      days: { ...value.days, [day]: nextIntervals },
    });
  }

  function handleAddInterval(day: DayOfWeek) {
    const current = value.days[day] || [];
    if (current.length >= 3) return;
    const last = current[current.length - 1];
    const newFrom = last ? (last.to < '23:00' ? last.to : '19:00') : '09:00';
    const newTo = last ? '21:00' : '18:00';
    onChange({
      ...value,
      days: {
        ...value.days,
        [day]: [...current, { from: newFrom, to: newTo }],
      },
    });
  }

  function handleRemoveInterval(day: DayOfWeek, index: number) {
    const current = value.days[day] || [];
    const nextIntervals = current.filter((_, i) => i !== index);
    const nextDays = { ...value.days };
    if (nextIntervals.length === 0) {
      delete nextDays[day];
    } else {
      nextDays[day] = nextIntervals;
    }
    onChange({ ...value, days: nextDays });
  }

  function handleCopyMondayToWeekdays() {
    const monIntervals = value.days.mon || [];
    const copy = JSON.parse(JSON.stringify(monIntervals)) as TimeInterval[];
    onChange({
      ...value,
      days: {
        ...value.days,
        tue: copy,
        wed: copy,
        thu: copy,
        fri: copy,
      },
    });
  }

  return (
    <section className="flex flex-col gap-4 rounded-panel border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-ink">Расписание работы</h2>
          <p className="text-xs text-secondary">
            Определяет часы, когда агент ведёт диалоги с клиентами
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-xs text-secondary">
            {value.enabled ? 'Включено' : 'Выключено'}
          </span>
          <Switch
            pressed={value.enabled}
            onPressedChange={handleToggleEnabled}
            disabled={disabled}
            aria-label="Включить расписание работы"
          />
        </div>
      </div>

      {value.enabled && (
        <div className="flex flex-col gap-5 pt-2">
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-control bg-background p-3">
            <span className="text-xs text-secondary">
              Сейчас у агента:{' '}
              <strong
                className={isWorkingNow ? 'text-accent font-semibold' : 'text-secondary font-semibold'}
              >
                {isWorkingNow ? 'рабочее время' : 'нерабочее время'}
              </strong>{' '}
              ({timezone})
            </span>
            <Button
              type="button"
              variant="ghost"
              className="text-xs"
              onClick={handleCopyMondayToWeekdays}
              disabled={disabled}
            >
              <Copy size={13} className="mr-1.5" aria-hidden="true" />
              Скопировать понедельник на будни
            </Button>
          </div>

          <div className="flex flex-col divide-y divide-border/60">
            {DAYS_OF_WEEK.map(day => {
              const intervals = value.days[day.key] || [];
              const isWorkingDay = intervals.length > 0;
              const error = isWorkingDay ? validateIntervals(intervals) : null;

              return (
                <div
                  key={day.key}
                  className="flex flex-col gap-2 py-3 first:pt-0 last:pb-0"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-[130px] items-center gap-2">
                      <label className="flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
                        <input
                          type="checkbox"
                          checked={isWorkingDay}
                          onChange={e => handleToggleDay(day.key, e.target.checked)}
                          disabled={disabled}
                          className="h-4 w-4 rounded border-field text-accent accent-accent focus:ring-accent"
                        />
                        <span>{day.label}</span>
                      </label>
                    </div>

                    <div className="flex flex-1 flex-wrap items-center gap-2">
                      {!isWorkingDay ? (
                        <span className="text-xs text-tertiary">Выходной</span>
                      ) : (
                        <div className="flex flex-wrap items-center gap-2">
                          {intervals.map((it, idx) => (
                            <div
                              key={idx}
                              className={
                                'flex items-center gap-1 rounded-control ' +
                                'border border-field bg-background p-1 text-xs'
                              }
                            >
                              <span className="text-[11px] text-secondary pl-1">с</span>
                              <input
                                type="time"
                                value={it.from}
                                onChange={e =>
                                  handleIntervalChange(day.key, idx, 'from', e.target.value)
                                }
                                disabled={disabled}
                                className="bg-transparent text-xs font-mono text-ink focus:outline-none"
                                aria-label={`${day.label} интервал ${idx + 1} с`}
                              />
                              <span className="text-[11px] text-secondary">до</span>
                              <input
                                type="time"
                                value={it.to}
                                onChange={e =>
                                  handleIntervalChange(day.key, idx, 'to', e.target.value)
                                }
                                disabled={disabled}
                                className="bg-transparent text-xs font-mono text-ink focus:outline-none"
                                aria-label={`${day.label} интервал ${idx + 1} до`}
                              />
                              {intervals.length > 1 && (
                                <button
                                  type="button"
                                  onClick={() => handleRemoveInterval(day.key, idx)}
                                  disabled={disabled}
                                  className="p-1 text-secondary hover:text-error-ink"
                                  aria-label={`Удалить интервал ${idx + 1} для ${day.label}`}
                                >
                                  <Trash2 size={13} aria-hidden="true" />
                                </button>
                              )}
                            </div>
                          ))}

                          {intervals.length < 3 && (
                            <Button
                              type="button"
                              variant="ghost"
                              className="h-8 px-2 text-xs"
                              onClick={() => handleAddInterval(day.key)}
                              disabled={disabled}
                            >
                              <Plus size={13} className="mr-1" aria-hidden="true" />
                              интервал
                            </Button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {error && (
                    <span className="text-xs text-error-ink pl-6">{error}</span>
                  )}
                </div>
              );
            })}
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wider text-secondary">
              Вне рабочего времени
            </h3>
            <div
              role="radiogroup"
              aria-label="Режим работы вне расписания"
              className="grid gap-2"
            >
              {OFF_HOURS_OPTIONS.map(opt => {
                const isSelected = value.offHoursMode === opt.value;
                return (
                  <label
                    key={opt.value}
                    className={
                      'flex cursor-pointer items-start gap-3 rounded-control border p-3 transition-colors ' +
                      (isSelected
                        ? 'border-ink bg-surface shadow-sm'
                        : 'border-border bg-background hover:border-field')
                    }
                  >
                    <input
                      type="radio"
                      name="offHoursMode"
                      value={opt.value}
                      checked={isSelected}
                      onChange={() =>
                        onChange({ ...value, offHoursMode: opt.value })
                      }
                      disabled={disabled}
                      className="mt-0.5 h-4 w-4 text-accent accent-accent focus:ring-accent"
                    />
                    <div className="flex flex-col gap-0.5">
                      <span className="text-xs font-semibold text-ink">
                        {opt.label}
                      </span>
                      <span className="text-xs text-secondary">
                        {opt.description}
                      </span>
                    </div>
                  </label>
                );
              })}
            </div>

            {value.offHoursMode === 'message' && (
              <div className="flex flex-col gap-1.5 pt-2">
                <div className="flex items-center justify-between">
                  <label
                    htmlFor="off-hours-message"
                    className="text-xs font-semibold text-secondary"
                  >
                    Сообщение клиенту в нерабочее время
                  </label>
                  <span className="text-xs text-tertiary">
                    {value.offHoursMessage.length} / 500
                  </span>
                </div>
                <Textarea
                  id="off-hours-message"
                  rows={3}
                  maxLength={500}
                  value={value.offHoursMessage}
                  onChange={e =>
                    onChange({
                      ...value,
                      offHoursMessage: e.target.value.slice(0, 500),
                    })
                  }
                  placeholder={
                    'Здравствуйте! Сейчас мы не работаем. ' +
                    'Ответим вам в рабочее время с 9:00.'
                  }
                  disabled={disabled}
                  required
                />
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
