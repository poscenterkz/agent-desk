import type { InputHTMLAttributes } from 'react';
import { cn } from './cn';
export const controlClasses =
  'min-h-11 w-full rounded-control border border-field bg-surface px-3 py-2 text-sm text-ink ' +
  'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent';

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn(controlClasses, className)} {...props} />;
}
