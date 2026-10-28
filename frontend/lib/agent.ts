import type { Agent, AgentInput } from './types';

export const defaultAgent: AgentInput = {
  name: '',
  isActive: true,
  systemPrompt: '',
  model: 'gpt-4o-mini',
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
};

type AgentFromApi = Omit<
  Agent,
  'contextConfig' | 'splittingConfig' | 'pauseConfig' | 'keywordConfig' | 'timezone'
> & {
  contextConfig?: Partial<Agent['contextConfig']> | null;
  splittingConfig?: Partial<AgentInput['splittingConfig']> | null;
  pauseConfig?: Partial<AgentInput['pauseConfig']> | null;
  keywordConfig?: Partial<AgentInput['keywordConfig']> | null;
  timezone?: string | null;
};

export function normalizeAgent(agent: AgentFromApi): AgentInput {
  const pauseConfig = { ...defaultAgent.pauseConfig, ...agent.pauseConfig };
  const keywordConfig = { ...defaultAgent.keywordConfig, ...agent.keywordConfig };
  return {
    name: agent.name,
    isActive: agent.isActive,
    systemPrompt: agent.systemPrompt,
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
  };
}
