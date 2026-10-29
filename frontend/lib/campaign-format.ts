import type { CampaignRecipientStatus, CampaignStatus } from './types';

export const CAMPAIGN_STATUS_LABELS: Record<CampaignStatus, string> = {
  DRAFT: 'Черновик',
  SCHEDULED: 'Запланирована',
  RUNNING: 'Отправляется',
  PAUSED: 'На паузе',
  COMPLETED: 'Завершена',
  CANCELLED: 'Отменена',
};

export const CAMPAIGN_STATUS_TONES: Record<
  CampaignStatus,
  'accent' | 'neutral' | 'warning' | 'error' | 'info'
> = {
  DRAFT: 'neutral',
  SCHEDULED: 'info',
  RUNNING: 'accent',
  PAUSED: 'warning',
  COMPLETED: 'neutral',
  CANCELLED: 'error',
};

export const RECIPIENT_STATUS_LABELS: Record<
  CampaignRecipientStatus,
  string
> = {
  PENDING: 'В очереди',
  SENT: 'Отправлено',
  FAILED: 'Ошибка',
  SKIPPED: 'Пропущено',
  REPLIED: 'Ответил',
};

export const RECIPIENT_STATUS_TONES: Record<
  CampaignRecipientStatus,
  'accent' | 'neutral' | 'warning' | 'error' | 'info'
> = {
  PENDING: 'neutral',
  SENT: 'accent',
  FAILED: 'error',
  SKIPPED: 'warning',
  REPLIED: 'info',
};
