'use client';

import { Suspense, useEffect, useState } from 'react';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { Sidebar } from '@/components/layout/sidebar';
import { api, getToken } from '@/lib/api';
import type { User } from '@/lib/types';

function DashboardContent({
  user,
  error,
  children,
}: {
  user: User | null;
  error: string;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const isChatOpenOnMobile =
    pathname === '/dashboard/dialogs' && Boolean(searchParams.get('id'));

  return (
    <div className="flex h-dvh flex-col md:flex-row">
      <Sidebar
        user={user}
        error={error}
        isChatOpenOnMobile={isChatOpenOnMobile}
      />
      <main
        className={
          'min-h-0 min-w-0 flex-1 overflow-y-auto ' +
          (isChatOpenOnMobile
            ? ''
            : 'pb-[calc(56px+env(safe-area-inset-bottom,0px))] ') +
          'md:pb-0'
        }
      >
        {children}
      </main>
    </div>
  );
}

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const router = useRouter();
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!getToken()) {
      router.replace('/login');
      return;
    }
    api
      .me()
      .then(setUser)
      .catch((err: unknown) => {
        setError(
          err instanceof Error
            ? err.message
            : 'Не удалось загрузить профиль',
        );
      });
  }, [router]);

  return (
    <Suspense fallback={null}>
      <DashboardContent user={user} error={error}>
        {children}
      </DashboardContent>
    </Suspense>
  );
}
