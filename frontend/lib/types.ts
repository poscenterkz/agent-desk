export type WhatsAppStatus = 'CONNECTED' | 'QR_READY' | 'DISCONNECTED' | 'BLOCKED';
export type PauseReason = 'OPERATOR_INTERVENTION' | 'MANUAL_OPERATOR' | 'STOP_PHRASE' | 'FUNCTION' | null;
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
  toolCallsLimit?: number;
}

export interface FunctionParameter {
  name: string;
  type: 'string' | 'number' | 'boolean';
  description: string;
  required: boolean;
}

export interface FunctionWebhook {
  url: string;
  headers?: Record<string, string>;
}

export type FunctionResponseMode = 'ai' | 'template' | 'silent';
export type FunctionAfterAction = 'continue' | 'pause';

export interface AgentFunction {
  id: string;
  agentId: string;
  isActive: boolean;
  name: string;
  description: string;
  parameters: FunctionParameter[];
  responseMode: FunctionResponseMode;
  templateText: string | null;
  afterAction: FunctionAfterAction;
  saveToVariables: boolean;
  webhook: FunctionWebhook | null;
  createdAt: string;
  updatedAt: string;
}

export type AgentFunctionInput = Omit<AgentFunction, 'id' | 'agentId' | 'createdAt' | 'updatedAt'>;

export type FunctionCallStatus = 'OK' | 'ERROR' | 'INVALID_ARGS';

export interface FunctionCall {
  id: string;
  dialogId: string;
  functionId: string | null;
  name: string;
  arguments: Record<string, unknown>;
  result: string;
  status: FunctionCallStatus;
  durationMs: number;
  createdAt: string;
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
  tokensUsed?: number;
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
  variables?: Record<string, string | number | boolean>;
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

export interface AnalyticsRange {
  from: string;
  to: string;
  tz: string;
}

export interface AnalyticsPausedNow {
  OPERATOR_INTERVENTION: number;
  MANUAL_OPERATOR: number;
  STOP_PHRASE: number;
  FUNCTION: number;
}

export interface AnalyticsTotals {
  dialogsNew: number;
  dialogsActive: number;
  dialogsWithOperator: number;
  messagesInbound: number;
  messagesAi: number;
  messagesOperator: number;
  messagesFailed: number;
  tokens: number;
  functionCalls: number;
  functionCallsFailed: number;
  pausedNow: AnalyticsPausedNow;
}

export interface AnalyticsDaily {
  date: string;
  dialogsNew: number;
  messagesInbound: number;
  messagesAi: number;
  messagesOperator: number;
  tokens: number;
  functionCalls: number;
}

export interface AnalyticsByAgent {
  agentId: string;
  agentName: string;
  dialogsActive: number;
  messagesAi: number;
  tokens: number;
  functionCalls: number;
  functionCallsFailed: number;
}

export interface AnalyticsFunction {
  name: string;
  calls: number;
  ok: number;
  errors: number;
  invalidArgs: number;
  avgDurationMs: number;
}

export interface AnalyticsSummary {
  range: AnalyticsRange;
  totals: AnalyticsTotals;
  daily: AnalyticsDaily[];
  byAgent: AnalyticsByAgent[];
  functions: AnalyticsFunction[];
}

export interface AnalyticsParams {
  from?: string;
  to?: string;
  agentId?: string;
  tz?: string;
}
