import type { ButtonHTMLAttributes } from 'react';
import { cn } from './cn';

type SwitchProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onChange'> & {
  pressed: boolean;
  onPressedChange: (value: boolean) => void;
};

export function Switch({ pressed, onPressedChange, className, ...props }: SwitchProps) {
  return (
    <button
      {...props}
      type="button"
      aria-pressed={pressed}
      onClick={() => onPressedChange(!pressed)}
      className={cn(
        'relative h-[26px] w-11 shrink-0 rounded-full',
        pressed ? 'bg-accent' : 'bg-secondary',
        className,
      )}
    >
      <span
        className={cn(
          'absolute top-[3px] h-5 w-5 rounded-full bg-surface transition-all',
          pressed ? 'left-[21px]' : 'left-[3px]',
        )}
      />
    </button>
  );
}
