'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check, Copy } from 'lucide-react';
import { Badge, Button, Card, ConfirmDialog, Input, StatusDot } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import type { WhatsAppConnection, WhatsAppStatus } from '@/lib/types';

const legend: { status: WhatsAppStatus; description: string }[] = [
  { status: 'DISCONNECTED', description: 'не подключён' },
  { status: 'QR_READY', description: 'ждёт сканирования' },
  { status: 'CONNECTED', description: 'номер и время подключения' },
  { status: 'BLOCKED', description: 'номер заблокирован' },
];

function formatPairingCode(code: string): string {
  if (code.length === 8) {
    return `${code.slice(0, 4)}-${code.slice(4)}`;
  }
  return code;
}

export interface WhatsAppPanelState {
  agentId?: string;
  generation?: number;
  connection: WhatsAppConnection | null;
  loading: boolean;
  error: string;
}

interface WhatsAppDataRecord {
  ownerAgentId: string | null;
  generation: number;
  connection: WhatsAppConnection | null;
  loading: boolean;
  error: string;
}

export function WhatsAppPanel({
  agentId,
  readOnly = false,
  onConnectionChange,
}: {
  agentId?: string;
  readOnly?: boolean;
  onConnectionChange?: (state: WhatsAppPanelState) => void;
}) {
  const prevAgentIdRef = useRef(agentId);
  const agentGenerationRef = useRef(0);
  const statusRequestIdRef = useRef(0);
  const latestCompletedStatusRequestIdRef = useRef(0);
  const pairingRequestIdRef = useRef(0);
  const latestCompletedPairingRequestIdRef = useRef(0);
  const activeOperationIdRef = useRef(0);
  const activePairingOperationIdRef = useRef(0);

  if (prevAgentIdRef.current !== agentId) {
    prevAgentIdRef.current = agentId;
    agentGenerationRef.current += 1;
    statusRequestIdRef.current = 0;
    latestCompletedStatusRequestIdRef.current = 0;
    pairingRequestIdRef.current = 0;
    latestCompletedPairingRequestIdRef.current = 0;
    activeOperationIdRef.current = 0;
    activePairingOperationIdRef.current = 0;
  }

  const [dataRecord, setDataRecord] = useState<WhatsAppDataRecord>(() => ({
    ownerAgentId: agentId || null,
    generation: agentGenerationRef.current,
    connection: null,
    loading: Boolean(agentId),
    error: '',
  }));

  const isCurrentOwner = Boolean(
    agentId &&
    dataRecord.ownerAgentId === agentId &&
    dataRecord.generation === agentGenerationRef.current,
  );

  const connection = isCurrentOwner ? dataRecord.connection : null;
  const loading = isCurrentOwner ? dataRecord.loading : Boolean(agentId);
  const error = isCurrentOwner ? dataRecord.error : '';

  const [busy, setBusy] = useState(false);
  const [visible, setVisible] = useState(true);
  const [mockScanAvailable, setMockScanAvailable] = useState(true);
  const [disconnectConfirmOpen, setDisconnectConfirmOpen] = useState(false);
  const [activeTab, setActiveTab] = useState<'qr' | 'phone'>('qr');
  const [phoneNumber, setPhoneNumber] = useState('');
  const [phoneError, setPhoneError] = useState('');
  const [pairingCode, setPairingCode] = useState<string | null>(null);
  const [pairingBusy, setPairingBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [stableQr, setStableQr] = useState<string | null>(null);

  const panelTitleRef = useRef<HTMLHeadingElement>(null);
  const prevStatusRef = useRef<WhatsAppStatus | null>(null);

  useEffect(() => {
    setDataRecord({
      ownerAgentId: agentId || null,
      generation: agentGenerationRef.current,
      connection: null,
      loading: Boolean(agentId),
      error: '',
    });
    setStableQr(null);
    setBusy(false);
    setPairingCode(null);
    setPairingBusy(false);
    setPhoneNumber('');
    setPhoneError('');
    setAnnouncement('');
    return () => {
      agentGenerationRef.current += 1;
    };
  }, [agentId]);

  const refresh = useCallback(async () => {
    if (!agentId) return;
    const currentGen = agentGenerationRef.current;
    const reqId = ++statusRequestIdRef.current;
    try {
      const result = await api.whatsappStatus(agentId);
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      setDataRecord({
        ownerAgentId: agentId,
        generation: currentGen,
        connection: result,
        loading: false,
        error: '',
      });
      if (result.qrCodeBase64) {
        setStableQr(result.qrCodeBase64);
      }
    } catch (err) {
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      setDataRecord({
        ownerAgentId: agentId,
        generation: currentGen,
        connection: null,
        loading: false,
        error:
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить статус WhatsApp',
      });
    } finally {
      if (
        agentGenerationRef.current === currentGen &&
        reqId >= latestCompletedStatusRequestIdRef.current
      ) {
        setDataRecord(prev =>
          prev.ownerAgentId === agentId && prev.generation === currentGen
            ? { ...prev, loading: false }
            : prev,
        );
      }
    }
  }, [agentId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    onConnectionChange?.({
      agentId,
      generation: agentGenerationRef.current,
      connection,
      loading,
      error,
    });
  }, [agentId, connection, loading, error, onConnectionChange]);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible') void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  useEffect(() => {
    if (!agentId || !visible) return;
    const interval = connection?.status === 'QR_READY' ? 3000 : 15000;
    const timer = window.setInterval(() => void refresh(), interval);
    return () => window.clearInterval(timer);
  }, [agentId, connection?.status, refresh, visible]);

  useEffect(() => {
    if (!connection) return;
    if (prevStatusRef.current && prevStatusRef.current !== connection.status) {
      if (connection.status === 'CONNECTED') {
        const phone = connection.phoneNumber ? `: ${connection.phoneNumber}` : '';
        setAnnouncement(`WhatsApp подключён${phone}`);
      } else if (connection.status === 'DISCONNECTED') {
        setAnnouncement('WhatsApp отключён');
      } else if (connection.status === 'BLOCKED') {
        setAnnouncement('WhatsApp заблокирован');
      } else if (connection.status === 'QR_READY') {
        setAnnouncement('WhatsApp ожидает сканирования QR-кода');
      }
    }
    prevStatusRef.current = connection.status;
  }, [connection]);

  async function connect() {
    if (!agentId) return;
    const currentGen = agentGenerationRef.current;
    const opId = ++activeOperationIdRef.current;
    const reqId = ++statusRequestIdRef.current;
    setBusy(true);
    try {
      const result = await api.connect(agentId);
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      setDataRecord({
        ownerAgentId: agentId,
        generation: currentGen,
        connection: result,
        loading: false,
        error: '',
      });
      if (result.qrCodeBase64) {
        setStableQr(result.qrCodeBase64);
      }
    } catch (err) {
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      setDataRecord(prev =>
        prev.ownerAgentId === agentId && prev.generation === currentGen
          ? {
              ...prev,
              error:
                err instanceof Error
                  ? err.message
                  : 'Не удалось подключить WhatsApp',
            }
          : prev,
      );
    } finally {
      if (
        agentGenerationRef.current === currentGen &&
        activeOperationIdRef.current === opId
      ) {
        setBusy(false);
      }
    }
  }

  async function mockScan() {
    if (!agentId || !mockScanAvailable) return;
    const currentGen = agentGenerationRef.current;
    const opId = ++activeOperationIdRef.current;
    const reqId = ++statusRequestIdRef.current;
    setBusy(true);
    try {
      const result = await api.mockScan(agentId);
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      panelTitleRef.current?.focus({ preventScroll: true });
      setDataRecord({
        ownerAgentId: agentId,
        generation: currentGen,
        connection: result,
        loading: false,
        error: '',
      });
    } catch (err) {
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedStatusRequestIdRef.current) return;
      latestCompletedStatusRequestIdRef.current = reqId;
      if (err instanceof ApiError && err.status === 404) {
        setMockScanAvailable(false);
      } else {
        const message =
          err instanceof Error
            ? err.message
            : 'Не удалось симулировать сканирование';
        setDataRecord(prev =>
          prev.ownerAgentId === agentId && prev.generation === currentGen
            ? { ...prev, error: message }
            : prev,
        );
      }
    } finally {
      if (
        agentGenerationRef.current === currentGen &&
        activeOperationIdRef.current === opId
      ) {
        setBusy(false);
      }
    }
  }

  async function handleDisconnectConfirm() {
    if (!agentId) return;
    const currentGen = agentGenerationRef.current;
    const opId = ++activeOperationIdRef.current;
    setBusy(true);
    try {
      await api.disconnect(agentId);
      if (agentGenerationRef.current !== currentGen) return;
      await refresh();
    } catch (err) {
      if (agentGenerationRef.current !== currentGen) return;
      setDataRecord(prev =>
        prev.ownerAgentId === agentId && prev.generation === currentGen
          ? {
              ...prev,
              error:
                err instanceof Error
                  ? err.message
                  : 'Не удалось отключить WhatsApp',
            }
          : prev,
      );
    } finally {
      if (
        agentGenerationRef.current === currentGen &&
        activeOperationIdRef.current === opId
      ) {
        setBusy(false);
      }
    }
  }

  async function requestPairingCode() {
    if (!agentId || !phoneNumber.trim()) return;
    const currentGen = agentGenerationRef.current;
    const clean = phoneNumber.replace(/[\s()-]/g, '');
    if (!/^\+?[1-9]\d{7,14}$/.test(clean)) {
      setPhoneError('Введите номер в формате +79991234567');
      return;
    }
    const opId = ++activePairingOperationIdRef.current;
    const reqId = ++pairingRequestIdRef.current;
    setPairingBusy(true);
    setPhoneError('');
    try {
      const res = await api.pairingCode(agentId, clean);
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedPairingRequestIdRef.current) return;
      latestCompletedPairingRequestIdRef.current = reqId;
      setPairingCode(res.code);
    } catch (err) {
      if (agentGenerationRef.current !== currentGen) return;
      if (reqId < latestCompletedPairingRequestIdRef.current) return;
      latestCompletedPairingRequestIdRef.current = reqId;
      setDataRecord(prev =>
        prev.ownerAgentId === agentId && prev.generation === currentGen
          ? {
              ...prev,
              error:
                err instanceof Error ? err.message : 'Не удалось получить код',
            }
          : prev,
      );
    } finally {
      if (
        agentGenerationRef.current === currentGen &&
        activePairingOperationIdRef.current === opId
      ) {
        setPairingBusy(false);
      }
    }
  }

  async function copyPairingCode() {
    if (!pairingCode) return;
    try {
      await navigator.clipboard.writeText(pairingCode);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      // Ignore clipboard write failure
    }
  }

  const status = connection?.status;
  const isBaileys = connection?.providerType === 'BAILEYS';
  const qr = stableQr || connection?.qrCodeBase64;
  const qrSrc = qr && (qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`);
  const tone = status === 'CONNECTED' ? 'accent' : status === 'QR_READY' ? 'warning' :
    status === 'BLOCKED' ? 'error' : 'neutral';

  const statusLabel = status === 'CONNECTED'
    ? 'Подключён'
    : status === 'QR_READY'
    ? 'Ждёт сканирования'
    : status === 'BLOCKED'
    ? 'Заблокирован'
    : 'Отключён';

  const disconnectDescription =
    'Отключить WhatsApp? Агент перестанет получать ' +
    'и отправлять сообщения.' +
    (isBaileys
      ? ' Сессия на телефоне будет завершена. ' +
        'Для повторного подключения ' +
        'потребуется снова сканировать QR-код.'
      : '');

  return (
    <aside id="whatsapp-panel" className="flex min-w-0 flex-col gap-5">
      <div className="sr-only" aria-live="polite">
        {announcement}
      </div>

      <Card className="flex flex-col gap-[18px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <h2 ref={panelTitleRef} tabIndex={-1} className="text-[17px] font-extrabold">
              WhatsApp
            </h2>
            {connection?.providerType && (
              <Badge tone="neutral" className="text-[11px]">
                {isBaileys ? 'Baileys (Web)' : 'Эмулятор'}
              </Badge>
            )}
          </div>
          {status && (
            <Badge tone={tone} className="items-center gap-2">
              <StatusDot status={status} />
              {statusLabel}
            </Badge>
          )}
        </div>

        {!agentId && (
          <p className="text-sm text-secondary">
            Сохраните агента, чтобы подключить WhatsApp
          </p>
        )}
        {agentId && loading && <p className="text-sm text-secondary">Загрузка статуса…</p>}
        {error && (
          <p role="alert" className="rounded-control bg-error p-3 text-sm text-error-dark">
            {error}
          </p>
        )}
        {agentId && !loading && !connection && (
          <Button variant="ghost" type="button" onClick={() => void refresh()}>
            Повторить
          </Button>
        )}

        {status === 'DISCONNECTED' && (
          <div className="flex flex-col gap-3">
            {connection?.lastError && (
              <div className="rounded-control bg-warning p-3 text-xs leading-relaxed text-warning-dark">
                <p className="font-bold">Ошибка предыдущего подключения:</p>
                <p className="break-words">{connection.lastError}</p>
              </div>
            )}
            {!readOnly && (
              <Button type="button" disabled={busy} onClick={() => void connect()}>
                {connection?.lastError ? 'Подключить снова' : 'Подключить'}
              </Button>
            )}
          </div>
        )}

        {status === 'QR_READY' && (
          <div className="flex flex-col gap-4">
            {isBaileys && (
              <div className="flex border-b border-border text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setActiveTab('qr')}
                  className={`flex-1 py-2 text-center transition-colors border-b-2 ${
                    activeTab === 'qr'
                      ? 'border-accent text-accent font-bold'
                      : 'border-transparent text-secondary hover:text-ink'
                  }`}
                >
                  QR-код
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('phone')}
                  className={`flex-1 py-2 text-center transition-colors border-b-2 ${
                    activeTab === 'phone'
                      ? 'border-accent text-accent font-bold'
                      : 'border-transparent text-secondary hover:text-ink'
                  }`}
                >
                  По номеру телефона
                </button>
              </div>
            )}

            {(!isBaileys || activeTab === 'qr') && (
              <div className="flex flex-col gap-3">
                {qrSrc ? (
                  <div className="self-center rounded-card border border-border bg-surface p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img
                      src={qrSrc}
                      alt="QR-код для подключения WhatsApp"
                      className="h-auto w-[210px] max-w-full"
                    />
                  </div>
                ) : (
                  <p className="text-sm text-secondary">
                    QR-код пока недоступен. Обновите его.
                  </p>
                )}
                <ol className="list-decimal space-y-1 pl-5 text-[13px] leading-relaxed text-tertiary">
                  <li>Откройте WhatsApp на телефоне</li>
                  <li>Настройки → Связанные устройства</li>
                  <li>Нажмите «Привязать устройство» и наведите камеру</li>
                </ol>
                {!isBaileys && mockScanAvailable && !readOnly && (
                  <>
                    <Button
                      variant="ghost"
                      size="sm"
                      type="button"
                      disabled={busy}
                      onClick={() => void mockScan()}
                    >
                      Симулировать сканирование
                    </Button>
                    <p className="text-xs text-secondary">
                      Только для тестового провайдера
                    </p>
                  </>
                )}
                {!readOnly && (
                  <Button
                    variant="ghost"
                    type="button"
                    disabled={busy}
                    onClick={() => void connect()}
                  >
                    Обновить QR
                  </Button>
                )}
              </div>
            )}

            {isBaileys && activeTab === 'phone' && (
              <div className="flex flex-col gap-3">
                <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
                  Номер телефона, привязанный к WhatsApp
                  <Input
                    type="tel"
                    placeholder="+7 999 123-45-67"
                    value={phoneNumber}
                    disabled={pairingBusy || readOnly}
                    onChange={e => {
                      setPhoneNumber(e.target.value);
                      if (phoneError) setPhoneError('');
                    }}
                  />
                  {phoneError && (
                    <span role="alert" className="text-xs font-normal text-error-ink">
                      {phoneError}
                    </span>
                  )}
                </label>

                {!readOnly && (
                  <Button
                    type="button"
                    disabled={pairingBusy || !phoneNumber.trim()}
                    onClick={() => void requestPairingCode()}
                  >
                    {pairingBusy ? 'Запрос кода…' : 'Получить код подключения'}
                  </Button>
                )}

                {pairingCode && (
                  <div className="mt-2 flex flex-col gap-3 rounded-card border border-border bg-background p-4">
                    <span className="text-xs text-secondary">Код подключения:</span>
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-2xl font-extrabold tracking-widest text-ink">
                        {formatPairingCode(pairingCode)}
                      </span>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        className="h-8 px-2.5 text-xs"
                        onClick={() => void copyPairingCode()}
                      >
                        {copied ? (
                          <>
                            <Check size={14} className="mr-1 text-accent" aria-hidden="true" />
                            Скопировано
                          </>
                        ) : (
                          <>
                            <Copy size={14} className="mr-1" aria-hidden="true" />
                            Скопировать
                          </>
                        )}
                      </Button>
                    </div>
                    <ol className="list-decimal space-y-1 pl-4 text-xs leading-relaxed text-secondary">
                      <li>
                        Откройте WhatsApp на телефоне → Связанные устройства →
                        Привязка по номеру телефона
                      </li>
                      <li>Введите этот код. Код действует 2 минуты</li>
                    </ol>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {status === 'CONNECTED' && (
          <div className="flex flex-col gap-2">
            {connection?.phoneNumber && (
              <p className="break-all font-mono text-sm font-bold text-ink">
                {connection.phoneNumber}
              </p>
            )}
            {connection?.connectedAt && (
              <p className="text-xs text-secondary">
                Подключён: {new Date(connection.connectedAt).toLocaleString('ru-RU', {
                  day: 'numeric',
                  month: 'short',
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            )}
          </div>
        )}

        {status === 'BLOCKED' && (
          <div className="flex flex-col gap-3">
            <div className="rounded-control bg-error p-3 text-xs leading-relaxed text-error-dark">
              Подключение заблокировано WhatsApp. Возможно,
              номер временно ограничен за рассылку спама или
              частые обращения. Попробуйте подключить другой
              номер или обратитесь в поддержку WhatsApp
            </div>
            {!readOnly && (
              <Button type="button" disabled={busy} onClick={() => void connect()}>
                Подключить заново
              </Button>
            )}
          </div>
        )}

        {status && status !== 'DISCONNECTED' && status !== 'BLOCKED' && !readOnly && (
          <Button
            variant="danger"
            type="button"
            disabled={busy}
            onClick={() => setDisconnectConfirmOpen(true)}
          >
            Отключить
          </Button>
        )}

        {connection?.aiKeyMissing && status === 'CONNECTED' && (
          <div role="status" className="rounded-control bg-warning p-3 text-xs leading-relaxed text-warning-dark">
            <p>Агент не отвечает клиентам: не выбран рабочий ключ ИИ.</p>
            <Link href="#agent-llm-configuration" className="mt-1 inline-block font-bold underline">
              Выбрать ключ
            </Link>
          </div>
        )}

        {connection?.aiDemoBlocked && status === 'CONNECTED' && (
          <div className="rounded-control bg-warning p-3 text-xs leading-relaxed text-warning-dark">
            {'ИИ в демо-режиме: ответы клиентам не отправляются. '}
            {'Чтобы агент начал отвечать, администратор сервера '}
            {'должен добавить ключ ИИ.'}
          </div>
        )}

        <div className="rounded-control bg-warning p-3 text-xs leading-relaxed text-warning-dark">
          Неофициальное подключение. WhatsApp может
          заблокировать номер — задержки и «печатает…»
          не защищают от этого. Не используйте
          основной номер компании.
        </div>
      </Card>

      <Card className="flex flex-col gap-3">
        <h2 className="text-[17px] font-extrabold">Состояния подключения</h2>
        <ul className="flex flex-col gap-2.5 text-[13px]">
          {legend.map(item => (
            <li key={item.status} className="flex flex-wrap items-center gap-2.5">
              <StatusDot status={item.status} />
              <span className="w-28 font-mono text-xs">{item.status}</span>
              <span className="text-secondary">{item.description}</span>
            </li>
          ))}
        </ul>
      </Card>

      <ConfirmDialog
        open={disconnectConfirmOpen}
        title="Отключить WhatsApp?"
        description={disconnectDescription}
        confirmLabel="Отключить"
        busyLabel="Отключение…"
        onOpenChange={setDisconnectConfirmOpen}
        onConfirm={handleDisconnectConfirm}
      />
    </aside>
  );
}
