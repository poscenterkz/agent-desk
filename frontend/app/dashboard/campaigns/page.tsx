'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Plus, SendHorizontal } from 'lucide-react';
import { Badge, Button } from '@/components/ui';
import { api } from '@/lib/api';
import {
  CAMPAIGN_STATUS_LABELS,
  CAMPAIGN_STATUS_TONES,
} from '@/lib/campaign-format';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type { CampaignSummary } from '@/lib/types';

export default function CampaignsPage() {
  const { isOperator } = useCurrentRole();
  const [campaigns, setCampaigns] = useState<CampaignSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  async function loadCampaigns() {
    setLoading(true);
    setError('');
    try {
      const data = await api.campaigns();
      setCampaigns(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Не удалось загрузить рассылки',
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadCampaigns();
  }, []);

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            Рассылки
          </h1>
          <p className="mt-1 text-sm text-secondary">
            Массовая отправка сообщений клиентам по базе номеров
          </p>
        </div>
        {!isOperator && (
          <Link href="/dashboard/campaigns/new">
            <Button type="button">
              <Plus size={16} className="mr-1.5" aria-hidden="true" />
              Новая рассылка
            </Button>
          </Link>
        )}
      </header>

      {loading ? (
        <div className="flex flex-1 items-center justify-center p-8 text-sm text-secondary">
          Загрузка рассылок…
        </div>
      ) : error ? (
        <div role="alert" className="rounded-control bg-error p-4 text-sm text-error-ink">
          <p className="font-semibold">Ошибка загрузки</p>
          <p className="mt-1">{error}</p>
          <Button
            type="button"
            variant="ghost"
            className="mt-3 text-xs"
            onClick={() => void loadCampaigns()}
          >
            Повторить
          </Button>
        </div>
      ) : campaigns.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-panel border border-dashed border-border p-8 text-center sm:p-12">
          <div className="flex h-12 w-12 items-center justify-center rounded-full bg-accent-soft text-accent">
            <SendHorizontal size={24} aria-hidden="true" />
          </div>
          <h2 className="mt-4 text-base font-bold text-ink">
            У вас пока нет рассылок
          </h2>
          <p className="mt-1 max-w-sm text-xs text-secondary">
            Создайте рассылку, загрузите базу контактов в формате CSV,
            настройте шаблон и запустите отправку клиентам.
          </p>
          {!isOperator && (
            <Link href="/dashboard/campaigns/new" className="mt-4">
              <Button type="button">
                <Plus size={16} className="mr-1.5" aria-hidden="true" />
                Создать рассылку
              </Button>
            </Link>
          )}
        </div>
      ) : (
        <div className="grid gap-4">
          {campaigns.map(c => {
            const isDraft = c.status === 'DRAFT';
            const linkHref = isDraft
              ? `/dashboard/campaigns/new?id=${encodeURIComponent(c.id)}`
              : `/dashboard/campaigns/${encodeURIComponent(c.id)}`;
            const stats = c.stats || {
              total: 0,
              pending: 0,
              sent: 0,
              failed: 0,
              skipped: 0,
              replied: 0,
            };
            const delivered = stats.sent + stats.replied;
            const processed = delivered + stats.failed + stats.skipped;
            const progressPct =
              stats.total > 0
                ? Math.min(100, Math.round((processed / stats.total) * 100))
                : 0;

            const createdDate = new Date(c.createdAt).toLocaleDateString(
              'ru-RU',
              { day: 'numeric', month: 'short' },
            );

            return (
              <article
                key={c.id}
                className="flex flex-col gap-4 rounded-panel border border-border bg-surface p-5 shadow-card transition-shadow hover:shadow-card-hover"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <Link
                      href={linkHref}
                      className="text-base font-bold text-ink hover:text-accent hover:underline"
                    >
                      {c.name}
                    </Link>
                    <p className="mt-0.5 text-xs text-secondary">
                      Агент: <span className="font-semibold">{c.agent.name}</span> ·
                      Создана: {createdDate}
                    </p>
                  </div>
                  <Badge tone={CAMPAIGN_STATUS_TONES[c.status]}>
                    {CAMPAIGN_STATUS_LABELS[c.status] || c.status}
                  </Badge>
                </div>

                <div className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center justify-between text-xs text-secondary">
                    <span>
                      {isDraft ? (
                        `Получателей в черновике: ${stats.total}`
                      ) : (
                        `Отправлено ${delivered.toLocaleString('ru-RU')} ` +
                        `из ${stats.total.toLocaleString('ru-RU')}`
                      )}
                    </span>
                    <span>
                      Ответили: <strong className="text-ink">{stats.replied}</strong>
                    </span>
                  </div>

                  {!isDraft && (
                    <div
                      role="progressbar"
                      aria-valuenow={progressPct}
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-label={`Прогресс отправки ${progressPct}%`}
                      className="h-2 w-full overflow-hidden rounded-full bg-background"
                    >
                      <div
                        className="h-full bg-accent transition-all duration-300"
                        style={{ width: `${progressPct}%` }}
                      />
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between border-t border-border pt-3 text-xs text-tertiary">
                  <span>Темп: {c.ratePerMinute} сообщ./мин</span>
                  <Link
                    href={linkHref}
                    className="font-semibold text-accent hover:underline"
                  >
                    {isDraft ? 'Продолжить настройку →' : 'Подробнее →'}
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
