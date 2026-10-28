import type { HTMLAttributes } from 'react';
import { cn } from './cn';
export function Card({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return <section className={cn('rounded-card border border-border bg-surface p-6', className)} {...props} />;
}
