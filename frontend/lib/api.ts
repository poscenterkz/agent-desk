import type {
  Agent,
  AgentFunction,
  AgentFunctionInput,
  AgentInput,
  AgentUsage,
  AnalyticsParams,
  AnalyticsSummary,
  AuthResponse,
  Campaign,
  CampaignImportResult,
  CampaignPreviewItem,
  CampaignRecipient,
  CampaignSummary,
  Dialog,
  DialogBulkAction,
  DialogBulkResult,
  DialogCounts,
  DialogsQueryParams,
  FunctionCall,
  InboundInput,
  InboundResponse,
  KnowledgeChunk,
  KnowledgeSearchResult,
  KnowledgeSource,
  KnowledgeSourceSummary,
  LlmCredential,
  LlmCredentialInput,
  LlmCredentialModels,
  LlmCredentialUpdateInput,
  LlmProviderCatalog,
  Message,
  PublicInvitation,
  TeamInvitation,
  TeamMember,
  User,
  WhatsAppConnection,
} from './types';

export class ApiError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly retryAfterSeconds?: number,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export const TOKEN_KEY = 'token';
export const USER_KEY = 'user';

export function getToken(): string | null {
  return typeof window === 'undefined' ? null : localStorage.getItem(TOKEN_KEY);
}

export function setSession(auth: AuthResponse): void {
  localStorage.setItem(TOKEN_KEY, auth.accessToken);
  localStorage.setItem(USER_KEY, JSON.stringify(auth.user));
  redirectingToLogin = false;
}

export function clearSession(): void {
  if (typeof window === 'undefined') return;
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

const base = process.env.NEXT_PUBLIC_API_URL !== undefined
  ? process.env.NEXT_PUBLIC_API_URL
  : 'http://localhost:4000';

let refreshPromise: Promise<string | null> | null = null;
let redirectingToLogin = false;
const noRefreshPaths = new Set([
  '/api/auth/login',
  '/api/auth/register',
  '/api/auth/refresh',
  '/api/auth/logout',
]);

function expireSession(): void {
  clearSession();
  if (typeof window === 'undefined' || redirectingToLogin) return;
  if (window.location.pathname !== '/login') {
    redirectingToLogin = true;
    window.location.assign('/login');
  }
}

async function refreshAccessToken(): Promise<string | null> {
  if (typeof window === 'undefined') return null;
  if (!refreshPromise) {
    refreshPromise = (async () => {
      try {
        const response = await fetch(`${base}/api/auth/refresh`, {
          method: 'POST',
          credentials: 'include',
        });
        if (!response.ok) return null;
        const data = await response.json() as { accessToken?: string };
        if (!data.accessToken) return null;
        localStorage.setItem(TOKEN_KEY, data.accessToken);
        return data.accessToken;
      } catch {
        return null;
      } finally {
        refreshPromise = null;
      }
    })();
  }
  return refreshPromise;
}

function parsePositiveInteger(value: unknown): number | undefined {
  if (typeof value === 'number') {
    return Number.isFinite(value) && Number.isInteger(value) && value > 0
      ? value
      : undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      return Number.isSafeInteger(num) && num > 0 ? num : undefined;
    }
  }
  return undefined;
}

