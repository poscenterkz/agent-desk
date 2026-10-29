'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { api, setSession } from '@/lib/api';
import { Button, Input } from '@/components/ui';

export default function LoginPage() {
  const router = useRouter();
  const [register, setRegister] = useState(false);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [organizationName, setOrganizationName] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  // The landing page links here with ?mode=register&org=<name>
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'register') setRegister(true);
    const org = params.get('org');
    if (org) setOrganizationName(org.slice(0, 120));
  }, []);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError('');
    setLoading(true);
    try {
      const result = register
        ? await api.register(email, password, organizationName)
        : await api.login(email, password);
      setSession(result);
      router.replace('/dashboard/agents');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Не удалось выполнить запрос');
    } finally {
      setLoading(false);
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
        <p className="text-[13px] text-whatsapp-disconnected">MVP · локальная сборка</p>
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
                onClick={() => {
                  setRegister(value);
                  setError('');
                }}
                className={`min-h-11 flex-1 rounded-md text-sm font-bold ${
                  register === value ? 'bg-surface text-ink shadow-sm' : 'text-secondary'
                }`}
              >
                {value ? 'Регистрация' : 'Вход'}
              </button>
            ))}
          </div>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
            Email
            <Input
              type="email"
              placeholder="you@company.ru"
              required
              autoComplete="email"
              value={email}
              onChange={e => setEmail(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
            Пароль
            <Input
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
            <label className="flex flex-col gap-1.5 text-[13px] font-semibold text-tertiary">
              Название организации
              <Input
                placeholder="ООО «Ромашка»"
                minLength={2}
                required
                value={organizationName}
                onChange={e => setOrganizationName(e.target.value)}
              />
              <span className="text-xs font-normal text-secondary">
                Вы станете владельцем организации.
                Коллег можно пригласить позже.
              </span>
            </label>
          )}
          {error && (
            <div role="alert" className="rounded-control bg-error px-3 py-2.5 text-[13px] text-error-dark">
              {error}
            </div>
          )}
          <Button type="submit" disabled={loading}>
            {loading ? 'Загрузка…' : register ? 'Зарегистрироваться' : 'Войти'}
          </Button>
        </form>
      </section>
    </main>
  );
}
