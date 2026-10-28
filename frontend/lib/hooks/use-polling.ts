'use client';

import { useCallback, useEffect, useRef } from 'react';

export function usePolling(fn: () => Promise<void>, intervalMs: number, enabled: boolean) {
  const latest = useRef(fn);
  const inFlight = useRef<Promise<void> | null>(null);
  latest.current = fn;

  const run = useCallback(async (wait = false, visibleOnly = false) => {
    if (wait) {
      while (inFlight.current) await inFlight.current;
    } else if (inFlight.current) {
      return;
    }
    if (visibleOnly && document.visibilityState !== 'visible') return;
    const request = latest.current();
    inFlight.current = request;
    try {
      await request;
    } finally {
      if (inFlight.current === request) inFlight.current = null;
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    if (document.visibilityState === 'visible') void run(true, true);
    const tick = () => {
      if (document.visibilityState === 'visible') void run();
    };
    const timer = window.setInterval(tick, intervalMs);
    document.addEventListener('visibilitychange', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [enabled, fn, intervalMs, run]);

  return useCallback(() => run(true), [run]);
}
