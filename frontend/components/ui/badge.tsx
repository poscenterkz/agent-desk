import type { HTMLAttributes } from 'react';
import { cn } from './cn';

type BadgeTone = 'accent' | 'neutral' | 'warning' | 'error' | 'info';

export function Badge({ tone = 'accent', className, ...props }: HTMLAttributes<HTMLSpanElement> & {
  tone?: BadgeTone;
}) {
  return (
    <span className={cn('inline-flex shrink-0 rounded-full px-2.5 py-1 text-xs font-bold', {
      'bg-accent-soft text-accent': tone === 'accent',
      'bg-background text-secondary': tone === 'neutral',
      'bg-warning text-warning-ink': tone === 'warning',
      'bg-error text-error-ink': tone === 'error',
      'bg-info text-info-ink': tone === 'info',
    }, className)} {...props} />
  );
}
