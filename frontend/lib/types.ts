export type WhatsAppStatus = 'CONNECTED' | 'QR_READY' | 'DISCONNECTED' | 'BLOCKED';
export type PauseReason = 'OPERATOR_INTERVENTION' | 'MANUAL_OPERATOR' | 'STOP_PHRASE' | null;
export type MessageStatus = 'PENDING' | 'SENT' | 'FAILED';

export interface User {
  id: string;
  email: string;
  organizations: { id: string; name: string; role: string }[];
}

export interface AuthResponse {
  accessToken: string;
  user: { id: string; email: string; organizationId: string; organizationRole: string };
}

export interface AgentInput {
  name: string;
  isActive: boolean;
  systemPrompt: string;
  model: string;
  temperature: number;
  bufferSeconds: number;
  contextConfig: { maxMessages: number; maxAgeHours: number };
  splittingConfig: {
    enabled: boolean;
    delimiter: 'double_newline' | 'newline' | 'sentence' | 'custom';
    delayMode: 'fixed' | 'random' | 'typing';
    fixedDelaySeconds: number;
    randomMinSeconds: number;
    randomMaxSeconds: number;
    customDelimiter?: string;
  };
  pauseConfig: {
    userIntervention: boolean;
    autoResumeHours: number;
    ignoreFirstMessage: boolean;
    exemptionPhrases: string[];
  };
  keywordConfig: { stopPhrases: string[]; resumePhrases: string[] };
  timezone: string;
}

export interface Agent extends AgentInput {
  id: string;
  organizationId: string;
  createdAt: string;
  updatedAt: string;
}

export interface WhatsAppConnection {
  connectionId: string;
  providerType?: string;
  status: WhatsAppStatus;
  phoneNumber?: string;
  qrCodeBase64?: string;
  connectedAt?: string;
}

export interface Message {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: 'CLIENT' | 'AGENT' | 'OPERATOR';
  content: string;
  createdAt: string;
  status: MessageStatus;
}

export interface Dialog {
  id: string;
  agentId: string;
  clientName: string | null;
  clientPhone: string;
  isBanned: boolean;
  isPaused: boolean;
  pauseReason: PauseReason;
  pausedAt: string | null;
  lastError: string | null;
  lastErrorAt: string | null;
  lastMessageAt: string | null;
  createdAt: string;
  agent: { id: string; name: string };
  messages: Message[];
}

export interface InboundInput {
  agentId: string;
  senderPhone: string;
  senderName?: string;
  text: string;
  messageId?: string;
}

export interface InboundResponse {
  status:
    | 'BUFFERED'
    | 'PROCESSED'
    | 'DUPLICATE_IGNORED'
    | 'DIALOG_PAUSED'
    | 'DIALOG_BANNED'
    | 'AGENT_INACTIVE'
    | 'AGENT_NOT_FOUND';
  dialogId?: string;
  pauseReason?: PauseReason;
  reply?: string;
}
