'use client';

import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Button, buttonClasses } from './button';

type ConfirmDialogProps = {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  busyLabel: string;
  onOpenChange: (open: boolean) => void;
  onConfirm: () => Promise<void>;
};

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  busyLabel,
  onOpenChange,
  onConfirm,
}: ConfirmDialogProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const dialogRef = useRef<HTMLDivElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const openerRef = useRef<HTMLElement | null>(null);
  const busyRef = useRef(false);
  const onOpenChangeRef = useRef(onOpenChange);
  const titleId = useId();
  const descriptionId = useId();
  const errorId = useId();
  onOpenChangeRef.current = onOpenChange;

  useLayoutEffect(() => {
    if (!open) return;
    setError('');
    openerRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null;
    cancelRef.current?.focus();

    function onKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        if (!busyRef.current) onOpenChangeRef.current(false);
        return;
      }
      if (event.key !== 'Tab') return;
      event.stopPropagation();

      const focusable = Array.from(dialogRef.current?.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), ' +
        'select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ) || []).filter(element => element.getClientRects().length > 0);
      if (!focusable.length) {
        event.preventDefault();
        dialogRef.current?.focus();
        return;
      }

      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      if (event.shiftKey &&
          (document.activeElement === first || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey &&
          (document.activeElement === last || !dialogRef.current?.contains(document.activeElement))) {
        event.preventDefault();
        first.focus();
      }
    }

    document.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      if (openerRef.current?.isConnected) openerRef.current.focus();
    };
  }, [open]);

  async function confirm() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    try {
      await onConfirm();
      onOpenChangeRef.current(false);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : 'Не удалось выполнить действие');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-ink/50 p-4"
      onClick={event => {
        if (event.target === event.currentTarget && !busy) onOpenChange(false);
      }}
    >
      <div
        ref={dialogRef}
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={error ? `${descriptionId} ${errorId}` : descriptionId}
        tabIndex={-1}
        className="w-full max-w-md rounded-card border border-border bg-surface p-6 shadow-xl"
      >
        <h2 id={titleId} className="text-lg font-extrabold">{title}</h2>
        <p id={descriptionId} className="mt-2 text-sm leading-relaxed text-secondary">
          {description}
        </p>
        {error && (
          <p id={errorId} role="alert" className="mt-3 text-sm text-error-ink">
            {error}
          </p>
        )}
        <div className="mt-6 flex flex-wrap justify-end gap-2">
          <button
            ref={cancelRef}
            type="button"
            className={buttonClasses('ghost')}
            disabled={busy}
            onClick={() => onOpenChange(false)}
          >
            Отмена
          </button>
          <Button type="button" variant="danger" disabled={busy} onClick={() => void confirm()}>
            {busy && (
              <span
                aria-hidden="true"
                className="h-4 w-4 animate-spin rounded-full border-2 border-current border-r-transparent"
              />
            )}
            {busy ? busyLabel : confirmLabel}
          </Button>
        </div>
      </div>
    </div>
  );
}
