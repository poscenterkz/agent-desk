import type { Agent, AgentInput, AgentPrompt } from './types';

export const defaultAgent: AgentInput = {
  name: '',
  isActive: true,
  systemPrompt: '',
  llmCredentialId: null,
  model: 'openai/gpt-4o-mini',
  temperature: 0.5,
  bufferSeconds: 0,
  contextConfig: { maxMessages: 30, maxAgeHours: 0 },
  splittingConfig: {
    enabled: false,
    delimiter: 'double_newline',
    delayMode: 'fixed',
    fixedDelaySeconds: 2,
    randomMinSeconds: 2,
    randomMaxSeconds: 5,
  },
  pauseConfig: {
    userIntervention: false,
    autoResumeHours: 0,
    ignoreFirstMessage: false,
    exemptionPhrases: [],
  },
  keywordConfig: { stopPhrases: [], resumePhrases: [] },
  timezone: 'Europe/Moscow',
  toolCallsLimit: 10,
  limitsConfig: {
    dailyTokens: 0,
    clientDailyTokens: 0,
    limitMessage: '',
  },
  prompts: [],
  knowledgeConfig: {
    enabled: false,
    sourceIds: [],
    topK: 4,
    maxChars: 3000,
  },
  scheduleConfig: {
    enabled: false,
    days: {},
    offHoursMode: 'silent',
    offHoursMessage: '',
  },
  replyMode: 'auto',
  followUpConfig: {
    enabled: false,
    steps: [],
  },
  replyFilter: {
    skipExistingChats: true,
    stopList: [],
  },
};

type AgentFromApi = Omit<
  Agent,
  | 'contextConfig'
  | 'splittingConfig'
  | 'pauseConfig'
  | 'keywordConfig'
  | 'timezone'
  | 'limitsConfig'
  | 'prompts'
  | 'knowledgeConfig'
  | 'scheduleConfig'
  | 'replyMode'
  | 'followUpConfig'
  | 'replyFilter'
  | 'llmCredentialId'
  | 'llmCredential'
> & {
  llmCredentialId?: string | null;
  llmCredential?: Agent['llmCredential'];
  contextConfig?: Partial<Agent['contextConfig']> | null;
  splittingConfig?: Partial<AgentInput['splittingConfig']> | null;
  pauseConfig?: Partial<AgentInput['pauseConfig']> | null;
  keywordConfig?: Partial<AgentInput['keywordConfig']> | null;
  timezone?: string | null;
  limitsConfig?: Partial<AgentInput['limitsConfig']> | null;
  prompts?: AgentPrompt[] | null;
  knowledgeConfig?: Partial<AgentInput['knowledgeConfig']> | null;
  scheduleConfig?: Partial<AgentInput['scheduleConfig']> | null;
  replyMode?: AgentInput['replyMode'] | null;
  followUpConfig?: Partial<AgentInput['followUpConfig']> | null;
  replyFilter?: Partial<AgentInput['replyFilter']> | null;
};

export function normalizeAgent(agent: AgentFromApi): AgentInput {
  const pauseConfig = { ...defaultAgent.pauseConfig, ...agent.pauseConfig };
  const keywordConfig = { ...defaultAgent.keywordConfig, ...agent.keywordConfig };
  return {
    name: agent.name,
    isActive: agent.isActive,
    systemPrompt: agent.systemPrompt,
    llmCredentialId: agent.llmCredentialId ?? null,
    model: agent.model,
    temperature: agent.temperature,
    bufferSeconds: agent.bufferSeconds,
    contextConfig: { ...defaultAgent.contextConfig, ...agent.contextConfig },
    splittingConfig: { ...defaultAgent.splittingConfig, ...agent.splittingConfig },
    pauseConfig: {
      ...pauseConfig,
      exemptionPhrases: Array.isArray(pauseConfig.exemptionPhrases)
        ? pauseConfig.exemptionPhrases
        : [],
    },
    keywordConfig: {
      ...keywordConfig,
      stopPhrases: Array.isArray(keywordConfig.stopPhrases) ? keywordConfig.stopPhrases : [],
      resumePhrases: Array.isArray(keywordConfig.resumePhrases) ? keywordConfig.resumePhrases : [],
    },
    timezone: agent.timezone || defaultAgent.timezone,
    toolCallsLimit: typeof agent.toolCallsLimit === 'number'
      ? agent.toolCallsLimit
      : (defaultAgent.toolCallsLimit ?? 10),
    limitsConfig: {
      dailyTokens: typeof agent.limitsConfig?.dailyTokens === 'number'
        ? agent.limitsConfig.dailyTokens
        : defaultAgent.limitsConfig.dailyTokens,
      clientDailyTokens: typeof agent.limitsConfig?.clientDailyTokens === 'number'
        ? agent.limitsConfig.clientDailyTokens
        : defaultAgent.limitsConfig.clientDailyTokens,
      limitMessage: typeof agent.limitsConfig?.limitMessage === 'string'
        ? agent.limitsConfig.limitMessage
        : defaultAgent.limitsConfig.limitMessage,
    },
    prompts: Array.isArray(agent.prompts)
      ? agent.prompts.map(p => ({
          id: String(p.id),
          name: String(p.name),
          content: String(p.content),
        }))
      : [],
    knowledgeConfig: {
      enabled: Boolean(agent.knowledgeConfig?.enabled),
      sourceIds: Array.isArray(agent.knowledgeConfig?.sourceIds)
        ? agent.knowledgeConfig.sourceIds.map(String)
        : defaultAgent.knowledgeConfig.sourceIds,
      topK: typeof agent.knowledgeConfig?.topK === 'number'
        ? agent.knowledgeConfig.topK
        : defaultAgent.knowledgeConfig.topK,
      maxChars: typeof agent.knowledgeConfig?.maxChars === 'number'
        ? agent.knowledgeConfig.maxChars
        : defaultAgent.knowledgeConfig.maxChars,
    },
    scheduleConfig: {
      enabled: Boolean(agent.scheduleConfig?.enabled),
      days: agent.scheduleConfig?.days && typeof agent.scheduleConfig.days === 'object'
        ? agent.scheduleConfig.days
        : defaultAgent.scheduleConfig.days,
      offHoursMode: agent.scheduleConfig?.offHoursMode === 'message' ||
        agent.scheduleConfig?.offHoursMode === 'reply'
          ? agent.scheduleConfig.offHoursMode
          : 'silent',
      offHoursMessage: typeof agent.scheduleConfig?.offHoursMessage === 'string'
        ? agent.scheduleConfig.offHoursMessage
        : defaultAgent.scheduleConfig.offHoursMessage,
    },
    replyMode: agent.replyMode === 'copilot' ? 'copilot' : 'auto',
    followUpConfig: {
      enabled: Boolean(agent.followUpConfig?.enabled),
      steps: Array.isArray(agent.followUpConfig?.steps)
        ? agent.followUpConfig.steps.map(s => ({
            delayMinutes: typeof s.delayMinutes === 'number' ? s.delayMinutes : 1,
            mode: s.mode === 'ai' ? 'ai' : 'template',
            text: typeof s.text === 'string' ? s.text : '',
          }))
        : defaultAgent.followUpConfig.steps,
    },
    replyFilter: {
      skipExistingChats: agent.replyFilter?.skipExistingChats !== undefined
        ? Boolean(agent.replyFilter.skipExistingChats)
        : defaultAgent.replyFilter.skipExistingChats,
      stopList: Array.isArray(agent.replyFilter?.stopList)
        ? agent.replyFilter.stopList.map(String)
        : defaultAgent.replyFilter.stopList,
    },
  };
}
