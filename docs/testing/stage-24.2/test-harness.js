/**
 * Stage 24.2 Browser Regression Test Harness
 * Evaluated on production standalone build: http://127.0.0.1:38424
 */

export const mockUser = {
  id: 'u-stage24',
  email: 'owner@stage24.local',
  name: 'Тестовый Владелец',
  role: 'OWNER',
  currentOrganizationId: 'org-stage24',
  organizations: [
    {
      id: 'org-stage24',
      name: 'ООО «Тест Продакшн»',
      role: 'OWNER',
    },
  ],
};

export const mockAgent = {
  id: 'agent-1',
  name: 'Основной Ассистент',
  organizationId: 'org-stage24',
  status: 'ACTIVE',
  model: 'gpt-4o-mini',
  prompt: 'Ты вежливый помощник',
  createdAt: '2026-10-30T00:00:00.000Z',
  updatedAt: '2026-10-30T00:00:00.000Z',
};

export const mockAnalyticsSummary = {
  range: { from: '2026-10-01', to: '2026-10-30', days: 30 },
  totals: {
    dialogsNew: 10,
    dialogsActive: 2,
    dialogsWithOperator: 1,
    messagesInbound: 40,
    messagesAi: 38,
    messagesOperator: 2,
    messagesFailed: 0,
    tokens: 12500,
    functionCalls: 5,
    functionCallsFailed: 0,
    pausedNow: {
      OPERATOR_INTERVENTION: 1,
      MANUAL_OPERATOR: 0,
      STOP_PHRASE: 0,
      FUNCTION: 0,
    },
  },
  daily: [
    {
      date: '2026-10-29',
      dialogsNew: 5,
      messagesInbound: 20,
      messagesAi: 19,
      messagesOperator: 1,
      tokens: 6000,
      functionCalls: 2,
    },
    {
      date: '2026-10-30',
      dialogsNew: 5,
      messagesInbound: 20,
      messagesAi: 19,
      messagesOperator: 1,
      tokens: 6500,
      functionCalls: 3,
    },
  ],
  byAgent: [
    {
      agentId: 'agent-1',
      agentName: 'Основной Ассистент',
      dialogsActive: 2,
      messagesAi: 38,
      tokens: 12500,
      functionCalls: 5,
      functionCallsFailed: 0,
    },
  ],
  functions: [
    {
      name: 'getPrices',
      calls: 5,
      ok: 5,
      errors: 0,
      invalidArgs: 0,
      avgDurationMs: 120,
    },
  ],
};
