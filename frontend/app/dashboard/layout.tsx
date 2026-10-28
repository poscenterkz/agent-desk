'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Sidebar } from '@/components/layout/sidebar';
import { api, getToken } from '@/lib/api';
import type { User } from '@/lib/types';

export default function DashboardLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    api.me().then(setUser).catch((err: unknown) => {
      setError(err instanceof Error ? err.message : 'Не удалось загрузить профиль');
    });
  }, [router]);

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <Sidebar user={user} error={error} />
      <main className="min-h-0 min-w-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
