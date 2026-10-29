'use client';

import { Suspense, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { Download, Plus, Trash2, Upload } from 'lucide-react';
import { Button, Card, ConfirmDialog, Input, Select, Textarea } from '@/components/ui';
import { api } from '@/lib/api';
import { useCurrentRole } from '@/lib/hooks/use-current-role';
import type {
  Agent,
  Campaign,
  CampaignImportResult,
  CampaignPreviewItem,
  CampaignRecipient,
} from '@/lib/types';

function CampaignEditor() {
  const router = useRouter();
  const search = useSearchParams();
  const editId = search.get('id');
  const { isOperator } = useCurrentRole();

  const [campaignId, setCampaignId] = useState<string | null>(editId);
  const [agents, setAgents] = useState<Agent[]>([]);

  // Step 1: Basic info
  const [name, setName] = useState('');
  const [agentId, setAgentId] = useState('');
  const [template, setTemplate] = useState('');
  const [ratePerMinute, setRatePerMinute] = useState(20);
  const [savingStep1, setSavingStep1] = useState(false);
  const [step1Error, setStep1Error] = useState('');

  // Step 2: Recipients
  const [csvText, setCsvText] = useState('');
  const [uploadingCsv, setUploadingCsv] = useState(false);
  const [csvError, setCsvError] = useState('');
  const [importResult, setImportResult] = useState<CampaignImportResult | null>(
    null,
  );
  const [showErrors, setShowErrors] = useState(false);
  const [recipients, setRecipients] = useState<CampaignRecipient[]>([]);
  const [totalRecipients, setTotalRecipients] = useState(0);
  const [clearConfirmOpen, setClearConfirmOpen] = useState(false);
  const [clearing, setClearing] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Step 3: Preview & Launch
  const [previews, setPreviews] = useState<CampaignPreviewItem[]>([]);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const [previewError, setPreviewError] = useState('');
  const [scheduledAt, setScheduledAt] = useState('');
  const [launchConfirmOpen, setLaunchConfirmOpen] = useState(false);
  const [isScheduledLaunch, setIsScheduledLaunch] = useState(false);
  const [launching, setLaunching] = useState(false);

  // Load agents and existing campaign
  useEffect(() => {
    api
      .agents()
      .then(items => setAgents(items.filter(a => a.isActive)))
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!campaignId) return;
    api
      .campaign(campaignId)
      .then((c: Campaign) => {
        setName(c.name);
        setAgentId(c.agent.id);
        setTemplate(c.template);
        setRatePerMinute(c.ratePerMinute || 20);
        if (c.stats) setTotalRecipients(c.stats.total);
        loadRecipients(c.id);
      })
      .catch(() => {});
  }, [campaignId]);

  async function loadRecipients(id: string) {
    try {
      const res = await api.campaignRecipients(id, { limit: 10 });
      setRecipients(res.items);
      setTotalRecipients(res.total);
      if (res.total > 0) {
        void loadPreviews(id);
      }
    } catch {
      // Ignored
    }
  }

  async function loadPreviews(id: string) {
    setLoadingPreview(true);
    setPreviewError('');
    try {
      const items = await api.previewCampaign(id);
      setPreviews(items);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Не удалось получить предпросмотр',
      );
    } finally {
      setLoadingPreview(false);
    }
  }

  async function handleSaveStep1() {
    if (!name.trim()) {
      setStep1Error('Введите название рассылки');
      return;
    }
    if (!agentId) {
      setStep1Error('Выберите активного агента');
      return;
    }
    if (!template.trim()) {
      setStep1Error('Введите шаблон сообщения');
      return;
    }
    setSavingStep1(true);
    setStep1Error('');
    try {
      if (campaignId) {
        const updated = await api.updateCampaign(campaignId, {
          name: name.trim(),
          agentId,
          template: template.trim(),
          ratePerMinute,
        });
        setCampaignId(updated.id);
      } else {
        const created = await api.createCampaign({
          name: name.trim(),
          agentId,
          template: template.trim(),
          ratePerMinute,
        });
        setCampaignId(created.id);
      }
    } catch (err) {
      setStep1Error(
        err instanceof Error ? err.message : 'Не удалось сохранить параметры',
      );
    } finally {
      setSavingStep1(false);
    }
  }

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    if (!file) return;
    if (!file.name.endsWith('.csv')) {
      setCsvError('Поддерживаются только файлы с расширением .csv');
      return;
    }
    if (file.size > 1024 * 1024) {
      setCsvError('Размер файла не должен превышать 1 МБ');
      return;
    }
    setCsvError('');
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result || '');
      setCsvText(text);
      void handleUploadCsv(text);
    };
    reader.readAsText(file);
  }

  async function handleUploadCsv(textToUpload = csvText) {
    if (!campaignId || !textToUpload.trim() || uploadingCsv) return;
    setUploadingCsv(true);
    setCsvError('');
    setImportResult(null);
    try {
      const res = await api.uploadRecipients(campaignId, textToUpload);
      setImportResult(res);
      await loadRecipients(campaignId);
    } catch (err) {
      setCsvError(
        err instanceof Error ? err.message : 'Ошибка при загрузке получателей',
      );
    } finally {
      setUploadingCsv(false);
    }
  }

  async function handleClearRecipients() {
    if (!campaignId || clearing) return;
    setClearing(true);
    try {
      await api.clearRecipients(campaignId);
      setRecipients([]);
      setTotalRecipients(0);
      setPreviews([]);
      setImportResult(null);
      setCsvText('');
    } catch (err) {
      setCsvError(
        err instanceof Error ? err.message : 'Не удалось очистить получателей',
      );
    } finally {
      setClearing(false);
      setClearConfirmOpen(false);
    }
  }

  function handleDownloadSampleCsv() {
    const sample = 'phone,name,city\n79991234567,Иван,Москва\n79997654321,Анна,Казань\n';
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'sample_recipients.csv';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  async function handleConfirmLaunch() {
    if (!campaignId || launching) return;
    setLaunching(true);
    try {
      const schedIso =
        isScheduledLaunch && scheduledAt
          ? new Date(scheduledAt).toISOString()
          : undefined;
      await api.startCampaign(campaignId, { scheduledAt: schedIso });
      router.push(`/dashboard/campaigns/${encodeURIComponent(campaignId)}`);
    } catch (err) {
      setPreviewError(
        err instanceof Error ? err.message : 'Не удалось запустить рассылку',
      );
      setLaunchConfirmOpen(false);
    } finally {
      setLaunching(false);
    }
  }

  const selectedAgent = agents.find(a => a.id === agentId);
  const extraVars = csvText
    ? csvText
        .split('\n')[0]
        ?.split(/[,;]/)
        .map(s => s.trim().toLowerCase())
        .filter(s => s && !['phone', 'телефон', 'name', 'имя'].includes(s))
    : [];

  return (
    <div className="flex h-full flex-col overflow-y-auto p-4 sm:p-6 md:p-8">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <nav className="mb-1 text-xs text-secondary">
            <Link href="/dashboard/campaigns" className="text-accent hover:underline">
              Рассылки
            </Link>{' '}
            / {campaignId ? 'Редактирование' : 'Новая рассылка'}
          </nav>
          <h1 className="text-2xl font-bold tracking-tight text-ink sm:text-3xl">
            {campaignId ? 'Настройка рассылки' : 'Новая рассылка'}
          </h1>
        </div>
      </header>

      {isOperator && (
        <div className="mb-6 rounded-control bg-info p-3 text-sm text-info-ink">
          Только просмотр — запускать и редактировать рассылки могут администраторы
        </div>
      )}

      <div className="flex flex-col gap-6 max-w-4xl">
        {/* Карточка 1: Основное */}
        <Card className="flex flex-col gap-4">
          <div className="flex items-center justify-between border-b border-border pb-3">
            <h2 className="text-base font-bold text-ink">1. Основные параметры</h2>
            {campaignId && (
              <span className="text-xs font-semibold text-accent">Сохранено</span>
            )}
          </div>

          {step1Error && (
            <div role="alert" className="rounded-control bg-error p-3 text-xs text-error-ink">
              {step1Error}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            <label className="text-xs font-semibold text-secondary">
              Название рассылки
              <Input
                value={name}
                onChange={e => setName(e.target.value.slice(0, 120))}
                placeholder="Спецпредложение на выходные"
                className="mt-1"
                disabled={isOperator}
              />
            </label>

            <label className="text-xs font-semibold text-secondary">
              Агент
              <Select
                value={agentId}
                onChange={e => setAgentId(e.target.value)}
                className="mt-1"
                disabled={isOperator}
              >
                <option value="">Выберите агента</option>
                {agents.map(a => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </Select>
            </label>
          </div>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <label htmlFor="campaign-template" className="text-xs font-semibold text-secondary">
                Шаблон сообщения
              </label>
              <span className="text-xs text-tertiary">{template.length} / 2000</span>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <button
                type="button"
                disabled={isOperator}
                onClick={() => setTemplate(prev => `${prev}{{name}}`)}
                className="rounded border border-field bg-background px-2 py-0.5 font-mono text-xs text-secondary hover:text-ink"
              >
                {'{{name}}'}
              </button>
              <button
                type="button"
                disabled={isOperator}
                onClick={() => setTemplate(prev => `${prev}{{phone}}`)}
                className="rounded border border-field bg-background px-2 py-0.5 font-mono text-xs text-secondary hover:text-ink"
              >
                {'{{phone}}'}
              </button>
              {extraVars.map(v => (
                <button
                  key={v}
                  type="button"
                  disabled={isOperator}
                  onClick={() => setTemplate(prev => `${prev}{{${v}}}`)}
                  className="rounded border border-field bg-background px-2 py-0.5 font-mono text-xs text-secondary hover:text-ink"
                >
                  {`{{${v}}}`}
                </button>
              ))}
            </div>

            <Textarea
              id="campaign-template"
              rows={4}
              maxLength={2000}
              value={template}
              onChange={e => setTemplate(e.target.value.slice(0, 2000))}
              placeholder="Здравствуйте, {{name}}! У нас специальное предложение для вашего города {{city}}..."
              disabled={isOperator}
            />
          </div>

          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-semibold text-secondary">
              Темп отправки: {ratePerMinute} сообщ./мин
              <Input
                type="number"
                min="1"
                max="60"
                value={ratePerMinute}
                onChange={e =>
                  setRatePerMinute(
                    Math.min(60, Math.max(1, e.target.valueAsNumber || 20)),
                  )
                }
                className="mt-1"
                disabled={isOperator}
              />
            </label>
            <p className="self-end text-xs text-secondary">
              Рекомендуем 10–30 сообщ./мин. Высокая скорость увеличивает риск
              блокировки номера в WhatsApp.
            </p>
          </div>

          {!isOperator && (
            <Button
              type="button"
              onClick={() => void handleSaveStep1()}
              disabled={savingStep1}
              className="self-start mt-2"
            >
              {savingStep1
                ? 'Сохранение…'
                : campaignId
                ? 'Сохранить параметры'
                : 'Сохранить и продолжить'}
            </Button>
          )}
        </Card>

        {/* Карточка 2: Получатели */}
        <Card
          className={`flex flex-col gap-4 ${
            !campaignId ? 'opacity-50 pointer-events-none' : ''
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h2 className="text-base font-bold text-ink">2. Получатели</h2>
              <p className="text-xs text-secondary">
                Загрузите файл CSV с базой номеров и переменными
              </p>
            </div>
            {totalRecipients > 0 && (
              <span className="text-xs font-bold text-accent">
                Загружено: {totalRecipients}
              </span>
            )}
          </div>

          {csvError && (
            <div role="alert" className="rounded-control bg-error p-3 text-xs text-error-ink">
              {csvError}
            </div>
          )}

          {importResult && (
            <div className="flex flex-col gap-2 rounded-control bg-background p-3 text-xs">
              <p className="font-semibold text-ink">
                Результат импорта: Добавлено {importResult.added}, дубликатов{' '}
                {importResult.duplicates}, с ошибками {importResult.invalid.length}
              </p>
              {importResult.invalid.length > 0 && (
                <div>
                  <button
                    type="button"
                    onClick={() => setShowErrors(prev => !prev)}
                    className="font-semibold text-accent hover:underline"
                  >
                    {showErrors
                      ? 'Скрыть ошибки'
                      : `Показать ошибки (${importResult.invalid.length})`}
                  </button>
                  {showErrors && (
                    <ul className="mt-2 max-h-36 overflow-y-auto space-y-1 text-error-ink font-mono">
                      {importResult.invalid.map((inv, idx) => (
                        <li key={idx}>
                          Строка {inv.row}: {inv.reason}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center gap-3">
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv"
              onChange={handleFileChange}
              className="hidden"
              disabled={isOperator}
            />
            <Button
              type="button"
              variant="ghost"
              onClick={() => fileInputRef.current?.click()}
              disabled={isOperator || uploadingCsv}
            >
              <Upload size={16} className="mr-1.5" aria-hidden="true" />
              Выбрать файл .csv
            </Button>
            <Button
              type="button"
              variant="ghost"
              onClick={handleDownloadSampleCsv}
            >
              <Download size={16} className="mr-1.5" aria-hidden="true" />
              Скачать пример CSV
            </Button>
            {totalRecipients > 0 && !isOperator && (
              <Button
                type="button"
                variant="danger"
                onClick={() => setClearConfirmOpen(true)}
                disabled={clearing}
              >
                <Trash2 size={16} className="mr-1.5" aria-hidden="true" />
                Очистить получателей
              </Button>
            )}
          </div>

          <label className="text-xs font-semibold text-secondary">
            Или вставьте текст CSV напрямую
            <Textarea
              rows={3}
              value={csvText}
              onChange={e => setCsvText(e.target.value)}
              placeholder="phone,name,city\n79991234567,Иван,Москва"
              className="mt-1 font-mono text-xs"
              disabled={isOperator}
            />
          </label>
          {csvText && !isOperator && (
            <Button
              type="button"
              onClick={() => void handleUploadCsv()}
              disabled={uploadingCsv}
              className="self-start text-xs"
            >
              {uploadingCsv ? 'Загрузка…' : 'Загрузить введенные данные'}
            </Button>
          )}

          {recipients.length > 0 && (
            <div className="mt-2 flex flex-col gap-2">
              <span className="text-xs font-semibold text-secondary">
                Первые получатели (показано {recipients.length} из{' '}
                {totalRecipients}):
              </span>
              <div className="overflow-x-auto rounded-control border border-border">
                <table className="w-full text-left text-xs font-mono">
                  <thead className="bg-background text-secondary">
                    <tr>
                      <th className="p-2">Телефон</th>
                      <th className="p-2">Имя</th>
                      <th className="p-2">Статус</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {recipients.map(r => (
                      <tr key={r.id}>
                        <td className="p-2">{r.phone}</td>
                        <td className="p-2">{r.name || '—'}</td>
                        <td className="p-2">{r.status}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </Card>

        {/* Карточка 3: Проверка и запуск */}
        <Card
          className={`flex flex-col gap-4 ${
            totalRecipients === 0 ? 'opacity-50 pointer-events-none' : ''
          }`}
        >
          <div className="border-b border-border pb-3">
            <h2 className="text-base font-bold text-ink">
              3. Проверка и запуск
            </h2>
            <p className="text-xs text-secondary">
              Предпросмотр первых 3 сообщений и выбор времени запуска
            </p>
          </div>

          {previewError && (
            <div role="alert" className="rounded-control bg-error p-3 text-xs text-error-ink">
              {previewError}
            </div>
          )}

          {loadingPreview ? (
            <div className="p-4 text-xs text-secondary">
              Загрузка предпросмотра…
            </div>
          ) : (
            <div className="flex flex-col gap-3">
              <span className="text-xs font-semibold text-secondary">
                Предпросмотр сообщений:
              </span>
              <div className="grid gap-3 sm:grid-cols-3">
                {previews.map((prev, idx) => (
                  <div
                    key={idx}
                    className="flex flex-col gap-1.5 rounded-control border border-border bg-background p-3 text-xs"
                  >
                    <div className="flex items-center justify-between text-secondary">
                      <span className="font-mono">{prev.phone}</span>
                      <span>{prev.name}</span>
                    </div>
                    <div className="whitespace-pre-line rounded bg-accent-soft p-2.5 text-accent-ink">
                      {prev.text}
                    </div>
                    {prev.error && (
                      <span className="text-error-ink font-semibold">
                        Ошибка: {prev.error}
                      </span>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {!isOperator && (
            <div className="flex flex-wrap items-end gap-3 pt-4 border-t border-border">
              <Button
                type="button"
                onClick={() => {
                  setIsScheduledLaunch(false);
                  setLaunchConfirmOpen(true);
                }}
                disabled={totalRecipients === 0 || launching}
              >
                Запустить сейчас
              </Button>

              <div className="flex items-end gap-2">
                <label className="text-xs font-semibold text-secondary">
                  Запланировать на дату и время
                  <Input
                    type="datetime-local"
                    value={scheduledAt}
                    onChange={e => setScheduledAt(e.target.value)}
                    className="mt-1 text-xs"
                  />
                </label>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => {
                    setIsScheduledLaunch(true);
                    setLaunchConfirmOpen(true);
                  }}
                  disabled={!scheduledAt || totalRecipients === 0 || launching}
                >
                  Запланировать
                </Button>
              </div>
            </div>
          )}
        </Card>
      </div>

      <ConfirmDialog
        open={clearConfirmOpen}
        title="Очистить список получателей?"
        description="Все добавленные получатели будут удалены из рассылки."
        confirmLabel="Очистить"
        busyLabel="Очистка…"
        onOpenChange={setClearConfirmOpen}
        onConfirm={handleClearRecipients}
      />

      <ConfirmDialog
        open={launchConfirmOpen}
        title={isScheduledLaunch ? 'Запланировать рассылку?' : 'Запустить рассылку сейчас?'}
        description={
          `Будет отправлено ${totalRecipients.toLocaleString('ru-RU')} сообщений ` +
          `от агента «${selectedAgent?.name || ''}». ` +
          'Отменить уже отправленные сообщения нельзя.'
        }
        confirmLabel={isScheduledLaunch ? 'Запланировать' : 'Запустить'}
        busyLabel="Запуск…"
        onOpenChange={setLaunchConfirmOpen}
        onConfirm={handleConfirmLaunch}
      />
    </div>
  );
}

export default function NewCampaignPage() {
  return (
    <Suspense
      fallback={
        <div className="p-8 text-sm text-secondary">Загрузка формы…</div>
      }
    >
      <CampaignEditor />
    </Suspense>
  );
}
