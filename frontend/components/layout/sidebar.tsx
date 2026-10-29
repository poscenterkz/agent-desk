'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import {
  BarChart3,
  BookOpen,
  Bot,
  FlaskConical,
  KeyRound,
  Megaphone,
  Menu,
  MessageCircle,
  Users,
  X,
} from 'lucide-react';
import { api, clearSession } from '@/lib/api';
import type { User } from '@/lib/types';

const desktopNavItems = [
  { label: 'Диалоги', href: '/dashboard/dialogs', Icon: MessageCircle },
  { label: 'Агенты', href: '/dashboard/agents', Icon: Bot },
  { label: 'Знания', href: '/dashboard/knowledge', Icon: BookOpen },
  { label: 'Рассылки', href: '/dashboard/campaigns', Icon: Megaphone },
  { label: 'Аналитика', href: '/dashboard/analytics', Icon: BarChart3 },
  { label: 'Провайдеры ИИ', href: '/dashboard/ai-providers', Icon: KeyRound },
  { label: 'Симулятор', href: '/dashboard/simulator', Icon: FlaskConical },
  { label: 'Команда', href: '/dashboard/team', Icon: Users },
];

const mobileTabItems = [
  { label: 'Диалоги', href: '/dashboard/dialogs', Icon: MessageCircle },
  { label: 'Агенты', href: '/dashboard/agents', Icon: Bot },
  { label: 'Знания', href: '/dashboard/knowledge', Icon: BookOpen },
  { label: 'Аналитика', href: '/dashboard/analytics', Icon: BarChart3 },
];

const sheetNavItems = [
  { label: 'Рассылки', href: '/dashboard/campaigns', Icon: Megaphone },
  { label: 'Провайдеры ИИ', href: '/dashboard/ai-providers', Icon: KeyRound },
  { label: 'Симулятор', href: '/dashboard/simulator', Icon: FlaskConical },
  { label: 'Команда', href: '/dashboard/team', Icon: Users },
];

const roles: Record<string, string> = {
  OWNER: 'Владелец',
  ADMIN: 'Администратор',
  OPERATOR: 'Оператор',
};

