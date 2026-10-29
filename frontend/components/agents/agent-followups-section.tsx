'use client';

import { Plus, Trash2 } from 'lucide-react';
import { Button, Input, Select, Switch, Textarea } from '@/components/ui';
import type { AgentFollowUpConfig, FollowUpStep } from '@/lib/types';

interface AgentFollowupsSectionProps {
  value: AgentFollowUpConfig;
  onChange: (value: AgentFollowUpConfig) => void;
  isCopilot?: boolean;
  disabled?: boolean;
  error?: string;
}

const VARIABLES = ['client_name', 'client_phone'];

type TimeUnit = 'minutes' | 'hours' | 'days';

function minutesToUnitAndValue(totalMinutes: number): {
  unit: TimeUnit;
  value: number;
} {
  if (totalMinutes % 1440 === 0 && totalMinutes >= 1440) {
    return { unit: 'days', value: totalMinutes / 1440 };
  }
  if (totalMinutes % 60 === 0 && totalMinutes >= 60) {
    return { unit: 'hours', value: totalMinutes / 60 };
  }
  return { unit: 'minutes', value: totalMinutes };
}

function unitAndValueToMinutes(value: number, unit: TimeUnit): number {
  if (unit === 'days') return value * 1440;
  if (unit === 'hours') return value * 60;
  return value;
}

export function AgentFollowupsSection({
  value,
  onChange,
  isCopilot = false,
  disabled = false,
  error,
}: AgentFollowupsSectionProps) {
  function handleToggleEnabled(enabled: boolean) {
    onChange({
      ...value,
      enabled,
      steps:
        enabled && value.steps.length === 0
          ? [{ delayMinutes: 60, mode: 'template', text: '' }]
          : value.steps,
    });
  }

  function handleAddStep() {
    if (value.steps.length >= 3) return;
    const last = value.steps[value.steps.length - 1];
    const nextDelay = last ? last.delayMinutes * 2 : 60;
    onChange({
      ...value,
      steps: [
        ...value.steps,
        {
          delayMinutes: Math.min(nextDelay, 10080),
          mode: 'template',
          text: '',
        },
      ],
    });
  }

  function handleRemoveStep(index: number) {
    const nextSteps = value.steps.filter((_, i) => i !== index);
    onChange({ ...value, steps: nextSteps });
  }

  function handleStepChange(index: number, patch: Partial<FollowUpStep>) {
    const nextSteps = value.steps.map((st, i) =>
      i === index ? { ...st, ...patch } : st,
    );
    onChange({ ...value, steps: nextSteps });
  }

  function handleDelayChange(
    index: number,
    rawValue: number,
    rawUnit: TimeUnit,
  ) {
    const num = Number.isNaN(rawValue) || rawValue < 1 ? 1 : rawValue;
    const delayMinutes = Math.min(
      10080,
      Math.max(1, unitAndValueToMinutes(num, rawUnit)),
    );
    handleStepChange(index, { delayMinutes });
  }

  return (
    <section className="flex flex-col gap-4 rounded-panel border border-border bg-surface p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-ink">Дожимы</h2>
          <p className="text-xs text-secondary">
            {'Если клиент замолчал после ответа агента, '}
            {'агент напомнит о себе'}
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
            aria-label="Включить дожимы"
          />
        </div>
      </div>

      {isCopilot && (
        <div className="rounded-control bg-warning p-3 text-xs text-warning-ink">
          В режиме копилота дожимы не отправляются
        </div>
      )}

      {value.enabled && (
        <div className="flex flex-col gap-4 pt-1">
          {value.steps.map((step, index) => {
            const { unit, value: unitVal } = minutesToUnitAndValue(
              step.delayMinutes,
            );
            return (
              <div
                key={index}
                className="flex flex-col gap-3 rounded-control border border-border bg-background p-4"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">
                    Шаг {index + 1}
                  </span>
                  {value.steps.length > 1 && (
                    <button
                      type="button"
                      onClick={() => handleRemoveStep(index)}
                      disabled={disabled}
                      className="p-1 text-secondary hover:text-error-ink"
                      aria-label={`Удалить шаг ${index + 1}`}
                    >
                      <Trash2 size={14} aria-hidden="true" />
                    </button>
                  )}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-secondary">
                    Через
                    <div className="mt-1 flex items-center gap-2">
                      <Input
                        type="number"
                        min="1"
                        max="10080"
                        value={unitVal}
                        onChange={e =>
                          handleDelayChange(
                            index,
                            e.target.valueAsNumber,
                            unit,
                          )
                        }
                        disabled={disabled}
                        className="w-24 text-xs"
                      />
                      <Select
                        value={unit}
                        onChange={e =>
                          handleDelayChange(
                            index,
                            unitVal,
                            e.target.value as TimeUnit,
                          )
                        }
                        disabled={disabled}
                        className="text-xs"
                      >
                        <option value="minutes">минут</option>
                        <option value="hours">часов</option>
                        <option value="days">дней</option>
                      </Select>
                    </div>
                  </label>

                  <label className="text-xs font-semibold text-secondary">
                    Режим
                    <Select
                      value={step.mode}
                      onChange={e =>
                        handleStepChange(index, {
                          mode: e.target.value as 'ai' | 'template',
                        })
                      }
                      disabled={disabled}
                      className="mt-1 text-xs"
                    >
                      <option value="template">Текст сообщения</option>
                      <option value="ai">ИИ по инструкции</option>
                    </Select>
                  </label>
                </div>

                <div className="flex flex-col gap-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor={`step-text-${index}`}
                      className="text-xs font-semibold text-secondary"
                    >
                      {step.mode === 'template'
                        ? 'Текст дожима'
                        : 'Инструкция модели'}
                    </label>
                    <span className="text-xs text-tertiary">
                      {step.text.length} / 1000
                    </span>
                  </div>

                  {step.mode === 'template' && (
                    <div className="flex flex-wrap gap-1.5 pb-1">
                      {VARIABLES.map(v => (
                        <button
                          key={v}
                          type="button"
                          disabled={disabled}
                          onClick={() =>
                            handleStepChange(index, {
                              text: `${step.text}{{${v}}}`,
                            })
                          }
                          className={
                            'rounded border border-field bg-surface px-1.5 py-0.5 ' +
                            'font-mono text-[11px] text-secondary hover:text-ink'
                          }
                        >
                          {`{{${v}}}`}
                        </button>
                      ))}
                    </div>
                  )}

                  <Textarea
                    id={`step-text-${index}`}
                    rows={2}
                    maxLength={1000}
                    value={step.text}
                    onChange={e =>
                      handleStepChange(index, {
                        text: e.target.value.slice(0, 1000),
                      })
                    }
                    placeholder={
                      step.mode === 'template'
                        ? 'Здравствуйте! Удалось ознакомиться?'
                        : 'Например: напомни про скидку 10% до конца недели'
                    }
                    disabled={disabled}
                  />
                </div>
              </div>
            );
          })}

          {error && (
            <span role="alert" className="text-xs text-error-ink">
              {error}
            </span>
          )}

          {value.steps.length < 3 && (
            <Button
              type="button"
              variant="ghost"
              className="self-start text-xs"
              onClick={handleAddStep}
              disabled={disabled}
            >
              <Plus size={14} className="mr-1" aria-hidden="true" />
              Добавить шаг
            </Button>
          )}
        </div>
      )}
    </section>
  );
}
