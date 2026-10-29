'use client';

import Link from 'next/link';
import { Button, buttonClasses } from '@/components/ui';

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center bg-background px-4 text-center">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-card border border-border bg-surface p-8">
        <span className="font-mono text-sm font-bold text-accent">404</span>
        <h1 className="text-2xl font-extrabold tracking-tight text-ink">
          404 · Страница не найдена
        </h1>
        <p className="text-sm leading-relaxed text-secondary">
          Возможно, ссылка устарела или страница была перемещена
        </p>
        <div className="mt-2 flex flex-wrap items-center justify-center gap-3">
          <Link href="/dashboard/agents" className={buttonClasses('primary')}>
            В панель управления
          </Link>
          <Button
            type="button"
            variant="ghost"
            onClick={() => window.history.back()}
          >
            Назад
          </Button>
        </div>
      </div>
    </div>
  );
}