export function Sidebar({
  user,
  error,
  isChatOpenOnMobile,
}: {
  user: User | null;
  error: string;
  isChatOpenOnMobile?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [sheetOpen, setSheetOpen] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeButtonRef = useRef<HTMLButtonElement>(null);

  const org = user?.organizations[0];

  const chatOpen =
    isChatOpenOnMobile ??
    (pathname === '/dashboard/dialogs' && Boolean(searchParams?.get('id')));

  const isMoreActive =
    pathname.startsWith('/dashboard/campaigns') ||
    pathname.startsWith('/dashboard/ai-providers') ||
    pathname.startsWith('/dashboard/simulator') ||
    pathname.startsWith('/dashboard/team');

  async function logout() {
    try {
      await api.logout();
    } catch {
      // Continue with local sign-out if API call fails
    }
    clearSession();
    router.replace('/login');
  }

  function closeSheet() {
    setSheetOpen(false);
    requestAnimationFrame(() => {
      moreButtonRef.current?.focus();
    });
  }

  useEffect(() => {
    setSheetOpen(false);
  }, [pathname]);

  useEffect(() => {
    if (!sheetOpen) return;

    requestAnimationFrame(() => {
      closeButtonRef.current?.focus();
    });

    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closeSheet();
        return;
      }
      if (event.key === 'Tab') {
        const sheet = sheetRef.current;
        if (!sheet) return;
        const focusable = sheet.querySelectorAll<HTMLElement>(
          'button:not([disabled]), [href], input:not([disabled]), ' +
            'select:not([disabled]), textarea:not([disabled]), ' +
            '[tabindex]:not([tabindex="-1"])',
        );
        if (!focusable || focusable.length === 0) {
          event.preventDefault();
          return;
        }
        const first = focusable[0];
        const last = focusable[focusable.length - 1];

        if (event.shiftKey) {
          if (
            document.activeElement === first ||
            !sheet.contains(document.activeElement)
          ) {
            event.preventDefault();
            last.focus();
          }
        } else {
          if (
            document.activeElement === last ||
            !sheet.contains(document.activeElement)
          ) {
            event.preventDefault();
            first.focus();
          }
        }
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.body.style.overflow = prevOverflow;
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [sheetOpen]);

  return (
    <>
      {/* Desktop Sidebar (md+) */}
      <aside
        className={
          'hidden md:flex md:w-[220px] md:min-h-screen md:shrink-0 ' +
          'md:flex-col md:gap-6 md:border-r md:border-border ' +
          'md:bg-surface md:px-4 md:py-5'
        }
      >
        <div className="flex items-center gap-2.5 px-2">
          <span
            aria-hidden="true"
            className={
              'flex h-8 w-8 items-center justify-center ' +
              'rounded-control bg-accent text-sm font-extrabold text-white'
            }
          >
            AD
          </span>
          <div className="flex min-w-0 flex-col">
            <span className="text-[15px] font-extrabold text-ink">
              Agent Desk
            </span>
            <span className="truncate text-xs text-secondary">
              {org?.name || (error ? 'Профиль недоступен' : 'Загрузка…')}
            </span>
          </div>
        </div>

        <nav aria-label="Разделы" className="flex flex-col gap-0.5">
          {desktopNavItems.map(({ label, href, Icon }) => {
            const active =
              pathname === href || pathname.startsWith(`${href}/`);
            const base =
              'flex min-h-11 shrink-0 items-center gap-2.5 rounded-control px-3 ' +
              'text-sm font-semibold transition-colors';
            return (
              <Link
                key={href}
                href={href}
                aria-current={active ? 'page' : undefined}
                className={
                  base +
                  ' ' +
                  (active
                    ? 'bg-accent-soft text-accent'
                    : 'text-tertiary hover:bg-background')
                }
              >
                <Icon size={18} aria-hidden="true" />
                {label}
              </Link>
            );
          })}
        </nav>

        <div className="mt-auto flex flex-col items-start gap-2 border-t border-border px-2 pt-3">
          <span className="break-all text-[13px] font-semibold text-ink">
            {user?.email}
          </span>
          <span className="text-xs text-secondary">
            {org && `Роль: ${roles[org.role] || org.role}`}
          </span>
          <button
            type="button"
            onClick={() => void logout()}
            className="text-[13px] font-semibold text-accent hover:text-accent-hover"
          >
            Выйти
          </button>
          {error && (
            <span role="alert" className="text-xs text-error-ink">
              {error}
            </span>
          )}
        </div>
      </aside>

      {/* Mobile Tab Bar (only <md, hidden when chat is open on mobile) */}
      {!chatOpen && (
        <div
          className="fixed bottom-0 inset-x-0 z-30 border-t border-border bg-surface md:hidden"
          style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}
        >
          <nav aria-label="Разделы" className="grid grid-cols-5">
            {mobileTabItems.map(({ label, href, Icon }) => {
              const active =
                pathname === href || pathname.startsWith(`${href}/`);
              return (
                <Link
                  key={href}
                  href={href}
                  aria-current={active ? 'page' : undefined}
                  className={
                    'flex min-h-[56px] h-14 flex-col items-center justify-center ' +
                    'py-1 px-0.5 transition-colors ' +
                    (active
                      ? 'text-accent'
                      : 'text-secondary hover:text-ink')
                  }
                >
                  <Icon size={20} aria-hidden="true" />
                  <span
                    className={
                      'mt-1 text-[11px] font-semibold ' +
                      'leading-none truncate max-w-full'
                    }
                  >
                    {label}
                  </span>
                </Link>
              );
            })}

            <button
              ref={moreButtonRef}
              type="button"
              aria-label="Ещё"
              aria-current={isMoreActive ? 'page' : undefined}
              aria-expanded={sheetOpen}
              aria-controls="mobile-more-sheet"
              onClick={() => setSheetOpen(true)}
              className={
                'flex min-h-[56px] h-14 flex-col items-center justify-center ' +
                'py-1 px-0.5 transition-colors ' +
                (sheetOpen || isMoreActive
                  ? 'text-accent'
                  : 'text-secondary hover:text-ink')
              }
            >
              <Menu size={20} aria-hidden="true" />
              <span
                className={
                  'mt-1 text-[11px] font-semibold ' +
                  'leading-none truncate max-w-full'
                }
              >
                Ещё
              </span>
            </button>
          </nav>
        </div>
      )}

      {/* Mobile «Ещё» Bottom Sheet */}
      {sheetOpen && (
        <div
          className="fixed inset-0 z-50 flex flex-col justify-end bg-ink/50 md:hidden"
          onClick={event => {
            if (event.target === event.currentTarget) closeSheet();
          }}
        >
          <div
            ref={sheetRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="mobile-more-title"
            id="mobile-more-sheet"
            className={
              'w-full max-h-[85vh] overflow-y-auto rounded-t-card ' +
              'border-t border-border bg-surface p-5 shadow-2xl'
            }
            style={{
              paddingBottom:
                'calc(1.25rem + env(safe-area-inset-bottom, 0px))',
            }}
          >
            {/* Header: Logo, Organization, and Close Button */}
            <div className="flex items-center justify-between border-b border-border pb-4">
              <div className="flex items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className={
                    'flex h-8 w-8 items-center justify-center ' +
                    'rounded-control bg-accent text-sm font-extrabold text-white'
                  }
                >
                  AD
                </span>
                <div className="flex min-w-0 flex-col">
                  <span
                    id="mobile-more-title"
                    className="text-[15px] font-extrabold text-ink"
                  >
                    Agent Desk
                  </span>
                  <span className="truncate text-xs text-secondary">
                    {org?.name ||
                      (error ? 'Профиль недоступен' : 'Загрузка…')}
                  </span>
                </div>
              </div>
              <button
                ref={closeButtonRef}
                type="button"
                aria-label="Закрыть"
                onClick={closeSheet}
                className={
                  'flex h-9 w-9 items-center justify-center ' +
                  'rounded-control border border-field text-secondary ' +
                  'hover:text-ink'
                }
              >
                <X size={18} aria-hidden="true" />
              </button>
            </div>

            {/* Profile info */}
            <div className="mt-3 flex flex-col gap-0.5 border-b border-border pb-3">
              <span className="break-all text-[14px] font-bold text-ink">
                {user?.email || 'Профиль недоступен'}
              </span>
              {org && (
                <span className="text-xs text-secondary">
                  Роль: {roles[org.role] || org.role}
                </span>
              )}
            </div>

            {/* Sections outside the mobile tab bar */}
            <div className="mt-3 flex flex-col gap-1">
              <span className="text-xs font-bold text-secondary uppercase tracking-wider px-1">
                Разделы
              </span>
              {sheetNavItems.map(({ label, href, Icon }) => {
                const active =
                  pathname === href || pathname.startsWith(`${href}/`);
                return (
                  <Link
                    key={href}
                    href={href}
                    onClick={closeSheet}
                    className={
                      'flex min-h-11 items-center gap-3 rounded-control px-3 text-sm font-semibold ' +
                      (active
                        ? 'bg-accent-soft text-accent'
                        : 'text-ink hover:bg-background')
                    }
                  >
                    <Icon size={18} aria-hidden="true" />
                    {label}
                  </Link>
                );
              })}
            </div>

            {error && (
              <span role="alert" className="mt-2 text-xs text-error-ink">
                {error}
              </span>
            )}

            <button
              type="button"
              onClick={() => {
                closeSheet();
                void logout();
              }}
              className={
                'mt-4 flex min-h-11 w-full items-center justify-center ' +
                'rounded-control border border-border text-[13px] ' +
                'font-semibold text-accent hover:bg-accent-soft'
              }
            >
              Выйти
            </button>
          </div>
        </div>
      )}
    </>
  );
}
