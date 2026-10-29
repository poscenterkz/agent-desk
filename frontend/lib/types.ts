export type WhatsAppStatus = 'CONNECTED' | 'QR_READY' | 'DISCONNECTED' | 'BLOCKED';
export type PauseReason =
  | 'OPERATOR_INTERVENTION'
  | 'MANUAL_OPERATOR'
  | 'STOP_PHRASE'
  | 'FUNCTION'
  | 'FILTERED'
  | null;
export type MessageStatus = 'PENDING' | 'SENT' | 'FAILED';
export type TeamRole = 'OWNER' | 'ADMIN' | 'OPERATOR';

export interface User {
  id: string;
  email: string;
  organizations: { id: string; name: string; role: TeamRole }[];
  currentOrganizationId?: string;
}

export interface AuthResponse {
  accessToken: string;
  user: { id: string; email: string; organizationId: string; organizationRole: string };
}

export interface TeamMember {
  userId: string;
  email: string;
  role: TeamRole;
  joinedAt: string;
  isMe: boolean;
}

export interface TeamInvitation {
  id: string;
  email: string;
  role: 'ADMIN' | 'OPERATOR';
  expiresAt: string;
  createdAt: string;
  invitedByEmail: string;
}

export interface PublicInvitation {
  organizationName: string;
  email: string;
  role: 'ADMIN' | 'OPERATOR';
  expiresAt: string;
  status: 'pending' | 'expired' | 'accepted' | 'revoked';
  userExists: boolean;
}

export interface DialogAssignee {
  id: string;
  email: string;
}

export type DayOfWeek = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';

export interface TimeInterval {
  from: string;
  to: string;
}

export type OffHoursMode = 'silent' | 'message' | 'reply';

export interface AgentScheduleConfig {
  enabled: boolean;
  days: Partial<Record<DayOfWeek, TimeInterval[]>>;
  offHoursMode: OffHoursMode;
  offHoursMessage: string;
}

export type AgentReplyMode = 'auto' | 'copilot';

export interface FollowUpStep {
  delayMinutes: number;
  mode: 'ai' | 'template';
  text: string;
}

export interface AgentFollowUpConfig {
  enabled: boolean;
  steps: FollowUpStep[];
}

export interface ReplyFilter {
  skipExistingChats: boolean;
  stopList: string[];
}

export type MessageKind =
  | 'normal'
  | 'limit'
  | 'offhours'
  | 'followup'
  | 'campaign';

export interface AgentPrompt {
  id: string;
  name: string;
  content: string;
}

export interface AgentLimitsConfig {
  dailyTokens: number;
  clientDailyTokens: number;
  limitMessage: string;
}

export interface AgentUsage {
  date: string;
  timezone: string;
  tokensToday: number;
  dailyTokens: number;
  clientDailyTokens: number;
  clientsAtLimit: number;
}

export interface AgentKnowledgeConfig {
  enabled: boolean;
  sourceIds: string[];
  topK: number;
  maxChars: number;
}

export interface KnowledgeRef {
  sourceId: string;
  sourceName: string;
  chunkId: string;
  position: number;
}

