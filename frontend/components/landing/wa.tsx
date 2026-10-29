import type { ReactNode } from 'react';
import { cn } from '@/components/ui/cn';

// Pieces of a WhatsApp-style chat used by the landing page fragments.
// Inside these fragments the product's own conventions apply (borders, small radii).

export type ChatLine =
  | { kind: 'client'; text: string; time: string }
  | { kind: 'agent'; text: string; time: string; by?: string }
  | { kind: 'note'; text: string }
  | { kind: 'day'; text: string };

export function Bubble({ line }: { line: ChatLine }) {
  if (line.kind === 'day') {
    return (
      <p className="mx-auto my-1 rounded-md bg-white/80 px-2.5 py-1 text-[13px] text-[#54656F]">{line.text}</p>
    );
  }
  if (line.kind === 'note') {
    return (
      <p className="mx-auto my-1 max-w-[88%] rounded-md bg-[#FFF3C4] px-3 py-1.5 text-center text-[13px] leading-snug
        text-[#5B4A00]">
        {line.text}
      </p>
    );
  }
  const mine = line.kind === 'agent';
  return (
    <div className={cn('flex', mine ? 'justify-end' : 'justify-start')}>
      <div
        className={cn(
          'max-w-[82%] rounded-lg px-3 pb-1.5 pt-2 text-[15px] leading-snug text-[#111B21]',
          mine ? 'rounded-tr-sm bg-[#D9FDD3]' : 'rounded-tl-sm bg-white',
        )}
      >
        {mine && line.by && <p className="mb-0.5 text-[13px] font-bold text-accent">{line.by}</p>}
        <p className="whitespace-pre-line">{line.text}</p>
        <p className="mt-0.5 text-right text-[12px] text-[#54656F]">{line.time}</p>
      </div>
    </div>
  );
}

export function ChatHeader({ name, status }: { name: string; status: ReactNode }) {
  return (
    <div className="flex items-center gap-3 bg-[#0B6E55] px-4 py-3 text-white">
      <span className="grid h-9 w-9 shrink-0 place-items-center rounded-full bg-white/20 text-sm font-bold">
        {name.slice(0, 1)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-[15px] font-bold leading-tight">{name}</p>
        <p className="truncate text-[13px] leading-tight text-white/85" aria-live="polite">{status}</p>
      </div>
    </div>
  );
}

export const CHAT_BG = 'bg-[#EFEAE2]';
