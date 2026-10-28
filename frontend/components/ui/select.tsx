import type { SelectHTMLAttributes } from 'react';
import { cn } from './cn';
import { controlClasses } from './input';
export function Select({ className, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select className={cn(controlClasses, className)} {...props} />;
}
