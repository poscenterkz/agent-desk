import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

export type ButtonVariant = 'primary' | 'ghost' | 'danger' | 'warn';

export function buttonClasses(variant: ButtonVariant = 'primary', size: 'md' | 'sm' = 'md') {
  const baseClasses =
    'inline-flex min-h-11 items-center justify-center gap-2 rounded-control border px-4 text-sm font-bold ' +
    'transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 ' +
    'focus-visible:outline-accent disabled:opacity-50';
  return cn(baseClasses, size === 'sm' && 'px-3 text-xs', {
    'border-transparent bg-accent text-white hover:bg-accent-hover': variant === 'primary',
    'border-field bg-surface text-ink hover:bg-background': variant === 'ghost',
    'border-error bg-surface text-error-ink hover:bg-error': variant === 'danger',
    'border-warning bg-warning text-warning-ink hover:text-warning-dark': variant === 'warn',
  });
}

type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant;
  size?: 'md' | 'sm';
};

export function Button({ variant = 'primary', size = 'md', className, ...props }: ButtonProps) {
  return <button className={cn(buttonClasses(variant, size), className)} {...props} />;
}
