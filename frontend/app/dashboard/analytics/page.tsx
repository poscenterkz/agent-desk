'use client';

import {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, buttonClasses } from '@/components/ui';
import { AgentsTable } from '@/components/analytics/agents-table';
import { AnalyticsFilters } from '@/components/analytics/analytics-filters';
import {
  downloadDailyCsv,
  formatDateIso,
  getDateRange,
} from '@/components/analytics/analytics-helpers';
import { AnalyticsSkeleton } from '@/components/analytics/analytics-skeleton';
import { DailyChart } from '@/components/analytics/daily-chart';
import { FunctionsTable } from '@/components/analytics/functions-table';
import { KpiCards } from '@/components/analytics/kpi-cards';
import { PausedCard } from '@/components/analytics/paused-card';
import { api } from '@/lib/api';
import type { Agent, AnalyticsSummary } from '@/lib/types';

function AnalyticsScreen() {
  const router = useRouter();
  const search = useSearchParams();

  const periodParam = search.get('period');
  const fromParam = search.get('from');
  const toParam = search.get('to');
  const agentIdParam = search.get('agentId') || '';

  const initialPeriod: '7' | '30' | '90' | 'custom' =
    periodParam === '7' ||
    periodParam === '30' ||
    periodParam === '90' ||
    periodParam === 'custom'
      ? periodParam
      : '30';

  const [period, setPeriod] = useState<'7' | '30' | '90' | 'custom'>(
    initialPeriod,
  );
  const [customFrom, setCustomFrom] = useState(
    fromParam || getDateRange('30').from,
  );
  const [customTo, setCustomTo] = useState(
    toParam || getDateRange('30').to,
  );
  const [selectedAgentId, setSelectedAgentId] = useState(agentIdParam);

  const [agents, setAgents] = useState<Agent[]>([]);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [dateError, setDateError] = useState('');
  const requestIdRef = useRef(0);

  // Update query params in URL
  const updateUrl = useCallback(
    (
      nextPeriod: '7' | '30' | '90' | 'custom',
      from: string,
      to: string,
      agentId: string,
    ) => {
      const params = new URLSearchParams();
      params.set('period', nextPeriod);
      if (nextPeriod === 'custom') {
        params.set('from', from);
        params.set('to', to);
      }
      if (agentId) {
        params.set('agentId', agentId);
      }
      const qs = params.toString();
      router.replace(qs ? `/dashboard/analytics?${qs}` : '/dashboard/analytics', {
        scroll: false,
      });
    },
    [router],
  );

  // Load agents on mount
  useEffect(() => {
    let cancelled = false;
    api.agents()
      .then(list => {
        if (!cancelled) setAgents(list);
      })
      .catch(() => {
        if (!cancelled) setAgents([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  // Compute active date range
  let from = customFrom;
  let to = customTo;
  if (period !== 'custom') {
    const range = getDateRange(period);
    from = range.from;
    to = range.to;
  }

  // Validate custom date range
  function validateDates(f: string, t: string): boolean {
    if (!f || !t) {
      setDateError('Укажите обе даты');
      return false;
    }
    const fromTime = new Date(f).getTime();
    const toTime = new Date(t).getTime();
    if (fromTime > toTime) {
      setDateError('Начальная дата не может быть позже конечной');
      return false;
    }
    const days = Math.round((toTime - fromTime) / 86400000) + 1;
    if (days > 92) {
      setDateError('Период не должен превышать 92 дня');
      return false;
    }
    setDateError('');
    return true;
  }

  // Fetch summary data
  const loadSummary = useCallback(async () => {
    if (period === 'custom' && !validateDates(from, to)) {
      return;
    }
    const currentReq = ++requestIdRef.current;
    setLoading(true);
    setError('');
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    try {
      const res = await api.analyticsSummary({
        from,
        to,
        agentId: selectedAgentId || undefined,
        tz,
      });
      if (currentReq !== requestIdRef.current) return;
      setSummary(res);
    } catch (err) {
      if (currentReq !== requestIdRef.current) return;
      setError(
        err instanceof Error
          ? err.message
          : 'Не удалось загрузить аналитику',
      );
    } finally {
      if (currentReq === requestIdRef.current) {
        setLoading(false);
      }
    }
  }, [from, to, period, selectedAgentId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  function handlePeriodChange(nextPeriod: '7' | '30' | '90' | 'custom') {
    setPeriod(nextPeriod);
    let nextFrom = customFrom;
    let nextTo = customTo;
    if (nextPeriod !== 'custom') {
      const range = getDateRange(nextPeriod);
      nextFrom = range.from;
      nextTo = range.to;
    }
    updateUrl(nextPeriod, nextFrom, nextTo, selectedAgentId);
  }

  function handleCustomDatesChange(nextFrom: string, nextTo: string) {
    setCustomFrom(nextFrom);
    setCustomTo(nextTo);
    validateDates(nextFrom, nextTo);
    updateUrl('custom', nextFrom, nextTo, selectedAgentId);
  }

  function handleAgentChange(agentId: string) {
    setSelectedAgentId(agentId);
    updateUrl(period, from, to, agentId);
  }

  function handleDownloadCsv() {
    if (!summary || !summary.daily.length) return;
    downloadDailyCsv(summary.daily, from, to);
  }

  const isEmpty =
    summary &&
    summary.totals.dialogsNew === 0 &&
    summary.totals.messagesInbound === 0 &&
    summary.totals.messagesAi === 0 &&
    summary.totals.functionCalls === 0;

  return (
    <div className="mx-auto max-w-[1240px] px-4 py-8 md:px-10 md:pb-12 flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[28px] font-extrabold tracking-tight text-ink">
            Аналитика
          </h1>
          <p className="mt-1 text-xs text-secondary">
            {from} — {to} ({period === 'custom' ? 'произвольный период' : `${period} дн.`})
          </p>
        </div>
      </header>

      <AnalyticsFilters
        period={period}
        customFrom={customFrom}
        customTo={customTo}
        selectedAgentId={selectedAgentId}
        agents={agents}
        dateError={dateError}
        disabled={loading}
        onPeriodChange={handlePeriodChange}
        onCustomDatesChange={handleCustomDatesChange}
        onAgentChange={handleAgentChange}
        onDownloadCsv={handleDownloadCsv}
      />

      {error ? (
        <div
          role="alert"
          className="rounded-card border border-border bg-surface p-5"
        >
          <p className="text-sm text-error-ink">{error}</p>
          <Button
            variant="ghost"
            className="mt-3"
            onClick={() => void loadSummary()}
          >
            Повторить
          </Button>
        </div>
      ) : loading ? (
        <AnalyticsSkeleton />
      ) : !summary || isEmpty ? (
        <div className="rounded-card border border-border bg-surface p-8 text-center sm:p-12">
          <h2 className="text-lg font-extrabold text-ink">
            За выбранный период нет данных
          </h2>
          <p className="mx-auto mb-6 mt-2 max-w-md text-sm text-secondary leading-relaxed">
            В выбранном интервале диалогов и сообщений пока не было.
            Вы можете протестировать работу агента в симуляторе.
          </p>
          <Link
            href="/dashboard/simulator"
            className={buttonClasses('primary')}
          >
            Перейти в симулятор
          </Link>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          <KpiCards totals={summary.totals} />
          <DailyChart daily={summary.daily} />
          <div className="grid grid-cols-1 gap-6">
            <AgentsTable byAgent={summary.byAgent} />
            <FunctionsTable functions={summary.functions} />
            <PausedCard pausedNow={summary.totals.pausedNow} />
          </div>
        </div>
      )}
    </div>
  );
}

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <AnalyticsScreen />
    </Suspense>
  );
}
