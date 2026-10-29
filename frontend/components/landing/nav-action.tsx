'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { getToken } from '@/lib/api';

// Signed-in visitors get a way back to the panel instead of sign-up.
export function NavAction() {
  const [signedIn, setSignedIn] = useState(false);
  useEffect(() => setSignedIn(Boolean(getToken())), []);

  const base = 'inline-flex min-h-10 items-center rounded-md px-4 text-[15px] font-bold transition-colors';
  if (signedIn) {
    return (
      <Link href="/dashboard/agents" className={`${base} bg-accent text-white hover:bg-accent-hover`}>
        Открыть кабинет
      </Link>
    );
  }
  return (
    <span className="flex items-center gap-1">
      <Link href="/login" className={`${base} text-ink hover:bg-[#E7EAEE]`}>Войти</Link>
      <Link href="/login?mode=register" className={`${base} bg-accent text-white hover:bg-accent-hover`}>
        Попробовать
      </Link>
    </span>
  );
}
