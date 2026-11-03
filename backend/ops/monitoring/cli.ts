#!/usr/bin/env node
/**
 * Мониторинг Agent Desk — независимый CLI (не запускает Nest, не требует работающего API).
 *   check                 один проход проверок, JSON-снимок в stdout, уведомления НЕ отправляются, состояние не пишется
 *   run-once [--dry-run]  проверки + уведомления по правилам (по умолчанию MONITOR_NOTIFY не включён => dry-run)
 *   loop                  run-once каждые MONITOR_INTERVAL_SEC
 *   send-test --confirm   одно тестовое сообщение в Telegram (только при явном --confirm и MONITOR_NOTIFY=on)
 * Общие флаги: --profile full|external. Коды выхода check: 0 ok, 1 degraded, 3 not_configured, 2 неверная конфигурация.
 * run-once/loop (приоритет сверху вниз): 5 состояние нельзя прочитать/записать | 75 уже идёт другой проход | 4 доставка в Telegram
 * не удалась | 1 деградация | 3 not_configured (проверки ИЛИ не настроен Telegram) | 0 всё хорошо. send-test: 0 / 3 нет Telegram / 4 отказ.
 */
import { ConfigError, loadConfig } from './config';
import { defaultDeps, runChecks } from './checks';
import { runOnce, sendTest } from './runner';

async function main(argv: string[]): Promise<number> {
  const cmd = argv[0] ?? 'check';
  const flag = (n: string) => argv.includes(n);
  const pi = argv.indexOf('--profile');
  let cfg;
  try { cfg = loadConfig(process.env, { profile: pi >= 0 ? argv[pi + 1] : undefined }); } catch (e) {
    if (e instanceof ConfigError) { console.error(e.message); return 2; }
    throw e;
  }
  if (cmd === 'check') {
    const snap = await runChecks(cfg, defaultDeps(cfg)); // только проверки: состояние не читается и не пишется, блокировок нет
    console.log(JSON.stringify(snap)); return snap.overall === 'ok' ? 0 : snap.overall === 'degraded' ? 1 : 3;
  }
  if (cmd === 'run-once') {
    const r = await runOnce(cfg, { dryRun: flag('--dry-run') });
    console.log(JSON.stringify({ ...r.snapshot, notify: r.notify, notifyCode: r.notifyCode, deliveryConfigured: r.deliveryConfigured, wouldSend: r.wouldSend, queued: r.queued, stateCorrupt: r.stateCorrupt }));
    return r.exitCode;
  }
  if (cmd === 'send-test') {
    if (!flag('--confirm') || !cfg.notifyEnabled) { console.error('send-test requires --confirm and MONITOR_NOTIFY=on'); return 2; }
    const r = await sendTest(cfg); console.log(JSON.stringify(r));
    return r.ok ? 0 : r.code === 'NOT_CONFIGURED' ? 3 : 4;
  }
  if (cmd === 'loop') {
    let stop = false;
    process.on('SIGTERM', () => { stop = true; }); process.on('SIGINT', () => { stop = true; });
    while (!stop) {
      try {
        const r = await runOnce(cfg, {});
        console.log(JSON.stringify({ t: r.snapshot.timestamp, overall: r.snapshot.overall, notify: r.notify, notifyCode: r.notifyCode }));
      } catch { console.error('RUN_FAILED'); }
      for (let i = 0; i < cfg.intervalSec && !stop; i++) await new Promise((res) => setTimeout(res, 1000));
    }
    return 0;
  }
  console.error('usage: cli.js check|run-once [--dry-run]|loop|send-test --confirm [--profile full|external]');
  return 2;
}

main(process.argv.slice(2)).then((c) => process.exit(c), () => { console.error('FATAL'); process.exit(1); });
