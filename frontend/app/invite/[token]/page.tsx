'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { Button, Card, Input } from '@/components/ui';
import { api, setSession } from '@/lib/api';
import type { PublicInvitation } from '@/lib/types';

export default function InviteAcceptPage() {
  const params = useParams();
  const router = useRouter();
  const token = typeof params?.token === 'string' ? params.token : '';

  const [invitation, setInvitation] = useState<PublicInvitation | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');

  useEffect(() => {
    if (!token) {
      setError('Недействительная ссылка приглашения');
      setLoading(false);
      return;
    }

    let isMounted = true;
    api
      .getPublicInvitation(token)
      .then(res => {
        if (!isMounted) return;
        setInvitation(res);
      })
      .catch(err => {
        if (!isMounted) return;
        setError(
          err instanceof Error ? err.message : 'Приглашение не найдено',
        );
      })
      .finally(() => {
        if (isMounted) setLoading(false);
      });

    return () => {
      isMounted = false;
    };
  }, [token]);

  async function handleAccept(e: React.FormEvent) {
    e.preventDefault();
    if (!password.trim()) return;

    if (!invitation?.userExists && password.length < 8) {
      setSubmitError('Пароль должен быть не короче 8 символов');
      return;
    }

    setSubmitting(true);
    setSubmitError('');

    try {
      const res = await api.acceptInvitation(token, password);
      setSession(res);
      router.replace('/dashboard/dialogs');
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Не удалось принять приглашение',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const roleName =
    invitation?.role === 'ADMIN' ? 'Администратор' : 'Оператор';

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background p-4 sm:p-6">
      <div className="mb-6 flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex h-9 w-9 items-center justify-center rounded-control bg-accent text-base font-extrabold text-white"
        >
          AD
        </span>
        <span className="text-xl font-extrabold text-ink">Agent Desk</span>
      </div>

      <Card className="w-full max-w-md p-6 sm:p-8">
        {loading ? (
          <p className="text-center text-sm text-secondary">
            Загрузка приглашения…
          </p>
        ) : error || !invitation ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <h1 className="text-lg font-bold text-ink">
              Приглашение недоступно
            </h1>
            <p className="text-sm text-secondary">
              {error || 'Приглашение не найдено'}
            </p>
            <Link
              href="/login"
              className="text-sm font-semibold text-accent hover:underline"
            >
              На страницу входа
            </Link>
          </div>
        ) : invitation.status !== 'pending' ? (
          <div className="flex flex-col items-center gap-4 text-center">
            <h1 className="text-lg font-bold text-ink">
              Приглашение недействительно
            </h1>
            <p className="text-sm text-secondary">
              {invitation.status === 'expired'
                ? 'Срок действия приглашения истёк (7 дней).'
                : invitation.status === 'accepted'
                ? 'Это приглашение уже было принято.'
                : 'Приглашение было отозвано администратором.'}
            </p>
            <Link
              href="/login"
              className="text-sm font-semibold text-accent hover:underline"
            >
              На страницу входа
            </Link>
          </div>
        ) : (
          <form onSubmit={handleAccept} className="flex flex-col gap-4">
            <div className="flex flex-col gap-1 text-center">
              <h1 className="text-xl font-extrabold text-ink">
                Присоединиться к команде
              </h1>
              <p className="text-xs text-secondary">
                Вас пригласили в «{invitation.organizationName}» как {roleName}
              </p>
            </div>

            <label className="text-xs font-semibold text-secondary">
              Email
              <Input
                readOnly
                value={invitation.email}
                className="mt-1 bg-background text-secondary"
              />
            </label>

            <label className="text-xs font-semibold text-secondary">
              {invitation.userExists
                ? 'Пароль от вашего аккаунта'
                : 'Придумайте пароль'}
              <Input
                type="password"
                required
                minLength={invitation.userExists ? undefined : 8}
                value={password}
                onChange={e => setPassword(e.target.value)}
                placeholder="••••••••"
                className="mt-1"
                disabled={submitting}
              />
              {!invitation.userExists && (
                <span className="mt-1 block text-[11px] text-secondary">
                  Не короче 8 символов
                </span>
              )}
            </label>

            {submitError && (
              <p role="alert" className="text-xs text-error-ink">
                {submitError}
              </p>
            )}

            <Button type="submit" disabled={submitting} className="mt-2 w-full">
              {submitting ? 'Присоединение…' : 'Присоединиться'}
            </Button>

            <div className="mt-2 text-center">
              <Link
                href="/login"
                className="text-xs text-secondary hover:text-ink"
              >
                Уже есть другой аккаунт? Войти
              </Link>
            </div>
          </form>
        )}
      </Card>
    </div>
  );
}
