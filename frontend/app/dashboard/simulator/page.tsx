'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { InboundForm, splitFragments, type InboundFields } from '@/components/simulator/inbound-form';
import { EventLog, type BufferNotice, type LogEntry } from '@/components/simulator/event-log';
import { ApiError, api } from '@/lib/api';
import type { Agent, InboundResponse } from '@/lib/types';

const initialFields: InboundFields = {
  agentId: '',
  senderPhone: '',
  senderName: '',
  text: '',
  messageId: '',
};

function describe(result: InboundResponse, fragment: string): string {
  switch (result.status) {
    case 'BUFFERED': return `«${fragment}» — в буфере, ответ придёт после паузы`;
    case 'PROCESSED': return result.reply || 'обработано';
    case 'DUPLICATE_IGNORED': return 'сообщение с таким ID уже обработано';
    case 'DIALOG_PAUSED':
      return result.pauseReason === 'STOP_PHRASE'
        ? 'клиент написал стоп-фразу — ИИ на паузе'
        : 'диалог на паузе — ИИ не отвечает';
    case 'DIALOG_BANNED': return 'клиент заблокирован — сообщение отброшено';
    case 'AGENT_INACTIVE': return 'агент выключен';
    case 'AGENT_NOT_FOUND': return 'агент не найден или недоступен';
    default: return String(result.status);
  }
}

function wait(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise(resolve => {
    if (signal.aborted || ms <= 0) {
      resolve();
      return;
    }
    const timer = window.setTimeout(done, ms);
    function done() {
      window.clearTimeout(timer);
      signal.removeEventListener('abort', done);
      resolve();
    }
    signal.addEventListener('abort', done, { once: true });
  });
}

function SimulatorScreen() {
  const search = useSearchParams();
  const requestedAgent = search.get('agentId');
  const [agents, setAgents] = useState<Agent[]>([]);
  const [fields, setFields] = useState<InboundFields>(initialFields);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [entries, setEntries] = useState<LogEntry[]>([]);
  const [dialogId, setDialogId] = useState<string>();
  const [notice, setNotice] = useState<BufferNotice | null>(null);
  const controller = useRef<AbortController | null>(null);
  const nextId = useRef(0);

  const loadAgents = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const result = await api.agents();
      setAgents(result);
      setFields(current => ({
        ...current,
        agentId: result.some(agent => agent.id === requestedAgent) ? requestedAgent || '' :
          result.some(agent => agent.id === current.agentId) ? current.agentId : result[0]?.id || '',
      }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить агентов');
    } finally {
      setLoading(false);
    }
  }, [requestedAgent]);

  useEffect(() => { void loadAgents(); }, [loadAgents]);
  useEffect(() => () => controller.current?.abort(), []);

  async function send(burst: boolean) {
    if (busy || !fields.agentId || !fields.senderPhone || !fields.text.trim()) return;
    const fragments = burst ? splitFragments(fields.text) : [fields.text.trim()];
    if (!fragments.length) return;
    const abort = new AbortController();
    controller.current = abort;
    setBusy(true);
    setNotice(null);
    const start = performance.now();
    const agent = agents.find(item => item.id === fields.agentId);
    let buffered = false;
    let previousStart = start - 1000;
    const generatedId = globalThis.crypto?.randomUUID?.() || `${Date.now()}_${Math.random().toString(36).slice(2)}`;
    const seriesId = fields.messageId.trim() || (burst ? generatedId : '');

    try {
      for (let index = 0; index < fragments.length; index++) {
        await wait(Math.max(0, previousStart + 1000 - performance.now()), abort.signal);
        if (abort.signal.aborted) break;
        previousStart = performance.now();
        const elapsed = (previousStart - start) / 1000;
        try {
          const result = await api.inbound({
            agentId: fields.agentId,
            senderPhone: fields.senderPhone,
            senderName: fields.senderName.trim() || undefined,
            text: fragments[index],
            messageId: seriesId ? (burst ? `${seriesId}_${index + 1}` : seriesId) : undefined,
          });
          if (abort.signal.aborted) break;
          if (result.dialogId) {
            setDialogId(result.dialogId);
          }
          if (result.status === 'BUFFERED') buffered = true;
          setEntries(current => [...current, {
            id: nextId.current++,
            elapsed,
            timestamp: Date.now(),
            fragmentNumber: burst ? index + 1 : null,
            status: result.status,
            text: describe(result, fragments[index]),
          }]);
        } catch (err) {
          if (abort.signal.aborted) break;
          const aiKeyMissing = err instanceof ApiError && err.status === 400 &&
            err.message === 'Ключ ИИ не найден';
          const isLlmError =
            (err instanceof ApiError && (err.status === 502 || err.status === 500)) ||
            (err instanceof Error && (
              err.message.includes('502') ||
              err.message.includes('500') ||
              err.message.toLowerCase().includes('llm') ||
              err.message.toLowerCase().includes('openai') ||
              err.message.toLowerCase().includes('anthropic') ||
              err.message.toLowerCase().includes('gemini') ||
              err.message.toLowerCase().includes('rate limit') ||
              err.message.toLowerCase().includes('api key') ||
              err.message.includes('провайдер')
            ));
          const message = aiKeyMissing
            ? 'Ключ ИИ не найден'
            : isLlmError
            ? 'Ошибка LLM-провайдера: не удалось сгенерировать ответ. ' +
              'Попробуйте ещё раз или ' +
              'выберите другую модель в настройках агента'
            : err instanceof ApiError && err.status === 404
            ? 'агент не найден или недоступен'
            : err instanceof Error ? err.message : 'Не удалось отправить сообщение';
          setEntries(current => [...current, {
            id: nextId.current++,
            elapsed,
            timestamp: Date.now(),
            fragmentNumber: burst ? index + 1 : null,
            status: 'ERROR',
            text: message,
            aiKeyMissing,
          }]);
        }
      }
      if (!abort.signal.aborted && buffered && (agent?.bufferSeconds ?? 0) > 0) {
        setNotice({ seconds: agent?.bufferSeconds ?? 0 });
      }
    } finally {
      if (!abort.signal.aborted) setBusy(false);
      if (controller.current === abort) controller.current = null;
    }
  }

  function clearLog() {
    setEntries([]);
    setDialogId(undefined);
    setNotice(null);
  }

  return (
    <div className="mx-auto flex max-w-[1240px] flex-col gap-6 px-4 py-8 md:px-10 md:pb-12">
      <header>
        <h1 className="text-[28px] font-extrabold tracking-tight">Симулятор входящих</h1>
        <p className="mt-1 text-sm text-secondary">
          Отправьте сообщение «от клиента» без реального WhatsApp
          и посмотрите, как агент его обработает
        </p>
      </header>
      <div className="grid min-w-0 grid-cols-1 items-start gap-6 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
        <InboundForm agents={agents} fields={fields} onChange={setFields} onSend={value => void send(value)}
          busy={busy} loading={loading} error={error} onRetry={() => void loadAgents()} />
        <EventLog entries={entries} dialogId={dialogId} notice={notice} onClear={clearLog} />
      </div>
    </div>
  );
}

export default function SimulatorPage() {
  return (
    <Suspense fallback={<p className="p-6 text-sm text-secondary">Загрузка симулятора…</p>}>
      <SimulatorScreen />
    </Suspense>
  );
}
