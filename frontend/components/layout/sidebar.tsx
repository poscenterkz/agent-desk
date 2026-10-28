'use client';

import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { Bot, FlaskConical, MessageCircle, UserRound } from 'lucide-react';
import { api, clearSession } from '@/lib/api';
import type { User } from '@/lib/types';

const items = [
  { label: 'Агенты', href: '/dashboard/agents', Icon: Bot },
  { label: 'Диалоги', href: '/dashboard/dialogs', Icon: MessageCircle },
  { label: 'Симулятор', href: '/dashboard/simulator', Icon: FlaskConical },
];
const roles: Record<string, string> = {
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
  OPERATOR: 'Оператор',
};

export function Sidebar({ user, error }: { user: User | null; error: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);
  const profileButtonRef = useRef<HTMLButtonElement>(null);
  const org = user?.organizations[0];
  const shell = 'flex shrink-0 flex-col gap-1.5 border-b border-border bg-surface px-4 py-1.5';
  const account = 'flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-border px-2 pt-3';
  const accountDesktop = 'md:mt-auto md:flex-col md:items-start md:gap-2';
  const logo = 'flex h-8 w-8 items-center justify-center rounded-control bg-accent text-sm font-extrabold text-white';
  const desktop = 'md:min-h-screen md:w-[220px] md:gap-6 md:border-b-0 md:border-r md:py-5';

  async function logout() {
    try {
      await api.logout();
    } catch {
      // Continue with local sign-out if the API is unavailable.
    }
    clearSession();
    router.replace('/login');
  }

  useEffect(() => {
    if (!profileOpen) return;
    function onPointerDown(event: PointerEvent) {
      if (event.target instanceof Node && !profileRef.current?.contains(event.target)) {
        setProfileOpen(false);
        if (profileRef.current?.contains(document.activeElement)) {
          profileButtonRef.current?.focus({ preventScroll: true });
        }
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      setProfileOpen(false);
      profileButtonRef.current?.focus({ preventScroll: true });
    }
    document.addEventListener('pointerdown', onPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [profileOpen]);

  return (
    <aside className={`${shell} ${desktop}`}>
      <div className="flex min-h-11 items-center gap-2.5 px-2 md:min-h-0">
        <span
          aria-hidden="true"
          className={logo}
        >
          AD
        </span>
        <div className="flex min-w-0 flex-col">
          <span className="text-[15px] font-extrabold">Agent Desk</span>
          <span className="truncate text-xs text-secondary">
            {org?.name || (error ? 'Профиль недоступен' : 'Загрузка…')}
          </span>
        </div>
        <div ref={profileRef} className="relative ml-auto md:hidden">
          <button
            ref={profileButtonRef}
            type="button"
            aria-label="Меню профиля"
            aria-expanded={profileOpen}
            aria-controls="mobile-profile-menu"
            onClick={() => setProfileOpen(open => !open)}
            className="flex h-11 w-11 items-center justify-center rounded-control border border-field"
          >
            <UserRound size={18} aria-hidden="true" />
          </button>
          <div
            id="mobile-profile-menu"
            className={`absolute right-0 top-full z-50 mt-2 w-64 flex-col gap-2 rounded-control
              border border-border bg-surface p-4 shadow-lg ${profileOpen ? 'flex' : 'hidden'}`}
          >
            <span className="break-all text-[13px] font-semibold">
              {user?.email || 'Профиль недоступен'}
            </span>
            {org && (
              <span className="text-xs text-secondary">
                Роль: {roles[org.role] || org.role}
              </span>
            )}
            {error && <span role="alert" className="text-xs text-error-ink">{error}</span>}
            <button
              type="button"
              onClick={() => {
                setProfileOpen(false);
                void logout();
              }}
              className="min-h-11 text-left text-[13px] font-semibold text-accent hover:text-accent-hover"
            >
              Выйти
            </button>
          </div>
        </div>
      </div>
      <nav aria-label="Разделы" className="flex gap-0.5 overflow-x-auto md:flex-col">
        {items.map(({ label, href, Icon }) => {
          const active = pathname === href || pathname.startsWith(`${href}/`);
          const base = 'flex min-h-11 shrink-0 items-center gap-2.5 rounded-control px-3 text-sm font-semibold';
          return (
            <Link
              key={href}
              href={href}
              aria-current={active ? 'page' : undefined}
              className={`${base} ${active ? 'bg-accent-soft text-accent' : 'text-tertiary hover:bg-background'}`}
            >
              <Icon size={18} aria-hidden="true" />
              {label}
            </Link>
          );
        })}
      </nav>
      <div className={`${account} ${accountDesktop} hidden md:flex`}>
        <span className="break-all text-[13px] font-semibold">{user?.email}</span>
        <span className="text-xs text-secondary">{org && `Роль: ${roles[org.role] || org.role}`}</span>
        <button
          type="button"
          onClick={() => void logout()}
          className="min-h-11 text-[13px] font-semibold text-accent hover:text-accent-hover md:min-h-0"
        >
          Выйти
        </button>
        {error && <span role="alert" className="text-xs text-error-ink">{error}</span>}
      </div>
    </aside>
  );
}
