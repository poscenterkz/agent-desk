'use client';

import { useEffect } from 'react';
import Link from 'next/link';
import { Button, buttonClasses } from '@/components/ui';

export default function ErrorPage({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error(error);
  }, [error]);

  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-card border border-border bg-surface p-8">
        <span className="font-mono text-sm font-bold text-error-ink">500</span>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">
          Что-то пошло не так
        </h1>
        <p className="text-sm leading-relaxed text-secondary">
          Произошла непредвиденная ошибка при загрузке страницы.
          Попробуйте обновить страницу или вернуться
          в панель управления.
        </p>
        {process.env.NODE_ENV !== 'production' && error.message && (
          <p className="max-w-full break-words rounded bg-error/10 p-2 font-mono text-xs text-error-ink">
            {error.message}
          </p>
        )}
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Button type="button" onClick={() => reset()}>
            Попробовать снова
          </Button>
          <Link href="/dashboard/agents" className={buttonClasses('ghost')}>
            На главную
          </Link>
        </div>
      </div>
    </div>
  );
}
