import type { WhatsAppStatus } from '@/lib/types';
import { cn } from './cn';
export function StatusDot({ status }: { status: WhatsAppStatus }) {
  return (
    <span
      aria-hidden="true"
      className={cn('h-2.5 w-2.5 shrink-0 rounded-full', {
        'bg-whatsapp-connected': status === 'CONNECTED',
        'bg-whatsapp-qr': status === 'QR_READY',
        'bg-whatsapp-disconnected': status === 'DISCONNECTED',
        'bg-whatsapp-blocked': status === 'BLOCKED',
      })}
    />
  );
}
