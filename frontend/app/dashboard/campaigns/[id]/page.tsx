'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Pause, Play, XCircle } from 'lucide-react';
import { Badge, Button, ConfirmDialog, Select } from '@/components/ui';
import { api } from '@/lib/api';
import {
  CAMPAIGN_STATUS_LABELS,
  CAMPAIGN_STATUS_TONES,
  RECIPIENT_STATUS_LABELS,
  RECIPIENT_STATUS_TONES,
} from '@/lib/campaign-format';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type {
  Campaign,
  CampaignRecipient,
  CampaignRecipientStatus,
} from '@/lib/types';

export default function CampaignDetailsPage() {
  const params = useParams();
  const id = String(params?.id || '');
  const router = useRouter();
  const { isOperator } = useCurrentRole();

  const [campaign, setCampaign] = useState<Campaign | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  // Recipients table
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [recipientsTotal, setRecipientsTotal] = useState(0);
  const [recipientsLoading, setRecipientsLoading] = useState(false);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [page, setPage] = useState(0);
  const PAGE_SIZE = 50;

  // Actions
  const [actionBusy, setActionBusy] = useState(false);
  const [actionError, setActionError] = useState('');
  const [pauseConfirmOpen, setPauseConfirmOpen] = useState(false);
  const [resumeConfirmOpen, setResumeConfirmOpen] = useState(false);
  const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false);

  const pollReqId = useRef(0);

  const loadData = useCallback(async () => {
    if (!id) return;
    const req = ++pollReqId.current;
    try {
      const data = await api.campaign(id);
      if (req !== pollReqId.current) return;
      if (data.status === 'DRAFT') {
        router.replace(`/dashboard/campaigns/new?id=${encodeURIComponent(id)}`);
        return;
      }
      setCampaign(data);
    } catch (err) {
      if (req === pollReqId.current) {
        setError(
          err instanceof Error ? err.message : 'Не удалось загрузить рассылку',
        );
      }
    } finally {
      if (req === pollReqId.current) setLoading(false);
    }
  }, [id, router]);

  const loadRecipientsList = useCallback(async () => {
    if (!id) return;
    setRecipientsLoading(true);
    try {
      const res = await api.campaignRecipients(id, {
        status: statusFilter || undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
      });
      setRecipients(res.items);
      setRecipientsTotal(res.total);
    } catch {
      // Ignored
    } finally {
      setRecipientsLoading(false);
    }
  }, [id, statusFilter, page]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  useEffect(() => {
    void loadRecipientsList();
  }, [loadRecipientsList]);

  // Polling every 5s while RUNNING or SCHEDULED
  useEffect(() => {
    if (!campaign) return;
    if (campaign.status !== 'RUNNING' && campaign.status !== 'SCHEDULED') {
      return;
    }
    const interval = setInterval(() => {
      void loadData();
      void loadRecipientsList();
    }, 5000);
    return () => clearInterval(interval);
  }, [campaign, loadData, loadRecipientsList]);

  async function handlePause() {
    if (!id || actionBusy) return;
    setActionBusy(true);
    setActionError('');
    try {
      await api.pauseCampaign(id);
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось приостановить рассылку',
      );
    } finally {
      setActionBusy(false);
      setPauseConfirmOpen(false);
    }
  }

  async function handleResume() {
    if (!id || actionBusy) return;
    setActionBusy(true);
    setActionError('');
    try {
      await api.resumeCampaign(id);
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось возобновить рассылку',
      );
    } finally {
      setActionBusy(false);
      setResumeConfirmOpen(false);
    }
  }

  async function handleCancel() {
    if (!id || actionBusy) return;
    setActionBusy(true);
    setActionError('');
    try {
      await api.cancelCampaign(id);
      await loadData();
    } catch (err) {
      setActionError(
        err instanceof Error ? err.message : 'Не удалось отменить рассылку',
      );
    } finally {
      setActionBusy(false);
      setCancelConfirmOpen(false);
    }
  }

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center p-8 text-sm text-secondary">
        Загрузка рассылки…
      </div>
    );
  }

  if (error || !campaign) {
    return (
      <div className="p-8">
        <div role="alert" className="rounded-control bg-error p-4 text-sm text-error-ink">
          <p className="font-semibold">Ошибка</p>
          <p className="mt-1">{error || 'Рассылка не найдена'}</p>
          <Link href="/dashboard/campaigns" className="mt-3 inline-block">
            <Button type="button" variant="ghost" size="sm">
              Вернуться к списку
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  const stats = campaign.stats || {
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

  const totalPages = Math.ceil(recipientsTotal / PAGE_SIZE);

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div>
          <nav className="mb-1 text-xs text-secondary">
            <Link href="/dashboard/campaigns" className="text-accent hover:underline">
              Рассылки
            </Link>{' '}
            / {campaign.name}
          </nav>
          <div className="flex flex-wrap items-center gap-3">
            <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
              {campaign.name}
            </h1>
            <Badge tone={CAMPAIGN_STATUS_TONES[campaign.status]}>
              {CAMPAIGN_STATUS_LABELS[campaign.status] || campaign.status}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-secondary">
            Агент: <strong className="text-ink">{campaign.agent.name}</strong> ·
            Темп: {campaign.ratePerMinute} сообщ./мин
            {campaign.scheduledAt && (
              <> · Запланирована на: {new Date(campaign.scheduledAt).toLocaleString('ru-RU')}</>
            )}
          </p>
        </div>

        {!isOperator && (
          <div className="flex flex-wrap gap-2">
            {(campaign.status === 'RUNNING' ||
              campaign.status === 'SCHEDULED') && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setPauseConfirmOpen(true)}
                disabled={actionBusy}
              >
                <Pause size={16} className="mr-1.5" aria-hidden="true" />
                Приостановить
              </Button>
            )}
            {campaign.status === 'PAUSED' && (
              <Button
                type="button"
                onClick={() => setResumeConfirmOpen(true)}
                disabled={actionBusy}
              >
                <Play size={16} className="mr-1.5" aria-hidden="true" />
                Продолжить
              </Button>
            )}
            {(campaign.status === 'RUNNING' ||
              campaign.status === 'PAUSED' ||
              campaign.status === 'SCHEDULED') && (
              <Button
                type="button"
                variant="danger"
                onClick={() => setCancelConfirmOpen(true)}
                disabled={actionBusy}
              >
                <XCircle size={16} className="mr-1.5" aria-hidden="true" />
                Отменить
              </Button>
            )}
          </div>
        )}
      </header>

      {actionError && (
        <div role="alert" className="mb-6 rounded-control bg-error p-3 text-xs text-error-ink">
          {actionError}
        </div>
      )}

      {/* KPI плитки */}
      <section
        aria-label="Показатели рассылки"
        className="mb-6 grid grid-cols-2 gap-3 sm:grid-cols-5"
      >
        <div className="rounded-card border border-border bg-surface p-4">
          <span className="text-xs font-semibold text-secondary">Всего</span>
          <p className="mt-1 text-2xl font-extrabold text-ink">
            {stats.total.toLocaleString('ru-RU')}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4">
          <span className="text-xs font-semibold text-secondary">Отправлено</span>
          <p className="mt-1 text-2xl font-extrabold text-accent">
            {delivered.toLocaleString('ru-RU')}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4">
          <span className="text-xs font-semibold text-secondary">Ответили</span>
          <p className="mt-1 text-2xl font-extrabold text-ink">
            {stats.replied.toLocaleString('ru-RU')}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4">
          <span className="text-xs font-semibold text-secondary">Ошибки</span>
          <p className="mt-1 text-2xl font-extrabold text-error-ink">
            {stats.failed.toLocaleString('ru-RU')}
          </p>
        </div>
        <div className="rounded-card border border-border bg-surface p-4">
          <span className="text-xs font-semibold text-secondary">Пропущено</span>
          <p className="mt-1 text-2xl font-extrabold text-tertiary">
            {stats.skipped.toLocaleString('ru-RU')}
          </p>
        </div>
      </section>

      {/* Прогресс */}
      <section className="mb-6 rounded-card border border-border bg-surface p-5">
        <div className="flex flex-wrap items-center justify-between text-xs text-secondary mb-2">
          <span>
            Обработано: {processed} из {stats.total} ({progressPct}%)
          </span>
          <span>В очереди: {stats.pending}</span>
        </div>
        <div
          role="progressbar"
          aria-valuenow={progressPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label={`Прогресс доставки ${progressPct}%`}
          className="h-2.5 w-full overflow-hidden rounded-full bg-background"
        >
          <div
            className="h-full bg-accent transition-all duration-300"
            style={{ width: `${progressPct}%` }}
          />
        </div>
      </section>

      {/* Таблица получателей */}
      <section className="flex flex-1 flex-col rounded-card border border-border bg-surface p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-ink">Получатели</h2>
          <label className="flex items-center gap-2 text-xs font-semibold text-secondary">
            Статус:
            <Select
              value={statusFilter}
              onChange={e => {
                setStatusFilter(e.target.value);
                setPage(0);
              }}
              className="text-xs"
            >
              <option value="">Все статусы</option>
              <option value="PENDING">В очереди</option>
              <option value="SENT">Отправлено</option>
              <option value="REPLIED">Ответил</option>
              <option value="FAILED">Ошибка</option>
              <option value="SKIPPED">Пропущено</option>
            </Select>
          </label>
        </div>

        {recipientsLoading ? (
          <div className="p-8 text-center text-xs text-secondary">
            Загрузка получателей…
          </div>
        ) : recipients.length === 0 ? (
          <div className="p-8 text-center text-xs text-secondary">
            Получателей с выбранным статусом не найдено
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-border text-secondary">
                <tr>
                  <th className="py-2.5 pr-3 font-semibold">Телефон</th>
                  <th className="py-2.5 pr-3 font-semibold">Имя</th>
                  <th className="py-2.5 pr-3 font-semibold">Статус</th>
                  <th className="py-2.5 pr-3 font-semibold">Время отправки</th>
                  <th className="py-2.5 font-semibold">Диалог</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border/60">
                {recipients.map(r => (
                  <tr key={r.id} className="hover:bg-background/50">
                    <td className="py-2.5 pr-3 font-mono">{r.phone}</td>
                    <td className="py-2.5 pr-3">{r.name || '—'}</td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-col gap-0.5">
                        <Badge tone={RECIPIENT_STATUS_TONES[r.status]}>
                          {RECIPIENT_STATUS_LABELS[r.status] || r.status}
                        </Badge>
                        {r.error && (
                          <span className="text-[11px] text-error-ink">
                            {r.error}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-secondary font-mono">
                      {r.sentAt
                        ? new Date(r.sentAt).toLocaleTimeString('ru-RU', {
                            hour: '2-digit',
                            minute: '2-digit',
                          })
                        : '—'}
                    </td>
                    <td className="py-2.5">
                      {r.dialogId ? (
                        <Link
                          href={`/dashboard/dialogs?id=${encodeURIComponent(r.dialogId)}`}
                          className="font-semibold text-accent hover:underline"
                        >
                          Диалог →
                        </Link>
                      ) : (
                        <span className="text-tertiary">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 && (
          <div className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs text-secondary">
            <span>
              Страница {page + 1} из {totalPages} ({recipientsTotal} всего)
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={page === 0}
                onClick={() => setPage(p => p - 1)}
              >
                ← Назад
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={page + 1 >= totalPages}
                onClick={() => setPage(p => p + 1)}
              >
                Вперёд →
              </Button>
            </div>
          </div>
        )}
      </section>

      <ConfirmDialog
        open={pauseConfirmOpen}
        title="Приостановить рассылку?"
        description="Отправка новых сообщений будет остановлена. Вы сможете возобновить её в любой момент."
        confirmLabel="Приостановить"
        busyLabel="Приостановка…"
        onOpenChange={setPauseConfirmOpen}
        onConfirm={handlePause}
      />

      <ConfirmDialog
        open={resumeConfirmOpen}
        title="Возобновить рассылку?"
        description="Отправка сообщений продолжится со следующего получателя в очереди."
        confirmLabel="Возобновить"
        busyLabel="Возобновление…"
        onOpenChange={setResumeConfirmOpen}
        onConfirm={handleResume}
      />

      <ConfirmDialog
        open={cancelConfirmOpen}
        title="Отменить рассылку?"
        description="Рассылка будет полностью отменена. Отправленные сообщения останутся у клиентов, оставшиеся не отправятся."
        confirmLabel="Отменить рассылку"
        busyLabel="Отмена…"
        onOpenChange={setCancelConfirmOpen}
        onConfirm={handleCancel}
      />
    </div>
  );
}
