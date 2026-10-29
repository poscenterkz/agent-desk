'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Card, StatusDot } from '@/components/ui';
import { ApiError, api } from '@/lib/api';
import type { WhatsAppConnection, WhatsAppStatus } from '@/lib/types';

const legend: { status: WhatsAppStatus; description: string }[] = [
  { status: 'DISCONNECTED', description: 'не подключён' },
  { status: 'QR_READY', description: 'ждёт сканирования' },
  { status: 'CONNECTED', description: 'номер и время подключения' },
  { status: 'BLOCKED', description: 'номер заблокирован' },
];

export function WhatsAppPanel({
  agentId,
  readOnly = false,
}: {
  agentId?: string;
  readOnly?: boolean;
}) {
  const [connection, setConnection] = useState<WhatsAppConnection | null>(null);
  const [loading, setLoading] = useState(Boolean(agentId));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [visible, setVisible] = useState(true);
  const [mockScanAvailable, setMockScanAvailable] = useState(true);
  const panelTitleRef = useRef<HTMLHeadingElement>(null);

  const refresh = useCallback(async () => {
    if (!agentId) return;
    try {
      const result = await api.whatsappStatus(agentId);
      setConnection(result);
      setError('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить статус WhatsApp');
    } finally {
      setLoading(false);
    }
  }, [agentId]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    const onVisibility = () => setVisible(document.visibilityState === 'visible');
    onVisibility();
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, []);

  useEffect(() => {
    if (connection?.status !== 'QR_READY' || !visible) return;
    const timer = window.setInterval(() => void refresh(), 3000);
    return () => window.clearInterval(timer);
  }, [connection?.status, refresh, visible]);

  async function connect() {
    if (!agentId) return;
    setBusy(true);
    setError('');
    try {
      setConnection(await api.connect(agentId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось подключить WhatsApp');
    } finally {
      setBusy(false);
    }
  }

  async function mockScan() {
    if (!agentId || !mockScanAvailable) return;
    setBusy(true);
    setError('');
    try {
      const result = await api.mockScan(agentId);
      panelTitleRef.current?.focus({ preventScroll: true });
      setConnection(result);
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setMockScanAvailable(false);
      } else {
        const message = err instanceof Error ? err.message :
          'Не удалось симулировать сканирование';
        setError(message);
      }
    } finally {
      setBusy(false);
    }
  }

  async function disconnect() {
    if (!agentId) return;
    setBusy(true);
    setError('');
    try {
      await api.disconnect(agentId);
      await refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось отключить WhatsApp');
    } finally {
      setBusy(false);
    }
  }

  const status = connection?.status;
  const qr = connection?.qrCodeBase64;
  const qrSrc = qr && (qr.startsWith('data:') ? qr : `data:image/png;base64,${qr}`);
  const tone = status === 'CONNECTED' ? 'accent' : status === 'QR_READY' ? 'warning' :
    status === 'BLOCKED' ? 'error' : 'neutral';

  return (
    <aside className="flex min-w-0 flex-col gap-5">
      <Card className="flex flex-col gap-[18px]">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 ref={panelTitleRef} tabIndex={-1} className="text-[17px] font-extrabold">
            WhatsApp
          </h2>
          {status && (
            <Badge tone={tone} className="items-center gap-2">
              <StatusDot status={status} />
              {status}
            </Badge>
          )}
        </div>
        {!agentId && (
          <p className="text-sm text-secondary">
            Сохраните агента, чтобы подключить WhatsApp
          </p>
        )}
        {agentId && loading && <p className="text-sm text-secondary">Загрузка статуса…</p>}
        {error && <p role="alert" className="rounded-control bg-error p-3 text-sm text-error-dark">{error}</p>}
        {agentId && !loading && !connection && (
          <Button variant="ghost" type="button" onClick={() => void refresh()}>Повторить</Button>
        )}
        {status === 'DISCONNECTED' && !readOnly && (
          <Button type="button" disabled={busy} onClick={() => void connect()}>Подключить</Button>
        )}
        {status === 'QR_READY' && (
          <>
            {qrSrc ? (
              <div className="self-center rounded-card border border-border bg-surface p-4">
                {/* QR data is supplied by the API. */}
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={qrSrc} alt="QR-код для подключения WhatsApp"
                  className="h-auto w-[210px] max-w-full" />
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
            {mockScanAvailable && !readOnly && (
              <>
                <Button variant="ghost" size="sm" type="button" disabled={busy}
                  onClick={() => void mockScan()}>
                  Симулировать сканирование
                </Button>
                <p className="text-xs text-secondary">Только для тестового провайдера</p>
              </>
            )}
            {!readOnly && (
              <Button variant="ghost" type="button" disabled={busy} onClick={() => void connect()}>
                Обновить QR
              </Button>
            )}
          </>
        )}
        {status === 'CONNECTED' && connection?.phoneNumber && (
          <p className="break-all font-mono text-sm">{connection.phoneNumber}</p>
        )}
        {status === 'BLOCKED' && (
          <p className="text-sm text-error-ink">Номер заблокирован WhatsApp.</p>
        )}
        {status && status !== 'DISCONNECTED' && !readOnly && (
          <Button variant="danger" type="button" disabled={busy} onClick={() => void disconnect()}>
            Отключить
          </Button>
        )}
        <div className="rounded-control bg-warning p-3 text-xs leading-relaxed text-warning-dark">
          Неофициальное подключение. WhatsApp может
          заблокировать номер —
          задержки и «печатает…» не защищают от этого.
          Не используйте основной номер компании.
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
    </aside>
  );
}
