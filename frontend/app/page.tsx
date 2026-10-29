import type { Metadata } from 'next';
import Link from 'next/link';
import { CapabilityList } from '@/components/landing/capability-list';
import { ChatDemo } from '@/components/landing/chat-demo';
import { CompareTable } from '@/components/landing/compare-table';
import { CtaDialog } from '@/components/landing/cta-dialog';
import { FaqIndex } from '@/components/landing/faq-index';
import { HowPinned } from '@/components/landing/how-pinned';
import { NavAction } from '@/components/landing/nav-action';
import { OutputsShowcase } from '@/components/landing/outputs-showcase';
import { Reveal } from '@/components/landing/reveal';

export const metadata: Metadata = {
  title: { absolute: 'Agent Desk — ИИ-агент, который отвечает клиентам в WhatsApp' },
  description:
    'ИИ-агент ведёт переписку в WhatsApp по вашим ценам и правилам, записывает клиентов, '
    + 'напоминает о себе и передаёт сложные вопросы человеку.',
};

const PAGE = 'mx-auto w-full max-w-[1440px] px-4 sm:px-8';

export default function LandingPage() {
  return (
    <div className="bg-background text-ink">
      <Reveal />
      <header className={`${PAGE} flex h-16 items-center justify-between gap-4`}>
        <Link href="/" className="text-[17px] font-extrabold tracking-[-0.02em]">Agent Desk</Link>
        <nav aria-label="Разделы" className="hidden items-center gap-6 text-[15px] md:flex">
          <a href="#how" className="hover:text-accent">Как это работает</a>
          <a href="#more" className="hover:text-accent">Возможности</a>
          <a href="#faq" className="hover:text-accent">Вопросы</a>
        </nav>
        <NavAction />
      </header>

      <main>
        {/* Hero: one sentence split by the live chat */}
        <section className={`${PAGE} relative pb-10 pt-6 lg:flex lg:min-h-[calc(100svh-64px)] lg:items-center lg:pb-8`}>
          <h1
            className="text-[9vw] font-extrabold leading-[1.02] tracking-[-0.035em] sm:text-[48px] lg:absolute
              lg:pointer-events-none lg:inset-x-8 lg:top-[38%] lg:z-10 lg:flex lg:justify-between lg:text-[clamp(40px,3.6vw,60px)]"
          >
            <span className="block">Ответит клиенту</span>
            <span className="sr-only"> в WhatsApp, </span>
            <span className="block text-right">пока вы заняты</span>
          </h1>
          <div
            className="relative mt-6 h-[min(540px,130vw)] lg:mx-auto lg:mt-0 lg:h-[min(600px,76svh)] lg:w-[min(420px,30vw)]"
          >
            <ChatDemo />
          </div>
          <div className="mt-8 max-w-[34ch] lg:absolute lg:bottom-8 lg:left-8 lg:mt-0">
            <p className="text-[18px] leading-[1.5] text-ink">
              Agent Desk: ИИ-агент для WhatsApp. Отвечает по вашим ценам и правилам, записывает клиентов
              и зовёт человека, когда нужно.
            </p>
            <Link
              href="/login?mode=register"
              className="mt-5 inline-flex min-h-12 items-center rounded-md bg-accent px-6 text-[16px] font-bold text-white
                transition-colors hover:bg-accent-hover active:scale-[0.98]"
            >
              Создать агента
            </Link>
          </div>
          <p className="mt-6 max-w-[30ch] text-[15px] leading-snug text-secondary lg:absolute lg:bottom-8 lg:right-8
            lg:mt-0 lg:text-right">
            Это живой пример: напишите в чат как клиент стоматологии.
          </p>
        </section>

        <section className={`${PAGE} pt-[120px] lg:pt-[200px]`} aria-label="Сценарии переписки">
          <OutputsShowcase />
        </section>

        <section className={`${PAGE} pt-[120px] lg:pt-[200px]`}>
          <CompareTable />
        </section>

        <section id="how" className={`${PAGE} pt-[120px] lg:pt-[200px]`}>
          <HowPinned />
        </section>

        <section id="more" className={`${PAGE} pt-[120px] lg:pt-[160px]`}>
          <CapabilityList />
        </section>

        <section id="faq" className={`${PAGE} pt-[120px] lg:pt-[200px]`}>
          <FaqIndex />
        </section>

        <section className="mt-[120px] bg-accent text-white lg:mt-[200px]">
          <div className={`${PAGE} grid items-center gap-10 py-[88px] lg:grid-cols-12 lg:py-[140px]`}>
            <div className="lg:col-span-5" data-reveal>
              <h2 className="text-[13vw] font-extrabold leading-[0.95] tracking-[-0.04em] sm:text-[clamp(56px,7vw,112px)]">
                Начните сегодня
              </h2>
              <p className="mt-6 max-w-[36ch] text-[17px] leading-relaxed text-white">
                После кнопки вы зарегистрируетесь и получите пустого агента. Подключите номер по QR и проверьте ответы
                в симуляторе, прежде чем пустить его к клиентам.
              </p>
            </div>
            <div className="flex lg:col-span-6 lg:col-start-7 lg:justify-end" data-reveal>
              <CtaDialog />
            </div>
          </div>
        </section>
      </main>

      <footer className={`${PAGE} pb-6 pt-[160px] text-[15px]`}>
        <div className="flex flex-col gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-baseline">
          <span className="text-secondary">Agent Desk, ИИ-агенты для WhatsApp</span>
          <span className="flex flex-wrap gap-6">
            <a href="#how" className="text-ink hover:text-accent">Как это работает</a>
            <a href="#faq" className="text-ink hover:text-accent">Вопросы</a>
            <Link href="/login" className="text-ink hover:text-accent">Войти</Link>
          </span>
          <span className="text-secondary sm:text-right">© {new Date().getFullYear()} Agent Desk</span>
        </div>
      </footer>
    </div>
  );
}
