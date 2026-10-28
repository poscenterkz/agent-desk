'use client';

import { Download } from 'lucide-react';
import { Button, Input, Select } from '@/components/ui';
import type { Agent } from '@/lib/types';

export interface AnalyticsFiltersProps {
  period: '7' | '30' | '90' | 'custom';
  customFrom: string;
  customTo: string;
  selectedAgentId: string;
  agents: Agent[];
  dateError?: string;
  disabled?: boolean;
  onPeriodChange: (period: '7' | '30' | '90' | 'custom') => void;
  onCustomDatesChange: (from: string, to: string) => void;
  onAgentChange: (agentId: string) => void;
  onDownloadCsv: () => void;
}

export function AnalyticsFilters({
  period,
  customFrom,
  customTo,
  selectedAgentId,
  agents,
  dateError,
  disabled,
  onPeriodChange,
  onCustomDatesChange,
  onAgentChange,
  onDownloadCsv,
}: AnalyticsFiltersProps) {
  const periods: { id: '7' | '30' | '90' | 'custom'; label: string }[] = [
    { id: '7', label: '7 дней' },
    { id: '30', label: '30 дней' },
    { id: '90', label: '90 дней' },
    { id: 'custom', label: 'Свой' },
  ];

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <div
            role="group"
            aria-label="Период аналитики"
            className="inline-flex rounded-control border border-border bg-surface p-1"
          >
            {periods.map(p => {
              const active = period === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onPeriodChange(p.id)}
                  className={
                    'rounded-control px-3 py-1.5 text-xs font-bold transition-colors ' +
                    (active
                      ? 'bg-accent text-white shadow-sm'
                      : 'text-secondary hover:text-ink hover:bg-background')
                  }
                >
                  {p.label}
                </button>
              );
            })}
          </div>

          <div className="w-48">
            <Select
              value={selectedAgentId}
              onChange={e => onAgentChange(e.target.value)}
              aria-label="Выбор агента"
              disabled={disabled}
            >
              <option value="">Все агенты</option>
              {agents.map(a => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </div>
        </div>

        <div>
          <Button
            type="button"
            variant="ghost"
            onClick={onDownloadCsv}
            disabled={disabled}
            className="text-xs"
          >
            <Download size={14} aria-hidden="true" />
            Скачать CSV
          </Button>
        </div>
      </div>

      {period === 'custom' && (
        <div className="flex flex-col gap-1.5 rounded-card border border-border bg-surface p-3.5">
          <div className="flex flex-wrap items-center gap-3">
            <label className="flex items-center gap-2 text-xs font-semibold text-tertiary">
              <span>С:</span>
              <Input
                type="date"
                value={customFrom}
                onChange={e => onCustomDatesChange(e.target.value, customTo)}
                className="font-mono text-xs max-w-[160px]"
                disabled={disabled}
                aria-invalid={Boolean(dateError)}
              />
            </label>

            <label className="flex items-center gap-2 text-xs font-semibold text-tertiary">
              <span>По:</span>
              <Input
                type="date"
                value={customTo}
                onChange={e => onCustomDatesChange(customFrom, e.target.value)}
                className="font-mono text-xs max-w-[160px]"
                disabled={disabled}
                aria-invalid={Boolean(dateError)}
              />
            </label>
          </div>

          {dateError && (
            <span role="alert" className="text-xs text-error-ink">
              {dateError}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