export interface KnowledgeSourceSummary {
  id: string;
  name: string;
  chunkCount: number;
  charCount: number;
  agentCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface KnowledgeSource extends KnowledgeSourceSummary {
  content: string;
}

export interface KnowledgeChunk {
  id: string;
  position: number;
  content: string;
}

export interface KnowledgeSearchResult {
  chunkId: string;
  sourceId: string;
  sourceName: string;
  position: number;
  content: string;
  rank: number;
}

export interface AgentInput {
  name: string;
  isActive: boolean;
  systemPrompt: string;
  llmCredentialId: string | null;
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
  limitsConfig: AgentLimitsConfig;
  prompts: AgentPrompt[];
  knowledgeConfig: AgentKnowledgeConfig;
  scheduleConfig: AgentScheduleConfig;
  replyMode: AgentReplyMode;
  followUpConfig: AgentFollowUpConfig;
  replyFilter: ReplyFilter;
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
export type FunctionAfterAction = 'continue' | 'pause' | 'switch_prompt';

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
  targetPromptId?: string | null;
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
  llmCredential?: AgentLlmCredential | null;
}

export interface WhatsAppConnection {
  connectionId?: string;
  providerType?: 'MOCK' | 'BAILEYS';
  status: WhatsAppStatus;
  phoneNumber?: string;
  qrCodeBase64?: string | null;
  connectedAt?: string | null;
  lastError?: string | null;
  aiDemoBlocked?: boolean;
  aiKeyMissing?: boolean;
}

export interface Message {
  id: string;
  direction: 'INBOUND' | 'OUTBOUND';
  senderType: 'CLIENT' | 'AGENT' | 'OPERATOR';
  content: string;
  createdAt: string;
  status: MessageStatus;
  tokensUsed?: number;
  knowledgeRefs?: KnowledgeRef[] | null;
  kind?: MessageKind;
  origin?: 'phone' | null;
}

export type DialogStatus =
  | 'all'
  | 'active'
  | 'paused'
  | 'banned'
  | 'error'
  | 'draft';

export interface DialogCounts {
  all: number;
  active: number;
  paused: number;
  banned: number;
  error: number;
  mine: number;
  draft: number;
}

export type DialogBulkAction =
  | 'pause'
  | 'resume'
  | 'ban'
  | 'unban'
  | 'clear_error'
  | 'assign';

export interface DialogBulkResult {
  updated: number;
  skipped: number;
}

export interface DialogsQueryParams {
  agentId?: string;
  status?: DialogStatus;
  assignee?: 'me' | 'none' | string;
  q?: string;
  limit?: number;
  before?: string;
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
  activePromptId?: string | null;
  matchedMessage?: { id: string; content: string; createdAt: string } | null;
  assignee?: DialogAssignee | null;
  aiDraft?: string | null;
  aiDraftAt?: string | null;
  followUpStep?: number;
  followUpAt?: string | null;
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

export type CampaignStatus =
  | 'DRAFT'
  | 'SCHEDULED'
  | 'RUNNING'
  | 'PAUSED'
  | 'COMPLETED'
  | 'CANCELLED';

export type CampaignRecipientStatus =
  | 'PENDING'
  | 'SENT'
  | 'FAILED'
  | 'SKIPPED'
  | 'REPLIED';

export interface CampaignStats {
  total: number;
  pending: number;
  sent: number;
  failed: number;
  skipped: number;
  replied: number;
}

export interface CampaignSummary {
  id: string;
  name: string;
  agent: { id: string; name: string };
  status: CampaignStatus;
  scheduledAt: string | null;
  ratePerMinute: number;
  createdAt: string;
  startedAt: string | null;
  completedAt: string | null;
  stats: CampaignStats;
}

export interface Campaign extends CampaignSummary {
  template: string;
}

export interface CampaignRecipient {
  id: string;
  phone: string;
  name: string;
  status: CampaignRecipientStatus;
  error?: string | null;
  sentAt?: string | null;
  repliedAt?: string | null;
  dialogId?: string | null;
}

export interface CampaignImportResult {
  added: number;
  duplicates: number;
  invalid: { row: number; reason: string }[];
}

export interface CampaignPreviewItem {
  phone: string;
  name: string;
  text: string;
  error?: string;
}

export type LlmCredentialStatus = 'unchecked' | 'ok' | 'invalid' | 'error';

export interface LlmProviderExtraField {
  key: string;
  label: string;
  required: boolean;
  placeholder: string;
}

export interface LlmProviderDefinition {
  id: string;
  label: string;
  kind: string;
  docsUrl: string;
  needsBaseUrl: boolean;
  extraFields: LlmProviderExtraField[];
  suggestedModels: string[];
  supportsTools: boolean;
}

export interface LlmProviderCatalog {
  mode: 'mock' | 'live';
  providers: LlmProviderDefinition[];
}

export interface LlmCredential {
  id: string;
  provider: string;
  label: string;
  baseUrl?: string | null;
  keyLast4: string;
  extra: Record<string, string>;
  status: LlmCredentialStatus;
  lastError?: string | null;
  lastCheckedAt?: string | null;
  createdAt: string;
  agentsCount: number;
}

export interface LlmCredentialInput {
  provider: string;
  apiKey: string;
  label?: string;
  baseUrl?: string;
  extra?: Record<string, string>;
}

export interface LlmCredentialUpdateInput {
  apiKey?: string;
  label?: string;
  baseUrl?: string;
  extra?: Record<string, string>;
}

export interface LlmCredentialModel {
  id: string;
  label: string;
}

export interface LlmCredentialModels {
  source: 'provider' | 'suggested';
  models: LlmCredentialModel[];
  recommended?: (LlmCredentialModel & {
    tier: 'fast' | 'smart';
    title: string;
    hint: string;
  })[];
  defaultModel?: string | null;
}

export interface AgentLlmCredential {
  id: string;
  label: string;
  provider: string;
  status: LlmCredentialStatus;
}
