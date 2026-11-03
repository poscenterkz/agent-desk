'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { ApiError, api, setSession } from '@/lib/api';
import { Button, Input } from '@/components/ui';

const LOGIN_LOCK_KEY = 'ad_auth_lock_login';
const REGISTER_LOCK_KEY = 'ad_auth_lock_register';

function getStoredDeadline(key: string): number | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const val = Number(raw);
    if (Number.isFinite(val) && val > Date.now()) {
      return val;
    }
    sessionStorage.removeItem(key);
    return null;
  } catch {
    return null;
  }
}

function setStoredDeadline(key: string, deadline: number | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (deadline && deadline > Date.now()) {
      sessionStorage.setItem(key, String(deadline));
    } else {
      sessionStorage.removeItem(key);
    }
  } catch {
    // Ignore storage errors in restricted browser contexts.
  }
}

function formatRetryCountdown(totalSeconds: number): string {
  const safeSeconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

export default function LoginPage() {
  const router = useRouter();
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');

  const [loginError, setLoginError] = useState('');
  const [registerError, setRegisterError] = useState('');

  // Initial lock states are null on both server and initial client render to match SSR markup.
  const [loginLockUntil, setLoginLockUntil] = useState<number | null>(null);
  const [registerLockUntil, setRegisterLockUntil] = useState<number | null>(null);

  const [isReady, setIsReady] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [now, setNow] = useState(() => Date.now());

  const isReadyRef = useRef(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);
  const loginLockUntilRef = useRef<number | null>(null);
  const registerLockUntilRef = useRef<number | null>(null);

  // Restore locks from sessionStorage after mount (prevents SSR / client hydration mismatch).
  useEffect(() => {
    mountedRef.current = true;
    try {
      const current = Date.now();
      const storedLogin = getStoredDeadline(LOGIN_LOCK_KEY);
      const storedRegister = getStoredDeadline(REGISTER_LOCK_KEY);
      if (storedLogin) {
        setLoginLockUntil(storedLogin);
        loginLockUntilRef.current = storedLogin;
      }
      if (storedRegister) {
        setRegisterLockUntil(storedRegister);
        registerLockUntilRef.current = storedRegister;
      }
      setNow(current);
    } catch {
      // Ignore storage errors in restricted browser contexts.
    } finally {
      setIsReady(true);
      isReadyRef.current = true;
    }

    return () => {
      mountedRef.current = false;
    };
  }, []);

  // The landing page links here with ?mode=register&org=<name>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'register') setRegister(true);
    const org = params.get('org');
    if (org) setOrganizationName(org.slice(0, 120));
  }, []);

  // Update timer every 500ms when a rate limit is active.
  useEffect(() => {
    const hasActiveLock =
      (loginLockUntil !== null && loginLockUntil > Date.now()) ||
      (registerLockUntil !== null && registerLockUntil > Date.now());

    if (!hasActiveLock) return;

    const interval = window.setInterval(() => {
      const current = Date.now();
      setNow(current);

      if (loginLockUntilRef.current !== null && current >= loginLockUntilRef.current) {
        loginLockUntilRef.current = null;
        setLoginLockUntil(null);
        setStoredDeadline(LOGIN_LOCK_KEY, null);
      }
      if (registerLockUntilRef.current !== null && current >= registerLockUntilRef.current) {
        registerLockUntilRef.current = null;
        setRegisterLockUntil(null);
        setStoredDeadline(REGISTER_LOCK_KEY, null);
      }
    }, 500);

    return () => {
      window.clearInterval(interval);
    };
  }, [loginLockUntil, registerLockUntil]);

  // Sync remaining time on tab focus so background tabs do not stretch waiting.
  useEffect(() => {
    const onSync = () => {
      const current = Date.now();
      setNow(current);

      if (loginLockUntilRef.current !== null && current >= loginLockUntilRef.current) {
        loginLockUntilRef.current = null;
        setLoginLockUntil(null);
        setStoredDeadline(LOGIN_LOCK_KEY, null);
      }
      if (registerLockUntilRef.current !== null && current >= registerLockUntilRef.current) {
        registerLockUntilRef.current = null;
        setRegisterLockUntil(null);
        setStoredDeadline(REGISTER_LOCK_KEY, null);
      }
    };

    window.addEventListener('focus', onSync);
    window.addEventListener('visibilitychange', onSync);
    return () => {
      window.removeEventListener('focus', onSync);
      window.removeEventListener('visibilitychange', onSync);
    };
  }, [loginLockUntil, registerLockUntil]);

  const activeLockUntil = register ? registerLockUntil : loginLockUntil;
  const lockRemaining = activeLockUntil && activeLockUntil > now
    ? Math.ceil((activeLockUntil - now) / 1000)
    : 0;
  const isLocked = lockRemaining > 0;
  const currentError = register ? registerError : loginError;

  function handleTabChange(nextRegister: boolean) {
    setRegister(nextRegister);
    if (nextRegister) {
      setRegisterError('');
    } else {
      setLoginError('');
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!isReadyRef.current) {
      return;
    }

    const mode = register ? 'register' : 'login';
    const lockUntil = mode === 'register' ? registerLockUntilRef.current : loginLockUntilRef.current;
    const modeLocked = Boolean(lockUntil && lockUntil > Date.now());

    // Synchronous in-flight ref and lock check prevents duplicate submits including Enter key
    if (inFlightRef.current || modeLocked) {
      return;
    }

    inFlightRef.current = true;
    setIsSubmitting(true);

    if (mode === 'register') {
      setRegisterError('');
    } else {
      setLoginError('');
    }

    try {
      const result = mode === 'register'
        ? await api.register(email, password, organizationName)
        : await api.login(email, password);

      if (!mountedRef.current) {
        return;
      }

      setSession(result);
      loginLockUntilRef.current = null;
      registerLockUntilRef.current = null;
      setStoredDeadline(LOGIN_LOCK_KEY, null);
      setStoredDeadline(REGISTER_LOCK_KEY, null);
      router.replace('/dashboard/agents');
    } catch (err) {
      if (!mountedRef.current) {
        return;
      }

      const is429 = err instanceof ApiError && err.status === 429;
      const retrySec = is429 ? err.retryAfterSeconds : undefined;
      const message = err instanceof Error ? err.message : 'Не удалось выполнить запрос';
      const currentMoment = Date.now();

      // Immediately update now so first render after error computes exact retry seconds without stale gap
      setNow(currentMoment);

      if (mode === 'register') {
        if (typeof retrySec === 'number' && retrySec > 0) {
          const deadline = currentMoment + retrySec * 1000;
          registerLockUntilRef.current = deadline;
          setRegisterLockUntil(deadline);
          setStoredDeadline(REGISTER_LOCK_KEY, deadline);
          setRegisterError('');
        } else {
          setRegisterError(message);
        }
      } else {
        if (typeof retrySec === 'number' && retrySec > 0) {
          const deadline = currentMoment + retrySec * 1000;
          loginLockUntilRef.current = deadline;
          setLoginLockUntil(deadline);
          setStoredDeadline(LOGIN_LOCK_KEY, deadline);
          setLoginError('');
        } else {
          setLoginError(message);
        }
      }
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setIsSubmitting(false);
      }
    }
  }

  return (
    <main className="flex min-h-screen flex-col md:flex-row">
      <section
        className={[
          'flex flex-1 flex-col justify-between gap-12 bg-ink px-6 py-10 text-background',
          'md:min-h-screen md:px-16 md:py-14',
        ].join(' ')}
      >
        <div className="flex items-center gap-3">
          <span
            aria-hidden="true"
            className={[
              'flex h-9 w-9 items-center justify-center rounded-control bg-accent',
              'text-sm font-extrabold text-white',
            ].join(' ')}
          >
            AD
          </span>
          <span className="text-lg font-extrabold">Agent Desk</span>
        </div>
        <div className="max-w-[520px] space-y-7">
          <h1 className="text-3xl font-extrabold leading-[1.15] tracking-tight md:text-[40px]">
            ИИ-агенты для WhatsApp, которые отвечают как люди
          </h1>
          <ul className="space-y-[18px] text-[15px] leading-normal text-field">
            <li className="flex gap-3">
              <span
                aria-hidden="true"
                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-whatsapp-connected"
              />
              <span>
                <strong className="text-white">Буфер сообщений</strong>{' '}
                склеивает «дробный ввод» клиента в один запрос к модели.
              </span>
            </li>
            <li className="flex gap-3">
              <span
                aria-hidden="true"
                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-whatsapp-connected"
              />
              <span>
                <strong className="text-white">Деление ответа</strong>{' '}
                отправляет длинный ответ несколькими сообщениями
                с паузами.
              </span>
            </li>
            <li className="flex gap-3">
              <span
                aria-hidden="true"
                className="mt-2 h-2 w-2 shrink-0 rounded-full bg-whatsapp-connected"
              />
              <span>
                <strong className="text-white">Оператор в любой момент</strong>{' '}
                перехватывает диалог, и ИИ встаёт на паузу.
              </span>
            </li>
          </ul>
        </div>
        <p className="text-[13px] text-whatsapp-disconnected">Agent Desk · MVP</p>
      </section>
      <section className="flex flex-1 items-center justify-center px-6 py-12">
        <form onSubmit={submit} className="flex w-full max-w-[400px] flex-col gap-5">
          <div>
            <h2 className="text-[26px] font-extrabold">
              {register ? 'Создать аккаунт' : 'Вход в кабинет'}
            </h2>
            <p className="mt-1 text-sm text-secondary">
              {register
                ? 'Организация создаётся автоматически'
                : 'Рады видеть снова'}
            </p>
          </div>
          <div className="flex gap-1 rounded-control bg-border p-1">
            {[false, true].map(value => (
              <button
                key={String(value)}
                type="button"
                aria-pressed={register === value}
                onClick={() => handleTabChange(value)}
                className={`min-h-11 flex-1 rounded-md text-sm font-bold ${
                  register === value ? 'bg-surface text-ink shadow-sm' : 'text-secondary'
                }`}
              >
                {value ? 'Регистрация' : 'Вход'}
              </button>
            ))}
          </div>
          <label htmlFor="login-email" className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
            Email
            <Input
              id="login-email"
              name="email"
              type="email"
              placeholder="you@company.ru"
              required
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>
          <label htmlFor="login-password" className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
            Пароль
            <Input
              id="login-password"
              name="password"
              type="password"
              placeholder="Минимум 8 символов"
              minLength={8}
              required
              autoComplete={register ? 'new-password' : 'current-password'}
              value={password}
              onChange={e => setPassword(e.target.value)}
            />
          </label>
          {register && (
            <label
              htmlFor="login-organization"
              className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary"
            >
              Название организации
              <Input
                id="login-organization"
                name="organizationName"
                placeholder="ООО «Ромашка»"
                minLength={2}
                required
                autoComplete="organization"
                value={organizationName}
                onChange={e => setOrganizationName(e.target.value)}
              />
              <span className="text-xs font-normal text-secondary">
                Вы станете владельцем организации.
                Коллег можно пригласить позже.
              </span>
            </label>
          )}
          {isLocked ? (
            <div className="rounded-control bg-error px-3 py-2.5 text-[13px] text-error-dark">
              <span role="alert">Слишком много попыток.</span>{' '}
              <span>
                Повторите через{' '}
                <span className="tabular-nums">
                  {formatRetryCountdown(lockRemaining)}.
                </span>
              </span>
            </div>
          ) : currentError ? (
            <div role="alert" className="rounded-control bg-error px-3 py-2.5 text-[13px] text-error-dark">
              {currentError}
            </div>
          ) : null}
          <Button type="submit" disabled={!isReady || isSubmitting || isLocked}>
            {isSubmitting ? 'Загрузка…' : register ? 'Зарегистрироваться' : 'Войти'}
          </Button>
        </form>
      </section>
    </main>
  );
}
