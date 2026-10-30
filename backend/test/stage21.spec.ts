import { BadRequestException } from '@nestjs/common';
import {
  LLM_PROVIDER_CATALOG,
  getProviderCatalogEntry,
  isChatModel,
  filterChatModels,
} from '../src/modules/llm/provider-catalog';
import { LlmCredentialsService } from '../src/modules/llm/llm-credentials.service';
import { CryptoService } from '../src/modules/crypto/crypto.service';
import { AgentsService } from '../src/modules/agents/agents.service';
import * as safeFetchModule from '../src/common/net/safe-fetch';

describe('Stage 21 & 21.1 - Model Selection, Recommended Models & Verification', () => {
  const testKeyHex = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
  let configMock: any;
  let cryptoService: CryptoService;

  beforeEach(() => {
    configMock = {
      get: jest.fn((key: string, def?: any) => {
        if (key === 'APP_ENCRYPTION_KEY_HEX') return testKeyHex;
        if (key === 'LLM_PROVIDER') return 'live';
        if (key === 'FRONTEND_URL') return 'http://localhost:3000';
        return def;
      }),
    };
    cryptoService = new CryptoService(configMock as any);
  });

  describe('21.1 Catalog Recommended Models & isChatModel Filtering', () => {
    it('all providers in catalog have recommended structure with fast and smart candidate objects', () => {
      for (const entry of LLM_PROVIDER_CATALOG) {
        expect(entry.recommended).toBeDefined();
        expect(Array.isArray(entry.recommended.fast)).toBe(true);
        expect(Array.isArray(entry.recommended.smart)).toBe(true);

        if (entry.id === 'azure' || entry.id === 'custom') {
          expect(entry.recommended.fast).toHaveLength(0);
          expect(entry.recommended.smart).toHaveLength(0);
          expect(entry.suggestedModels).toHaveLength(0);
        } else {
          expect(entry.recommended.fast.length).toBeGreaterThan(0);
          expect(entry.recommended.smart.length).toBeGreaterThan(0);
          expect(entry.suggestedModels).toEqual(
            Array.from(new Set([...entry.recommended.fast.map((c) => c.id), ...entry.recommended.smart.map((c) => c.id)])),
          );
        }
      }
    });

    it('correctly matches specified candidates and human-readable labels for key providers (21.1-B2)', () => {
      const openai = getProviderCatalogEntry('openai');
      expect(openai?.recommended.fast.map((c) => c.id)).toEqual(['gpt-5.4-mini', 'gpt-5.6-luna', 'gpt-4.1-mini']);
      expect(openai?.recommended.fast[0].label).toBe('GPT-5.4 Mini');
      expect(openai?.recommended.smart.map((c) => c.id)).toEqual(['gpt-5.5', 'gpt-5.4', 'gpt-4.1']);
      expect(openai?.recommended.smart[0].label).toBe('GPT-5.5');

      const anthropic = getProviderCatalogEntry('anthropic');
      expect(anthropic?.recommended.fast.map((c) => c.id)).toEqual(['claude-haiku-5-5', 'claude-haiku-4-5']);
      expect(anthropic?.recommended.fast[0].label).toBe('Claude Haiku 5.5');
      expect(anthropic?.recommended.smart.map((c) => c.id)).toEqual(['claude-sonnet-5-5', 'claude-sonnet-5']);
      expect(anthropic?.recommended.smart[0].label).toBe('Claude Sonnet 5.5');

      const gemini = getProviderCatalogEntry('gemini');
      expect(gemini?.recommended.fast.map((c) => c.id)).toEqual(['gemini-3.5-flash', 'gemini-3.1-flash-lite', 'gemini-2.5-flash']);
      expect(gemini?.recommended.fast[0].label).toBe('Gemini 3.5 Flash');
      expect(gemini?.recommended.smart.map((c) => c.id)).toEqual(['gemini-3.8-flash', 'gemini-2.5-pro']);
      expect(gemini?.recommended.smart[0].label).toBe('Gemini 3.8 Flash');

      const openrouter = getProviderCatalogEntry('openrouter');
      expect(openrouter?.recommended.fast.map((c) => c.id)).toEqual(['anthropic/claude-haiku-5.5', 'openai/gpt-5.4-mini']);
      expect(openrouter?.recommended.fast[0].label).toBe('Claude Haiku 5.5');
      expect(openrouter?.recommended.smart.map((c) => c.id)).toEqual(['anthropic/claude-sonnet-5.5', 'openai/gpt-5.5']);
      expect(openrouter?.recommended.smart[0].label).toBe('Claude Sonnet 5.5');
    });

    it('filters out :batch, image, embedding, tts, whisper, moderation while preserving :free and standard chat models', () => {
      expect(isChatModel('anthropic/claude-haiku-5.5:batch')).toBe(false);
      expect(isChatModel('openai/gpt-4o:batch')).toBe(false);
      expect(isChatModel('meta-llama/llama-3.2-3b-instruct:free')).toBe(true);

      expect(isChatModel('openai/gpt-5.4-image-2')).toBe(false);
      expect(isChatModel('text-embedding-3-small')).toBe(false);
      expect(isChatModel('text-embedding-ada-002')).toBe(false);
      expect(isChatModel('tts-1')).toBe(false);
      expect(isChatModel('tts-1-hd')).toBe(false);
      expect(isChatModel('whisper-1')).toBe(false);
      expect(isChatModel('text-moderation-latest')).toBe(false);

      expect(isChatModel('gpt-5.4-mini')).toBe(true);
      expect(isChatModel('claude-sonnet-5-5')).toBe(true);
      expect(isChatModel('gemini-3.5-flash')).toBe(true);
      expect(isChatModel('deepseek-chat')).toBe(true);

      const mixed = [
        { id: 'openai/gpt-5.4-mini', label: 'GPT-5.4 Mini' },
        { id: 'openai/gpt-5.4-mini:batch', label: 'Batch' },
        { id: 'text-embedding-3-large', label: 'Embedding' },
        { id: 'meta-llama/llama-3.2-3b:free', label: 'Llama Free' },
        { id: 'whisper-1', label: 'Whisper' },
      ];
      const filtered = filterChatModels(mixed);
      expect(filtered.map((m) => m.id)).toEqual(['openai/gpt-5.4-mini', 'meta-llama/llama-3.2-3b:free']);
    });
  });

  describe('21.1-B1 OpenRouter Auth Verification (/api/v1/key)', () => {
    it('sets status: "invalid" when /key responds with 401', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-or-fake',
            organizationId: 'org-1',
            provider: 'openrouter',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-or-fake-key'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string) => {
        if (url.includes('/key')) {
          return {
            ok: false,
            status: 401,
            text: async () => JSON.stringify({ error: { message: 'Missing Authentication header', code: 401 } }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [] }),
        } as any;
      });

      try {
        const checkRes = await credentialsService.checkCredential('org-1', 'cred-or-fake');
        expect(checkRes.status).toBe('invalid');
        expect(checkRes.lastError).toBe('Неверный ключ или нет доступа');
      } finally {
        safeFetchSpy.mockRestore();
      }
    });

    it('sets status: "ok" when /key responds with 200', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-or-valid',
            organizationId: 'org-1',
            provider: 'openrouter',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-or-valid-key'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string) => {
        if (url.includes('/key')) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              data: {
                label: 'Test Key',
                usage: 0,
                limit: null,
              },
            }),
          } as any;
        }
        return {
          ok: true,
          status: 200,
          json: async () => ({ data: [] }),
        } as any;
      });

      try {
        const checkRes = await credentialsService.checkCredential('org-1', 'cred-or-valid');
        expect(checkRes.status).toBe('ok');
        expect(checkRes.lastError).toBeNull();
      } finally {
        safeFetchSpy.mockRestore();
      }
    });
  });

  describe('21.2 & 21.1-B2 Models Endpoint & Human-Readable Labels', () => {
    it('uses human-readable candidate labels from catalog when source is "suggested" (21.1-B2)', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-anthropic-offline',
            organizationId: 'org-1',
            provider: 'anthropic',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('any-key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Invalid API Key',
      } as any);

      try {
        const res = await credentialsService.getModels('org-1', 'cred-anthropic-offline');
        expect(res.source).toBe('suggested');
        expect(res.recommended).toHaveLength(2);
        // Must be human-readable label 'Claude Haiku 5.5', not raw id 'claude-haiku-5-5'
        expect(res.recommended[0].label).toBe('Claude Haiku 5.5');
        expect(res.recommended[0].id).toBe('claude-haiku-5-5');
        expect(res.recommended[1].label).toBe('Claude Sonnet 5.5');
        expect(res.recommended[1].id).toBe('claude-sonnet-5-5');
        expect(res.defaultModel).toBe('claude-haiku-5-5');
      } finally {
        safeFetchSpy.mockRestore();
      }
    });

    it('selects first matching candidate when present in provider models list and uses provider label', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-openai',
            organizationId: 'org-1',
            provider: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            encryptedKey: cryptoService.encrypt('sk-valid-key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { id: 'gpt-5.4-mini', name: 'GPT-5.4 Mini' },
            { id: 'gpt-5.5', name: 'GPT-5.5' },
            { id: 'gpt-4o', name: 'GPT-4o' },
            { id: 'text-embedding-3-small', name: 'Embedding' },
          ],
        }),
      } as any);

      try {
        const res = await credentialsService.getModels('org-1', 'cred-openai');
        expect(res.source).toBe('provider');
        // Excludes embedding
        expect(res.models.map((m) => m.id)).toEqual(['gpt-5.4-mini', 'gpt-5.5', 'gpt-4o']);

        expect(res.recommended).toHaveLength(2);
        expect(res.recommended[0]).toEqual({
          id: 'gpt-5.4-mini',
          tier: 'fast',
          title: 'Быстрая и недорогая',
          hint: 'Подходит для большинства чатов',
          label: 'GPT-5.4 Mini',
        });
        expect(res.recommended[1]).toEqual({
          id: 'gpt-5.5',
          tier: 'smart',
          title: 'Умная',
          hint: 'Лучше разбирается в сложных вопросах, дороже',
          label: 'GPT-5.5',
        });
        expect(res.defaultModel).toBe('gpt-5.4-mini');
      } finally {
        safeFetchSpy.mockRestore();
      }
    });

    it('falls back to second candidate when first candidate is not in provider list', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-openai-fallback',
            organizationId: 'org-1',
            provider: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            encryptedKey: cryptoService.encrypt('sk-valid-key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      // Provide gpt-5.6-luna (2nd candidate for fast) and gpt-5.4 (2nd candidate for smart)
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({
          data: [
            { id: 'gpt-5.6-luna', name: 'GPT-5.6 Luna' },
            { id: 'gpt-5.4', name: 'GPT-5.4' },
          ],
        }),
      } as any);

      try {
        const res = await credentialsService.getModels('org-1', 'cred-openai-fallback');
        expect(res.source).toBe('provider');
        expect(res.recommended[0].id).toBe('gpt-5.6-luna');
        expect(res.recommended[1].id).toBe('gpt-5.4');
        expect(res.defaultModel).toBe('gpt-5.6-luna');
      } finally {
        safeFetchSpy.mockRestore();
      }
    });

    it('returns source: "suggested" with first candidate without check when provider list fails, and logs warn', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-openai-fail',
            organizationId: 'org-1',
            provider: 'openai',
            baseUrl: 'https://api.openai.com/v1',
            encryptedKey: cryptoService.encrypt('sk-valid-key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const warnSpy = jest.spyOn((credentialsService as any).logger, 'warn').mockImplementation();

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: false,
        status: 500,
        text: async () => 'Internal Server Error',
      } as any);

      try {
        const res = await credentialsService.getModels('org-1', 'cred-openai-fail');
        expect(res.source).toBe('suggested');
        expect(res.recommended[0].id).toBe('gpt-5.4-mini');
        expect(res.recommended[0].label).toBe('GPT-5.4 Mini');
        expect(res.recommended[1].id).toBe('gpt-5.5');
        expect(res.recommended[1].label).toBe('GPT-5.5');
        expect(res.defaultModel).toBe('gpt-5.4-mini');
        expect(warnSpy).toHaveBeenCalledWith(
          expect.stringContaining('Failed to fetch models for provider openai (cred-openai-fail): HTTP 500'),
        );
      } finally {
        warnSpy.mockRestore();
        safeFetchSpy.mockRestore();
      }
    });

    it('returns null defaultModel and empty recommended for azure and custom when no models are available', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-azure',
            organizationId: 'org-1',
            provider: 'azure',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('azure-key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const res = await credentialsService.getModels('org-1', 'cred-azure');
      expect(res.source).toBe('suggested');
      expect(res.models).toHaveLength(0);
      expect(res.recommended).toHaveLength(0);
      expect(res.defaultModel).toBeNull();
    });
  });

  describe('21.3 Agent Model Never Empty', () => {
    let prismaMock: any;
    let credentialsServiceMock: any;
    let agentsService: AgentsService;

    beforeEach(() => {
      prismaMock = {
        agent: {
          create: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'agent-1',
            ...data,
          })),
          findFirst: jest.fn().mockImplementation(async ({ where }) => {
            if (where.id === 'agent-1') {
              return {
                id: 'agent-1',
                organizationId: where.organizationId,
                name: 'Agent 1',
                systemPrompt: 'Prompt',
                model: 'existing/model',
                llmCredentialId: 'cred-old',
                connections: [],
                llmCredential: null,
                _count: { dialogs: 0 },
              };
            }
            return null;
          }),
          update: jest.fn().mockImplementation(async ({ data }) => ({
            id: 'agent-1',
            ...data,
          })),
        },
        llmCredential: {
          findFirst: jest.fn().mockImplementation(async ({ where }) => {
            if (where.id === 'cred-openai') {
              return { id: 'cred-openai', organizationId: where.organizationId, provider: 'openai' };
            }
            if (where.id === 'cred-custom-empty') {
              return { id: 'cred-custom-empty', organizationId: where.organizationId, provider: 'custom' };
            }
            if (where.id === 'cred-old') {
              return { id: 'cred-old', organizationId: where.organizationId, provider: 'openai' };
            }
            return null;
          }),
        },
      };

      credentialsServiceMock = {
        getModels: jest.fn().mockImplementation(async (_orgId, credId) => {
          if (credId === 'cred-openai') {
            return {
              source: 'provider',
              models: [{ id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' }],
              recommended: [{ id: 'gpt-5.4-mini', tier: 'fast', title: 'Быстрая и недорогая', hint: '', label: 'GPT-5.4 Mini' }],
              defaultModel: 'gpt-5.4-mini',
            };
          }
          if (credId === 'cred-old') {
            return {
              source: 'provider',
              models: [{ id: 'gpt-5.4-mini', label: 'GPT-5.4 Mini' }],
              recommended: [{ id: 'gpt-5.4-mini', tier: 'fast', title: 'Быстрая и недорогая', hint: '', label: 'GPT-5.4 Mini' }],
              defaultModel: 'gpt-5.4-mini',
            };
          }
          // cred-custom-empty
          return {
            source: 'suggested',
            models: [],
            recommended: [],
            defaultModel: null,
          };
        }),
      };

      agentsService = new AgentsService(prismaMock, credentialsServiceMock as any);
    });

    it('POST with llmCredentialId and no model sets defaultModel of that credential', async () => {
      const created = await agentsService.create('org-1', {
        name: 'Agent OpenAI',
        systemPrompt: 'System',
        llmCredentialId: 'cred-openai',
      });

      expect(created.model).toBe('gpt-5.4-mini');
      expect(prismaMock.agent.create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            model: 'gpt-5.4-mini',
            llmCredentialId: 'cred-openai',
          }),
        }),
      );
    });

    it('POST with llmCredentialId and empty string model sets defaultModel', async () => {
      const created = await agentsService.create('org-1', {
        name: 'Agent OpenAI',
        systemPrompt: 'System',
        llmCredentialId: 'cred-openai',
        model: '   ',
      });

      expect(created.model).toBe('gpt-5.4-mini');
    });

    it('POST with llmCredentialId whose defaultModel is null throws 400 "Выберите модель"', async () => {
      await expect(
        agentsService.create('org-1', {
          name: 'Agent Custom',
          systemPrompt: 'System',
          llmCredentialId: 'cred-custom-empty',
        }),
      ).rejects.toThrow(new BadRequestException('Выберите модель'));
    });

    it('POST with explicit non-empty model keeps that model', async () => {
      const created = await agentsService.create('org-1', {
        name: 'Agent Custom',
        systemPrompt: 'System',
        llmCredentialId: 'cred-custom-empty',
        model: 'my-custom-deployment-v1',
      });

      expect(created.model).toBe('my-custom-deployment-v1');
    });

    it('PATCH changing llmCredentialId without model updates model to new defaultModel', async () => {
      const updated = await agentsService.update('org-1', 'agent-1', {
        llmCredentialId: 'cred-openai',
      });

      expect(updated.model).toBe('gpt-5.4-mini');
      expect(prismaMock.agent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            model: 'gpt-5.4-mini',
            llmCredentialId: 'cred-openai',
          }),
        }),
      );
    });

    it('PATCH changing llmCredentialId to a credential with null defaultModel and no model throws 400 "Выберите модель"', async () => {
      await expect(
        agentsService.update('org-1', 'agent-1', {
          llmCredentialId: 'cred-custom-empty',
        }),
      ).rejects.toThrow(new BadRequestException('Выберите модель'));
    });

    it('PATCH sending empty model on existing credential resolves defaultModel of that credential', async () => {
      const updated = await agentsService.update('org-1', 'agent-1', {
        model: '',
      });

      expect(updated.model).toBe('gpt-5.4-mini');
    });

    it('PATCH updating other fields without touching model preserves existing model', async () => {
      await agentsService.update('org-1', 'agent-1', {
        name: 'Updated Name Only',
      });

      expect(prismaMock.agent.update).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            name: 'Updated Name Only',
            model: undefined,
          }),
        }),
      );
    });
  });
});
