import type { AnalyticsDaily } from '@/lib/types';

export function formatTokensDisplay(n: number): string {
  if (n >= 1_000_000) {
    const millions = (n / 1_000_000).toLocaleString('ru-RU', {
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
    return `${millions} млн`;
  }
  return n.toLocaleString('ru-RU');
}

export function formatDateIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getDateRange(period: '7' | '30' | '90'): {
  from: string;
  to: string;
} {
  const now = new Date();
  const to = formatDateIso(now);
  const days = period === '7' ? 7 : period === '30' ? 30 : 90;
  const fromDate = new Date(now.getTime() - (days - 1) * 86400000);
  const from = formatDateIso(fromDate);
  return { from, to };
}

export function downloadDailyCsv(
  daily: AnalyticsDaily[],
  from: string,
  to: string,
) {
  const headers = [
    'Дата',
    'Новые диалоги',
    'Входящие сообщения',
    'Ответы ИИ',
    'Ответы оператора',
    'Токены',
    'Вызовы функций',
  ];
  const rows = daily.map(d => [
    d.date,
    d.dialogsNew,
    d.messagesInbound,
    d.messagesAi,
    d.messagesOperator,
    d.tokens,
    d.functionCalls,
  ]);
  const csvContent =
    '\uFEFF' +
    [headers.join(';'), ...rows.map(r => r.join(';'))].join('\r\n');
  const blob = new Blob([csvContent], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `analytics_${from}_${to}.csv`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function getNiceMaxAndTicks(maxVal: number): {
  max: number;
  ticks: number[];
} {
  if (maxVal <= 4) {
    const max = Math.max(1, maxVal);
    const ticks = Array.from({ length: max + 1 }, (_, i) => i);
    return { max, ticks };
  }
  const power = Math.pow(10, Math.floor(Math.log10(maxVal)));
  const fraction = maxVal / power;
  let niceFraction = 10;
  if (fraction <= 1.5) niceFraction = 1.5;
  else if (fraction <= 2) niceFraction = 2;
  else if (fraction <= 3) niceFraction = 3;
  else if (fraction <= 5) niceFraction = 5;
  else if (fraction <= 8) niceFraction = 8;

  const max = Math.ceil(niceFraction * power);
  const step = max / 3;
  const ticks = [
    0,
    Math.round(step),
    Math.round(step * 2),
    max,
  ];
  return { max, ticks };
}
