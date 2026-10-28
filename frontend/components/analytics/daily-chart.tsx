'use client';

import {
  useEffect,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { Table as TableIcon } from 'lucide-react';
import { Card } from '@/components/ui';
import type { AnalyticsDaily } from '@/lib/types';
import { getNiceMaxAndTicks } from './analytics-helpers';

export type ChartMetric = 'messages' | 'tokens' | 'dialogs' | 'functions';

const RU_MONTHS_SHORT = [
  'янв',
  'фев',
  'мар',
  'апр',
  'май',
  'июн',
  'июл',
  'авг',
  'сен',
  'окт',
  'ноя',
  'дек',
];

function formatDayMonthRu(iso: string): string {
  const parts = iso.split('-');
  if (parts.length < 3) return iso;
  const day = parseInt(parts[2], 10);
  const m = parseInt(parts[1], 10) - 1;
  const monthName = RU_MONTHS_SHORT[m] || '';
  return `${day} ${monthName}`;
}

function getBarAriaLabel(
  day: AnalyticsDaily,
  val: number,
  isMessages: boolean,
): string {
  const dateStr = formatDayMonthRu(day.date);
  if (isMessages) {
    return `${dateStr}: ИИ ${day.messagesAi}, оператор ${day.messagesOperator}`;
  }
  return `${dateStr}: ${val}`;
}

export function DailyChart({ daily }: { daily: AnalyticsDaily[] }) {
  const [metric, setMetric] = useState<ChartMetric>('messages');
  const [tableOpen, setTableOpen] = useState(false);
  const [activeIndex, setActiveIndex] = useState<number | null>(null);
  const [focusedIndex, setFocusedIndex] = useState(0);
  const [width, setWidth] = useState(600);

  const containerRef = useRef<HTMLDivElement>(null);
  const barRefs = useRef<(SVGGElement | null)[]>([]);

  useEffect(() => {
    if (!containerRef.current) return;
    const observer = new ResizeObserver(entries => {
      for (const entry of entries) {
        if (entry.contentRect.width > 0) {
          setWidth(entry.contentRect.width);
        }
      }
    });
    observer.observe(containerRef.current);
    return () => observer.disconnect();
  }, []);

  const metrics: { id: ChartMetric; label: string }[] = [
    { id: 'messages', label: 'Сообщения' },
    { id: 'tokens', label: 'Токены' },
    { id: 'dialogs', label: 'Диалоги' },
    { id: 'functions', label: 'Функции' },
  ];

  const currentMetric = metrics.find(m => m.id === metric);
  const currentMetricLabel = currentMetric ? currentMetric.label : 'Сообщения';

  const height = 240;
  const padding = { top: 24, right: 16, bottom: 28, left: 46 };
  const chartWidth = Math.max(0, width - padding.left - padding.right);
  const chartHeight = Math.max(0, height - padding.top - padding.bottom);
  const baselineY = padding.top + chartHeight;

  const N = daily.length;
  const totals = daily.map(d => {
    if (metric === 'messages') return d.messagesAi + d.messagesOperator;
    if (metric === 'tokens') return d.tokens;
    if (metric === 'dialogs') return d.dialogsNew;
    return d.functionCalls;
  });

  const rawMax = Math.max(...totals, 1);
  const { max: niceMax, ticks } = getNiceMaxAndTicks(rawMax);

  const slotWidth = N > 0 ? chartWidth / N : 0;
  const barWidth = Math.max(3, Math.min(slotWidth * 0.72, 28));

  const maxLabels = width < 400 ? 4 : width < 680 ? 6 : 10;
  const labelStep = Math.max(1, Math.ceil(N / maxLabels));

  function handleBarKeyDown(e: KeyboardEvent<SVGGElement>, index: number) {
    if (N === 0) return;
    let next = -1;
    if (e.key === 'ArrowRight') {
      next = index + 1 < N ? index + 1 : 0;
    } else if (e.key === 'ArrowLeft') {
      next = index - 1 >= 0 ? index - 1 : N - 1;
    } else if (e.key === 'Home') {
      next = 0;
    } else if (e.key === 'End') {
      next = N - 1;
    }
    if (next !== -1) {
      e.preventDefault();
      setFocusedIndex(next);
      setActiveIndex(next);
      barRefs.current[next]?.focus();
    }
  }

  const activeDay = activeIndex !== null ? daily[activeIndex] : null;
  const activeDayTotal = activeIndex !== null ? totals[activeIndex] : 0;

  return (
    <Card className="flex flex-col gap-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-sm font-extrabold text-ink">Динамика по дням</h2>

        <div
          role="tablist"
          aria-label="Метрика графика"
          className="inline-flex rounded-control border border-border bg-background p-1"
        >
          {metrics.map(m => (
            <button
              key={m.id}
              type="button"
              role="tab"
              aria-selected={metric === m.id}
              onClick={() => {
                setMetric(m.id);
                setActiveIndex(null);
              }}
              className={
                'rounded-control px-2.5 py-1 text-xs font-bold transition-colors ' +
                (metric === m.id
                  ? 'bg-surface text-ink shadow-sm'
                  : 'text-secondary hover:text-ink')
              }
            >
              {m.label}
            </button>
          ))}
        </div>
      </div>

      {/* Legend above the chart bars */}
      <div className="flex items-center gap-3 text-xs text-secondary">
        {metric === 'messages' ? (
          <>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-accent inline-block" />
              ИИ
            </span>
            <span className="flex items-center gap-1.5">
              <span className="h-2.5 w-2.5 rounded-sm bg-tertiary inline-block" />
              Оператор
            </span>
          </>
        ) : (
          <span className="flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-accent inline-block" />
            {currentMetricLabel}
          </span>
        )}
      </div>

      <div
        ref={containerRef}
        role="group"
        aria-label={`График: ${currentMetricLabel} по дням`}
        className="relative w-full overflow-hidden select-none"
      >
        <svg
          width={width}
          height={height}
          className="overflow-visible block font-sans"
        >
          {/* Grid lines and Y axis ticks */}
          {ticks.map((tickVal, i) => {
            const y = baselineY - (tickVal / niceMax) * chartHeight;
            return (
              <g key={i}>
                <line
                  x1={padding.left}
                  y1={y}
                  x2={width - padding.right}
                  y2={y}
                  className="stroke-border"
                  strokeDasharray={i === 0 ? undefined : '2 3'}
                />
                <text
                  x={padding.left - 6}
                  y={y + 3.5}
                  textAnchor="end"
                  className="fill-secondary text-[10px] font-mono"
                >
                  {tickVal >= 1000
                    ? `${(tickVal / 1000).toFixed(tickVal % 1000 ? 1 : 0)}k`
                    : tickVal}
                </text>
              </g>
            );
          })}

          {/* Bars */}
          {daily.map((day, i) => {
            const centerX = padding.left + (i + 0.5) * slotWidth;
            const barX = centerX - barWidth / 2;
            const isHighlighted = activeIndex === i;

            if (metric === 'messages') {
              const aiH = (day.messagesAi / niceMax) * chartHeight;
              const opH = (day.messagesOperator / niceMax) * chartHeight;
              const hasVal = day.messagesAi > 0 || day.messagesOperator > 0;

              return (
                <g
                  key={day.date}
                  ref={el => {
                    barRefs.current[i] = el;
                  }}
                  tabIndex={focusedIndex === i ? 0 : -1}
                  role="graphics-symbol"
                  aria-label={getBarAriaLabel(day, 0, true)}
                  className="cursor-pointer outline-none focus-visible:outline-none"
                  onKeyDown={e => handleBarKeyDown(e, i)}
                  onMouseEnter={() => setActiveIndex(i)}
                  onMouseLeave={() => setActiveIndex(null)}
                  onFocus={() => {
                    setFocusedIndex(i);
                    setActiveIndex(i);
                  }}
                  onBlur={() => setActiveIndex(null)}
                >
                  <rect
                    x={padding.left + i * slotWidth}
                    y={padding.top}
                    width={slotWidth}
                    height={chartHeight}
                    className="fill-transparent"
                  />
                  {!hasVal && (
                    <rect
                      x={barX}
                      y={baselineY - 2}
                      width={barWidth}
                      height={2}
                      className="fill-border"
                      rx={1}
                    />
                  )}
                  {day.messagesAi > 0 && (
                    <rect
                      x={barX}
                      y={baselineY - aiH}
                      width={barWidth}
                      height={Math.max(2, aiH)}
                      className={
                        isHighlighted
                          ? 'fill-accent-hover'
                          : 'fill-accent'
                      }
                      rx={day.messagesOperator > 0 ? 0 : 2}
                    />
                  )}
                  {day.messagesOperator > 0 && (
                    <rect
                      x={barX}
                      y={baselineY - aiH - opH}
                      width={barWidth}
                      height={Math.max(2, opH)}
                      className={
                        isHighlighted
                          ? 'fill-ink'
                          : 'fill-tertiary'
                      }
                      rx={2}
                    />
                  )}
                </g>
              );
            }

            // Single bar for other metrics
            const val = totals[i];
            const barH = (val / niceMax) * chartHeight;
            const hasVal = val > 0;

            return (
              <g
                key={day.date}
                ref={el => {
                  barRefs.current[i] = el;
                }}
                tabIndex={focusedIndex === i ? 0 : -1}
                role="graphics-symbol"
                aria-label={getBarAriaLabel(day, val, false)}
                className="cursor-pointer outline-none focus-visible:outline-none"
                onKeyDown={e => handleBarKeyDown(e, i)}
                onMouseEnter={() => setActiveIndex(i)}
                onMouseLeave={() => setActiveIndex(null)}
                onFocus={() => {
                  setFocusedIndex(i);
                  setActiveIndex(i);
                }}
                onBlur={() => setActiveIndex(null)}
              >
                <rect
                  x={padding.left + i * slotWidth}
                  y={padding.top}
                  width={slotWidth}
                  height={chartHeight}
                  className="fill-transparent"
                />
                {!hasVal ? (
                  <rect
                    x={barX}
                    y={baselineY - 2}
                    width={barWidth}
                    height={2}
                    className="fill-border"
                    rx={1}
                  />
                ) : (
                  <rect
                    x={barX}
                    y={baselineY - barH}
                    width={barWidth}
                    height={Math.max(2, barH)}
                    className={
                      isHighlighted
                        ? 'fill-accent-hover'
                        : 'fill-accent'
                    }
                    rx={2}
                  />
                )}
              </g>
            );
          })}

          {/* X axis date labels */}
          {daily.map((day, i) => {
            const isLabelVisible =
              i === 0 ||
              i === N - 1 ||
              i % labelStep === 0;

            if (!isLabelVisible) return null;
            const centerX = padding.left + (i + 0.5) * slotWidth;
            const dStr = `${day.date.slice(8, 10)}.${day.date.slice(5, 7)}`;

            return (
              <text
                key={`lbl-${day.date}`}
                x={centerX}
                y={baselineY + 16}
                textAnchor="middle"
                className="fill-secondary text-[10px] font-mono"
              >
                {dStr}
              </text>
            );
          })}
        </svg>

        {/* Floating Tooltip */}
        {activeDay && activeIndex !== null && (
          <div
            className={
              'pointer-events-none absolute z-20 flex flex-col gap-1 ' +
              'rounded-control border border-border bg-ink p-2.5 text-surface ' +
              'shadow-lg text-xs'
            }
            style={{
              left: Math.min(
                Math.max(
                  10,
                  padding.left + (activeIndex + 0.5) * slotWidth - 70,
                ),
                width - 150,
              ),
              top: Math.max(6, padding.top - 10),
            }}
          >
            <span className="font-bold border-b border-border/30 pb-1">
              {formatDayMonthRu(activeDay.date)} ({activeDay.date})
            </span>
            {metric === 'messages' ? (
              <div className="flex flex-col gap-0.5 text-[11px]">
                <div className="flex justify-between gap-3">
                  <span className="text-surface/70">ИИ:</span>
                  <span className="font-mono font-bold">
                    {activeDay.messagesAi.toLocaleString('ru-RU')}
                  </span>
                </div>
                <div className="flex justify-between gap-3">
                  <span className="text-surface/70">Оператор:</span>
                  <span className="font-mono font-bold">
                    {activeDay.messagesOperator.toLocaleString('ru-RU')}
                  </span>
                </div>
                <div className="flex justify-between gap-3 border-t border-border/30 pt-0.5">
                  <span className="text-surface/70">Всего:</span>
                  <span className="font-mono font-bold">
                    {activeDayTotal.toLocaleString('ru-RU')}
                  </span>
                </div>
              </div>
            ) : (
              <div className="flex justify-between gap-3 text-[11px]">
                <span className="text-surface/70">
                  {currentMetricLabel}:
                </span>
                <span className="font-mono font-bold">
                  {activeDayTotal.toLocaleString('ru-RU')}
                </span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Accessible Table Disclosure */}
      <div className="border-t border-border pt-3">
        <button
          type="button"
          onClick={() => setTableOpen(!tableOpen)}
          aria-expanded={tableOpen}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-accent hover:underline"
        >
          <TableIcon size={14} aria-hidden="true" />
          {tableOpen ? 'Скрыть таблицу данных' : 'Показать таблицей'}
        </button>

        {tableOpen && (
          <div className="mt-3 overflow-x-auto max-w-full rounded-control border border-border">
            <table className="w-full text-left font-mono text-xs">
              <thead className="bg-background text-secondary border-b border-border">
                <tr>
                  <th className="px-3 py-2">Дата</th>
                  <th className="px-3 py-2 text-right">Диалоги</th>
                  <th className="px-3 py-2 text-right">Входящие</th>
                  <th className="px-3 py-2 text-right">Ответы ИИ</th>
                  <th className="px-3 py-2 text-right">Ответы оператора</th>
                  <th className="px-3 py-2 text-right">Токены</th>
                  <th className="px-3 py-2 text-right">Функции</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {daily.map(d => (
                  <tr key={d.date} className="hover:bg-background/60">
                    <td className="px-3 py-1.5 font-bold text-ink">
                      {d.date}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.dialogsNew.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.messagesInbound.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.messagesAi.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.messagesOperator.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.tokens.toLocaleString('ru-RU')}
                    </td>
                    <td className="px-3 py-1.5 text-right">
                      {d.functionCalls.toLocaleString('ru-RU')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </Card>
  );
}