async function request<T>(
  path: string,
  options: RequestInit = {},
  retried = false,
): Promise<T> {
  const token = getToken();
  const headers = new Headers(options.headers);
  if (options.body) headers.set('Content-Type', 'application/json');
  if (token) headers.set('Authorization', `Bearer ${token}`);
  const credentials = path.startsWith('/api/auth/') ? 'include' : options.credentials;
  const response = await fetch(`${base}${path}`, { ...options, headers, credentials });

  if (response.status === 401 && !retried && !noRefreshPaths.has(path)) {
    const accessToken = await refreshAccessToken();
    if (accessToken) return request<T>(path, options, true);
    expireSession();
  } else if (response.status === 401 && retried) {
    expireSession();
  }

  if (!response.ok) {
    if (response.status === 403) {
      throw new ApiError('Недостаточно прав', 403);
    }
    const raw = await response.text().catch(() => '');
    let data: { message?: string | string[]; retryAfterSeconds?: unknown } = {};
    try {
      data = JSON.parse(raw) as { message?: string | string[]; retryAfterSeconds?: unknown };
    } catch {
      // Keep the response body when the server returns plain text.
    }
    const isAuthPath = path === '/api/auth/login' || path === '/api/auth/register';
    const fallbackMessage = response.status === 503 && isAuthPath
      ? 'Вход временно недоступен. Попробуйте позже.'
      : (raw || `Ошибка ${response.status}`);
    const message = Array.isArray(data.message)
      ? data.message.join(', ')
      : (data.message || fallbackMessage);

    let retryAfterSeconds: number | undefined;
    if (response.status === 429) {
      retryAfterSeconds = parsePositiveInteger(data.retryAfterSeconds);
      if (retryAfterSeconds === undefined) {
        retryAfterSeconds = parsePositiveInteger(response.headers.get('Retry-After'));
      }
    }

    throw new ApiError(message, response.status, retryAfterSeconds);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const body = (data: unknown): string => JSON.stringify(data);

export const api = {
  login: (email: string, password: string, signal?: AbortSignal) =>
    request<AuthResponse>('/api/auth/login', {
      method: 'POST',
      body: body({ email, password }),
      signal,
    }),
  register: (
    email: string,
    password: string,
    organizationName: string,
    signal?: AbortSignal,
  ) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: body({ email, password, organizationName }),
      signal,
    }),
  logout: () => request<void>('/api/auth/logout', { method: 'POST' }),
  me: () => request<User>('/api/auth/me'),
  agents: () => request<Agent[]>('/api/agents'),
  agent: (id: string) => request<Agent>(`/api/agents/${encodeURIComponent(id)}`),
  createAgent: (data: AgentInput) => request<Agent>('/api/agents', {
    method: 'POST',
    body: body(data),
  }),
  updateAgent: (id: string, data: AgentInput) => request<Agent>(
    `/api/agents/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: body(data) },
  ),
  deleteAgent: (id: string) => request<void>(`/api/agents/${encodeURIComponent(id)}`, {
    method: 'DELETE',
  }),
  whatsappStatus: (id: string) => request<WhatsAppConnection>(
    `/api/agents/${encodeURIComponent(id)}/whatsapp/status`,
  ),
  connect: (id: string) => request<WhatsAppConnection>(
    `/api/agents/${encodeURIComponent(id)}/whatsapp/connect`,
    { method: 'POST' },
  ),
  disconnect: (id: string) => request<{ ok: boolean; status: string }>(
    `/api/agents/${encodeURIComponent(id)}/whatsapp/disconnect`,
    { method: 'POST' },
  ),
  mockScan: (id: string) => request<WhatsAppConnection>(
    `/api/agents/${encodeURIComponent(id)}/whatsapp/mock-scan`,
    { method: 'POST' },
  ),
  pairingCode: (id: string, phone: string) => request<{ code: string }>(
    `/api/agents/${encodeURIComponent(id)}/whatsapp/pairing-code`,
    { method: 'POST', body: body({ phone }) },
  ),
  llmProviders: () => request<LlmProviderCatalog>('/api/llm/providers'),
  llmCredentials: () => request<LlmCredential[]>('/api/llm/credentials'),
  createLlmCredential: (data: LlmCredentialInput) =>
    request<LlmCredential>('/api/llm/credentials', {
      method: 'POST',
      body: body(data),
    }),
  updateLlmCredential: (id: string, data: LlmCredentialUpdateInput) =>
    request<LlmCredential>(`/api/llm/credentials/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: body(data),
    }),
  deleteLlmCredential: (id: string) =>
    request<{ ok: true; agentsDetached: number }>(
      `/api/llm/credentials/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  checkLlmCredential: (id: string) =>
    request<Pick<LlmCredential, 'status' | 'lastError'> & { modelsCount: number }>(
      `/api/llm/credentials/${encodeURIComponent(id)}/check`,
      { method: 'POST' },
    ),
  llmCredentialModels: (id: string) =>
    request<LlmCredentialModels>(
      `/api/llm/credentials/${encodeURIComponent(id)}/models`,
    ),
  dialogs: (params?: DialogsQueryParams | string) => {
    if (typeof params === 'string') {
      return request<Dialog[]>(
        `/api/dialogs?agentId=${encodeURIComponent(params)}`,
      );
    }
    const query = new URLSearchParams();
    if (params?.agentId) query.set('agentId', params.agentId);
    if (params?.status && params.status !== 'all') {
      query.set('status', params.status);
    }
    if (params?.assignee) query.set('assignee', params.assignee);
    if (params?.q) query.set('q', params.q);
    if (params?.limit) query.set('limit', String(params.limit));
    if (params?.before) query.set('before', params.before);
    const qs = query.toString();
    return request<Dialog[]>(`/api/dialogs${qs ? `?${qs}` : ''}`);
  },
  dialogCounts: (agentId?: string) =>
    request<DialogCounts>(
      `/api/dialogs/counts${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`,
    ),
  bulkDialogs: (data: {
    ids: string[];
    action: DialogBulkAction;
    assigneeId?: string | null;
  }) =>
    request<DialogBulkResult>('/api/dialogs/bulk', {
      method: 'POST',
      body: body(data),
    }),
  messages: (id: string) => request<Message[]>(`/api/dialogs/${encodeURIComponent(id)}/messages`),
  sendMessage: (
    id: string,
    text: string,
    options?: { pauseAi?: boolean; fromDraft?: boolean } | boolean,
  ) => {
    const opts = typeof options === 'boolean'
      ? { pauseAi: options }
      : (options ?? {});
    return request<Message>(
      `/api/dialogs/${encodeURIComponent(id)}/messages`,
      {
        method: 'POST',
        body: body({ text, ...opts }),
      },
    );
  },
  pause: (id: string, isPaused: boolean) => request<Dialog>(
    `/api/dialogs/${encodeURIComponent(id)}/pause`,
    { method: 'PATCH', body: body({ isPaused }) },
  ),
  banDialog: (id: string, isBanned: boolean) => request<Dialog>(
    `/api/dialogs/${encodeURIComponent(id)}/ban`,
    { method: 'PATCH', body: body({ isBanned }) },
  ),
  updateDialogPrompt: (id: string, promptId: string) => request<Dialog>(
    `/api/dialogs/${encodeURIComponent(id)}/prompt`,
    { method: 'PATCH', body: body({ promptId }) },
  ),
  updateDialogAssignee: (dialogId: string, userId: string | null) =>
    request<Dialog>(`/api/dialogs/${encodeURIComponent(dialogId)}/assignee`, {
      method: 'PATCH',
      body: body({ userId }),
    }),
  regenerateDraft: (dialogId: string) =>
    request<{ aiDraft: string; aiDraftAt: string }>(
      `/api/dialogs/${encodeURIComponent(dialogId)}/draft/regenerate`,
      { method: 'POST' },
    ),
  deleteDraft: (dialogId: string) =>
    request<void>(
      `/api/dialogs/${encodeURIComponent(dialogId)}/draft`,
      { method: 'DELETE' },
    ),
  runFollowup: (dialogId: string) =>
    request<void>(
      `/api/mock/dialogs/${encodeURIComponent(dialogId)}/run-followup`,
      { method: 'POST' },
    ),
  teamMembers: () => request<TeamMember[]>('/api/team/members'),
  updateMemberRole: (userId: string, role: 'ADMIN' | 'OPERATOR') =>
    request<TeamMember>(
      `/api/team/members/${encodeURIComponent(userId)}`,
      { method: 'PATCH', body: body({ role }) },
    ),
  deleteMember: (userId: string) =>
    request<void>(
      `/api/team/members/${encodeURIComponent(userId)}`,
      { method: 'DELETE' },
    ),
  teamInvitations: () => request<TeamInvitation[]>('/api/team/invitations'),
  createInvitation: (email: string, role: 'ADMIN' | 'OPERATOR') =>
    request<{ invitation: TeamInvitation; inviteUrl: string }>(
      '/api/team/invitations',
      { method: 'POST', body: body({ email, role }) },
    ),
  deleteInvitation: (id: string) =>
    request<void>(
      `/api/team/invitations/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  getPublicInvitation: (token: string) =>
    request<PublicInvitation>(
      `/api/invitations/${encodeURIComponent(token)}`,
    ),
  acceptInvitation: (token: string, password: string) =>
    request<AuthResponse>(
      `/api/invitations/${encodeURIComponent(token)}/accept`,
      { method: 'POST', body: body({ password }) },
    ),
  campaigns: () => request<CampaignSummary[]>('/api/campaigns'),
  campaign: (id: string) =>
    request<Campaign>(`/api/campaigns/${encodeURIComponent(id)}`),
  createCampaign: (data: {
    name: string;
    agentId: string;
    template: string;
    ratePerMinute?: number;
  }) => request<Campaign>('/api/campaigns', { method: 'POST', body: body(data) }),
  updateCampaign: (
    id: string,
    data: {
      name?: string;
      agentId?: string;
      template?: string;
      ratePerMinute?: number;
    },
  ) =>
    request<Campaign>(
      `/api/campaigns/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: body(data) },
    ),
  deleteCampaign: (id: string) =>
    request<void>(
      `/api/campaigns/${encodeURIComponent(id)}`,
      { method: 'DELETE' },
    ),
  uploadRecipients: (id: string, csv: string) =>
    request<CampaignImportResult>(
      `/api/campaigns/${encodeURIComponent(id)}/recipients`,
      { method: 'POST', body: body({ csv }) },
    ),
  clearRecipients: (id: string) =>
    request<void>(
      `/api/campaigns/${encodeURIComponent(id)}/recipients`,
      { method: 'DELETE' },
    ),
  campaignRecipients: (
    id: string,
    params?: { status?: string; limit?: number; offset?: number },
  ) => {
    const qs = new URLSearchParams();
    if (params?.status) qs.set('status', params.status);
    if (params?.limit) qs.set('limit', String(params.limit));
    if (params?.offset) qs.set('offset', String(params.offset));
    const q = qs.toString();
    return request<{ items: CampaignRecipient[]; total: number }>(
      `/api/campaigns/${encodeURIComponent(id)}/recipients${q ? '?' + q : ''}`,
    );
  },
  previewCampaign: (id: string) =>
    request<CampaignPreviewItem[]>(
      `/api/campaigns/${encodeURIComponent(id)}/preview`,
      { method: 'POST' },
    ),
  startCampaign: (id: string, data?: { scheduledAt?: string }) =>
    request<Campaign>(
      `/api/campaigns/${encodeURIComponent(id)}/start`,
      { method: 'POST', body: body(data ?? {}) },
    ),
  pauseCampaign: (id: string) =>
    request<Campaign>(
      `/api/campaigns/${encodeURIComponent(id)}/pause`,
      { method: 'POST' },
    ),
  resumeCampaign: (id: string) =>
    request<Campaign>(
      `/api/campaigns/${encodeURIComponent(id)}/resume`,
      { method: 'POST' },
    ),
  cancelCampaign: (id: string) =>
    request<Campaign>(
      `/api/campaigns/${encodeURIComponent(id)}/cancel`,
      { method: 'POST' },
    ),
  inbound: (data: InboundInput) => request<InboundResponse>('/api/mock/inbound-message', {
    method: 'POST',
    body: body(data),
  }),
  agentUsage: (agentId: string) => request<AgentUsage>(
    `/api/agents/${encodeURIComponent(agentId)}/usage`,
  ),
  functions: (agentId: string) => request<AgentFunction[]>(
    `/api/agents/${encodeURIComponent(agentId)}/functions`,
  ),
  createFunction: (agentId: string, data: AgentFunctionInput) => request<AgentFunction>(
    `/api/agents/${encodeURIComponent(agentId)}/functions`,
    { method: 'POST', body: body(data) },
  ),
  updateFunction: (agentId: string, id: string, data: Partial<AgentFunctionInput>) => request<AgentFunction>(
    `/api/agents/${encodeURIComponent(agentId)}/functions/${encodeURIComponent(id)}`,
    { method: 'PATCH', body: body(data) },
  ),
  deleteFunction: (agentId: string, id: string) => request<void>(
    `/api/agents/${encodeURIComponent(agentId)}/functions/${encodeURIComponent(id)}`,
    { method: 'DELETE' },
  ),
  functionCalls: (dialogId: string) => request<FunctionCall[]>(
    `/api/dialogs/${encodeURIComponent(dialogId)}/function-calls`,
  ),
  knowledgeSources: () => request<KnowledgeSourceSummary[]>('/api/knowledge'),
  createKnowledgeSource: (data: { name: string; content: string }) =>
    request<KnowledgeSource>('/api/knowledge', {
      method: 'POST',
      body: body(data),
    }),
  knowledgeSource: (id: string) =>
    request<KnowledgeSource>(`/api/knowledge/${encodeURIComponent(id)}`),
  updateKnowledgeSource: (
    id: string,
    data: { name?: string; content?: string },
  ) =>
    request<KnowledgeSource>(`/api/knowledge/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: body(data),
    }),
  deleteKnowledgeSource: (id: string) =>
    request<void>(`/api/knowledge/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  knowledgeChunks: (id: string) =>
    request<KnowledgeChunk[]>(
      `/api/knowledge/${encodeURIComponent(id)}/chunks`,
    ),
  knowledgeSearch: (data: {
    query: string;
    sourceIds?: string[];
    topK?: number;
  }) =>
    request<KnowledgeSearchResult[]>('/api/knowledge/search', {
      method: 'POST',
      body: body(data),
    }),
  analyticsSummary: (params: AnalyticsParams = {}) => {
    const query = new URLSearchParams();
    if (params.from) query.set('from', params.from);
    if (params.to) query.set('to', params.to);
    if (params.agentId) query.set('agentId', params.agentId);
    if (params.tz) query.set('tz', params.tz);
    const qs = query.toString();
    return request<AnalyticsSummary>(
      `/api/analytics/summary${qs ? `?${qs}` : ''}`,
    );
  },
};
