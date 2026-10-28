import type { Agent, AgentInput } from './types';

export const defaultAgent: AgentInput = {
  name: '',
  isActive: true,
  systemPrompt: '',
  model: 'gpt-4o-mini',
  temperature: 0.5,
  bufferSeconds: 0,
  splittingConfig: { enabled: false, delimiter: 'double_newline', fixedDelaySeconds: 2 },
  pauseConfig: { userIntervention: false, autoResumeHours: 0 },
};

type AgentFromApi = Omit<Agent, 'splittingConfig' | 'pauseConfig'> & {
  splittingConfig?: Partial<AgentInput['splittingConfig']> | null;
  pauseConfig?: Partial<AgentInput['pauseConfig']> | null;
};

export function normalizeAgent(agent: AgentFromApi): AgentInput {
  return {
    name: agent.name,
    isActive: agent.isActive,
    systemPrompt: agent.systemPrompt,
    model: agent.model,
    temperature: agent.temperature,
    bufferSeconds: agent.bufferSeconds,
    splittingConfig: { ...defaultAgent.splittingConfig, ...agent.splittingConfig },
    pauseConfig: { ...defaultAgent.pauseConfig, ...agent.pauseConfig },
  };
}
