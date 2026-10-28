import type {
  Agent,
  AgentFunction,
  AgentFunctionInput,
  AgentInput,
  AnalyticsParams,
  AnalyticsSummary,
  AuthResponse,
  Dialog,
  FunctionCall,
  InboundInput,
  InboundResponse,
  Message,
  User,
  WhatsAppConnection,
} from './types';

export class ApiError extends Error {
  constructor(message: string, public readonly status: number) {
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

const base = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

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
    const raw = await response.text().catch(() => '');
    let data: { message?: string | string[] } = {};
    try {
      data = JSON.parse(raw) as { message?: string | string[] };
    } catch {
      // Keep the response body when the server returns plain text.
    }
    const message = Array.isArray(data.message) ? data.message.join(', ') :
      data.message || raw || `Ошибка ${response.status}`;
    throw new ApiError(message, response.status);
  }

  if (response.status === 204) return undefined as T;
  return response.json() as Promise<T>;
}

const body = (data: unknown): string => JSON.stringify(data);

export const api = {
  login: (email: string, password: string) => request<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body: body({ email, password }),
  }),
  register: (email: string, password: string, organizationName: string) =>
    request<AuthResponse>('/api/auth/register', {
      method: 'POST',
      body: body({ email, password, organizationName }),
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
  dialogs: (agentId?: string) => request<Dialog[]>(
    `/api/dialogs${agentId ? `?agentId=${encodeURIComponent(agentId)}` : ''}`,
  ),
  messages: (id: string) => request<Message[]>(`/api/dialogs/${encodeURIComponent(id)}/messages`),
  sendMessage: (id: string, text: string, pauseAi?: boolean) => request<Message>(
    `/api/dialogs/${encodeURIComponent(id)}/messages`,
    {
      method: 'POST',
      body: body({ text, ...(pauseAi === undefined ? {} : { pauseAi }) }),
    },
  ),
  pause: (id: string, isPaused: boolean) => request<Dialog>(
    `/api/dialogs/${encodeURIComponent(id)}/pause`,
    { method: 'PATCH', body: body({ isPaused }) },
  ),
  banDialog: (id: string, isBanned: boolean) => request<Dialog>(
    `/api/dialogs/${encodeURIComponent(id)}/ban`,
    { method: 'PATCH', body: body({ isBanned }) },
  ),
  inbound: (data: InboundInput) => request<InboundResponse>('/api/mock/inbound-message', {
    method: 'POST',
    body: body(data),
  }),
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
