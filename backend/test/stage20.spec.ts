import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import * as dns from 'node:dns/promises';
import { assertSafeUrl, isPrivateOrLoopbackIp, SAFE_URL_ERROR_MESSAGE } from '../src/common/net/safe-url';
import * as safeFetchModule from '../src/common/net/safe-fetch';
import { LLM_PROVIDER_CATALOG, getProviderCatalogEntry } from '../src/modules/llm/provider-catalog';
import { LlmCredentialsService } from '../src/modules/llm/llm-credentials.service';
import { LlmService } from '../src/modules/llm/llm.service';
import { OpenAiLlmProvider } from '../src/modules/llm/providers/openai-llm.provider';
import { AnthropicLlmProvider } from '../src/modules/llm/providers/anthropic-llm.provider';
import { MockLlmProvider } from '../src/modules/llm/providers/mock-llm.provider';
import { CryptoService } from '../src/modules/crypto/crypto.service';
import { FunctionsService } from '../src/modules/functions/functions.service';
import { AgentsService } from '../src/modules/agents/agents.service';
import { ConfigService } from '@nestjs/config';
import { LlmError } from '../src/modules/llm/llm-error';

describe('Stage 20 - Tenant AI Credentials & SSRF Protection', () => {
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

  describe('20.3 SSRF Protection (safe-url)', () => {
    it('isPrivateOrLoopbackIp correctly identifies private and loopback IPs', () => {
      expect(isPrivateOrLoopbackIp('127.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('10.0.0.5')).toBe(true);
      expect(isPrivateOrLoopbackIp('172.16.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('192.168.1.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('169.254.1.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('100.64.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('0.0.0.0')).toBe(true);
      expect(isPrivateOrLoopbackIp('::1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::')).toBe(true);
      expect(isPrivateOrLoopbackIp('fe80::1')).toBe(true);
      expect(isPrivateOrLoopbackIp('fc00::1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::ffff:127.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('8.8.8.8')).toBe(false);
      expect(isPrivateOrLoopbackIp('1.1.1.1')).toBe(false);
    });

    it('assertSafeUrl rejects non-HTTPS, localhost, private IPs, single-label hosts and unresolvable domains', async () => {
      await expect(assertSafeUrl('http://localhost:8000')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://127.0.0.1')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://10.0.0.5')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://postgres')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://redis:6379')).rejects.toThrow(BadRequestException);

      // Mock DNS resolving to private IP
      const originalLookup = dns.lookup;
      (dns as any).lookup = jest.fn().mockResolvedValue([{ address: '192.168.1.10', family: 4 }]);
      try {
        await expect(assertSafeUrl('https://internal.company.corp')).rejects.toThrow(BadRequestException);
      } finally {
        (dns as any).lookup = originalLookup;
      }
    });

    it('assertSafeUrl accepts public HTTPS domain resolving to public IP', async () => {
      const originalLookup = dns.lookup;
      (dns as any).lookup = jest.fn().mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
      try {
        const parsed = await assertSafeUrl('https://api.openai.com/v1');
        expect(parsed.hostname).toBe('api.openai.com');
      } finally {
        (dns as any).lookup = originalLookup;
      }
    });

    it('SSRF is applied to agent function webhook validation', async () => {
      const prismaMock: any = {
        agent: {
          findFirst: jest.fn().mockResolvedValue({ id: 'agent-1', organizationId: 'org-1' }),
        },
      };
      const functionsService = new FunctionsService(prismaMock);

      await expect(
        functionsService.create('org-1', 'agent-1', {
          name: 'fn_test',
          description: 'test function',
          parameters: [],
          responseMode: 'silent',
          webhook: { url: 'http://localhost:5000/hook' },
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('20.1 & 20.4 Credential Storage, Encryption & API', () => {
    it('encrypts API key; returns only keyLast4 in list and create responses, never encryptedKey', async () => {
      let savedRecord: any = null;
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue(null),
          create: jest.fn().mockImplementation(async ({ data }) => {
            savedRecord = { id: 'cred-1', ...data, createdAt: new Date() };
            return savedRecord;
          }),
          update: jest.fn().mockImplementation(async ({ data }) => {
            savedRecord = { ...savedRecord, ...data };
            return savedRecord;
          }),
          findMany: jest.fn().mockImplementation(async () => [
            {
              id: 'cred-1',
              provider: 'openai',
              label: 'OpenAI',
              baseUrl: 'https://api.openai.com/v1',
              keyLast4: '4321',
              encryptedKey: 'secret_encrypted_data',
              extra: null,
              status: 'ok',
              lastError: null,
              lastCheckedAt: new Date(),
              createdAt: new Date(),
              _count: { agents: 2 },
            },
          ]),
        },
      };

      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      // Mock safe dns lookup and check request
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-4o' }] }),
      } as any);

      const created = await credentialsService.createCredential('org-1', {
        provider: 'openai',
        apiKey: 'sk-test-secret-key-12344321',
      });

      expect(created.keyLast4).toBe('4321');
      expect((created as any).encryptedKey).toBeUndefined();
      expect((created as any).apiKey).toBeUndefined();

      // Check DB stored encrypted value
      expect(savedRecord.encryptedKey).not.toContain('12344321');
      expect(cryptoService.decrypt(savedRecord.encryptedKey)).toBe('sk-test-secret-key-12344321');

      // Check list response
      const list = await credentialsService.listCredentials('org-1');
      expect(list[0].keyLast4).toBe('4321');
      expect(list[0].agentsCount).toBe(2);
      expect((list[0] as any).encryptedKey).toBeUndefined();

      safeFetchSpy.mockRestore();
    });

    it('rejects duplicate non-custom provider with 409 Conflict', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cred-existing', provider: 'openai' }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      await expect(
        credentialsService.createCredential('org-1', {
          provider: 'openai',
          apiKey: 'sk-new-key',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('validates llmCredentialId on Agent create and update (rejects unknown/foreign credential with 400)', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue(null), // not found in org
        },
      };
      const agentsService = new AgentsService(prismaMock);

      await expect(
        agentsService.create('org-1', {
          name: 'Agent 1',
          systemPrompt: 'Prompt',
          llmCredentialId: '00000000-0000-0000-0000-000000000001',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('deleteCredential detaches agents and returns agentsDetached count', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({ id: 'cred-del', organizationId: 'org-1' }),
          delete: jest.fn().mockResolvedValue({ id: 'cred-del' }),
        },
        agent: {
          count: jest.fn().mockResolvedValue(3),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const res = await credentialsService.deleteCredential('org-1', 'cred-del');
      expect(res).toEqual({ ok: true, agentsDetached: 3 });
      expect(prismaMock.llmCredential.delete).toHaveBeenCalledWith({ where: { id: 'cred-del' } });
    });
  });

  describe('20.5 Credential Checking (checkCredential)', () => {
    it('sets status=ok on 200 response', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-1',
            provider: 'openai',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-test-valid'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };

      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ data: [{ id: 'gpt-4o' }, { id: 'gpt-4o-mini' }] }),
      } as any);

      const res = await credentialsService.checkCredential('org-1', 'cred-1');
      expect(res.status).toBe('ok');
      expect(res.lastError).toBeNull();
      expect(res.modelsCount).toBe(2);

      safeFetchSpy.mockRestore();
    });

    it('sets status=invalid on 401/403 response', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-1',
            provider: 'openai',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-test-bad'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };

      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Invalid API key',
      } as any);

      const res = await credentialsService.checkCredential('org-1', 'cred-1');
      expect(res.status).toBe('invalid');
      expect(res.lastError).toBe('Неверный ключ или нет доступа');

      safeFetchSpy.mockRestore();
    });

    it('sets status=error with "Нет средств на балансе провайдера" on 402 or insufficient_quota text', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-1',
            provider: 'openai',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-test-no-quota'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };

      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: false,
        status: 429,
        text: async () => 'You have exceeded your current quota (insufficient_quota)',
      } as any);

      const res = await credentialsService.checkCredential('org-1', 'cred-1');
      expect(res.status).toBe('error');
      expect(res.lastError).toBe('Нет средств на балансе провайдера');

      safeFetchSpy.mockRestore();
    });

    it('sets status=error with "Провайдер недоступен" on timeout/network abort', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-1',
            provider: 'openai',
            baseUrl: null,
            encryptedKey: cryptoService.encrypt('sk-test-timeout'),
          }),
          update: jest.fn().mockImplementation(({ data }) => data),
        },
      };

      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockRejectedValue(new Error('Fetch timed out'));

      const res = await credentialsService.checkCredential('org-1', 'cred-1');
      expect(res.status).toBe('error');
      expect(res.lastError).toBe('Провайдер недоступен');

      safeFetchSpy.mockRestore();
    });
  });

  describe('20.6 Generation in LIVE mode', () => {
    it('throws unrecoverable error and does not dispatch reply when agent has no credential', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      };
      const mockLlm = new MockLlmProvider();
      const openAiLlm = new OpenAiLlmProvider(configMock);
      const llmService = new LlmService(
        configMock,
        mockLlm,
        openAiLlm,
        undefined,
        undefined,
        prismaMock,
        cryptoService,
      );

      await expect(
        llmService.generateReply('org-1', [{ role: 'user', content: 'Привет' }], {
          agent: { id: 'agent-no-key', llmCredentialId: null },
        }),
      ).rejects.toThrow('Не подключён ключ ИИ: добавьте его в разделе «Провайдеры ИИ»');
    });

    it('routes OpenAI-compatible requests with decrypted key and stripped prefix', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-deepseek',
            provider: 'deepseek',
            encryptedKey: cryptoService.encrypt('sk-deepseek-key'),
            baseUrl: 'https://api.deepseek.com/v1',
          }),
        },
      };

      const mockLlm = new MockLlmProvider();
      const openAiLlm = new OpenAiLlmProvider(configMock);
      const llmService = new LlmService(
        configMock,
        mockLlm,
        openAiLlm,
        undefined,
        undefined,
        prismaMock,
        cryptoService,
      );

      let capturedUrl = '';
      let capturedHeaders: any = {};
      let capturedBody: any = {};

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string, opts: any) => {
        capturedUrl = url;
        capturedHeaders = opts.headers;
        capturedBody = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'Deepseek ответ' } }],
            usage: { prompt_tokens: 5, completion_tokens: 10 },
          }),
        } as any;
      });

      const res = await llmService.generateReply(
        'org-1',
        [{ role: 'user', content: 'Тест' }],
        {
          agent: { id: 'agent-ds', llmCredentialId: 'cred-deepseek' },
          model: 'deepseek/deepseek-chat', // Prefix matching provider should be stripped
        },
      );

      expect(res.content).toBe('Deepseek ответ');
      expect(capturedUrl).toBe('https://api.deepseek.com/v1/chat/completions');
      expect(capturedHeaders['Authorization']).toBe('Bearer sk-deepseek-key');
      expect(capturedBody.model).toBe('deepseek-chat');

      safeFetchSpy.mockRestore();
    });

    it('sets OpenRouter specific headers only for openrouter provider', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-or',
            provider: 'openrouter',
            encryptedKey: cryptoService.encrypt('sk-or-key'),
            baseUrl: 'https://openrouter.ai/api/v1',
          }),
        },
      };

      const mockLlm = new MockLlmProvider();
      const openAiLlm = new OpenAiLlmProvider(configMock);
      const llmService = new LlmService(
        configMock,
        mockLlm,
        openAiLlm,
        undefined,
        undefined,
        prismaMock,
        cryptoService,
      );

      let capturedHeaders: any = {};
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string, opts: any) => {
        capturedHeaders = opts.headers;
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'OpenRouter ответ' } }],
          }),
        } as any;
      });

      await llmService.generateReply('org-1', [{ role: 'user', content: 'Привет' }], {
        agent: { id: 'agent-or', llmCredentialId: 'cred-or' },
        model: 'openai/gpt-4o',
      });

      expect(capturedHeaders['HTTP-Referer']).toBe('http://localhost:3000');
      expect(capturedHeaders['X-Title']).toBe('Agent Desk');

      safeFetchSpy.mockRestore();
    });

    it('omits tools when provider catalog has supportsTools: false (e.g. perplexity)', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-pplx',
            provider: 'perplexity',
            encryptedKey: cryptoService.encrypt('pplx-key'),
            baseUrl: 'https://api.perplexity.ai',
          }),
        },
      };

      const mockLlm = new MockLlmProvider();
      const openAiLlm = new OpenAiLlmProvider(configMock);
      const llmService = new LlmService(
        configMock,
        mockLlm,
        openAiLlm,
        undefined,
        undefined,
        prismaMock,
        cryptoService,
      );

      let capturedBody: any = {};
      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string, opts: any) => {
        capturedBody = JSON.parse(opts.body);
        return {
          ok: true,
          status: 200,
          json: async () => ({
            choices: [{ message: { content: 'Perplexity ответ' } }],
          }),
        } as any;
      });

      await llmService.generateReply('org-1', [{ role: 'user', content: 'Привет' }], {
        agent: { id: 'agent-pplx', llmCredentialId: 'cred-pplx' },
        model: 'sonar',
        tools: [
          {
            name: 'get_weather',
            description: 'Get weather',
            parameters: {},
          },
        ],
      });

      expect(capturedBody.tools).toBeUndefined();

      safeFetchSpy.mockRestore();
    });

    it('updates credential to status=invalid when provider returns 401 during generation', async () => {
      const updateMock = jest.fn().mockResolvedValue({});
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-revoked',
            provider: 'openai',
            encryptedKey: cryptoService.encrypt('sk-revoked-key'),
            baseUrl: 'https://api.openai.com/v1',
          }),
          update: updateMock,
        },
      };

      const mockLlm = new MockLlmProvider();
      const openAiLlm = new OpenAiLlmProvider(configMock);
      const llmService = new LlmService(
        configMock,
        mockLlm,
        openAiLlm,
        undefined,
        undefined,
        prismaMock,
        cryptoService,
      );

      const safeFetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockResolvedValue({
        ok: false,
        status: 401,
        text: async () => 'Unauthorized: Key revoked',
      } as any);

      await expect(
        llmService.generateReply('org-1', [{ role: 'user', content: 'Привет' }], {
          agent: { id: 'agent-1', llmCredentialId: 'cred-revoked' },
          model: 'gpt-4o-mini',
        }),
      ).rejects.toThrow();

      expect(updateMock).toHaveBeenCalledWith({
        where: { id: 'cred-revoked' },
        data: expect.objectContaining({
          status: 'invalid',
          lastError: 'Неверный ключ или нет доступа',
        }),
      });

      safeFetchSpy.mockRestore();
    });
  });

  describe('20.4 Models Endpoint', () => {
    it('returns suggested models when listModels fails or is unsupported', async () => {
      const prismaMock: any = {
        llmCredential: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'cred-pplx',
            provider: 'perplexity',
            encryptedKey: cryptoService.encrypt('key'),
          }),
        },
      };
      const credentialsService = new LlmCredentialsService(prismaMock, cryptoService);

      const modelsRes = await credentialsService.getModels('org-1', 'cred-pplx');
      expect(modelsRes.source).toBe('suggested');
      expect(modelsRes.models.map((m) => m.id)).toEqual(['sonar', 'sonar-pro', 'sonar-reasoning']);
    });
  });
});
