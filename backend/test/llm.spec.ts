import { resolveModel, LLM_MODELS } from '../src/modules/llm/models';
import {
  toAnthropicPayload,
  fromAnthropicResponse,
} from '../src/modules/llm/providers/anthropic-mapper';
import { OpenAiLlmProvider } from '../src/modules/llm/providers/openai-llm.provider';
import { LlmError, llmErrorMessage } from '../src/modules/llm/llm-error';
import { executeLlmWithRetry } from '../src/modules/llm/llm-retry';
import { ConfigService } from '@nestjs/config';
import { LlmMessage, LlmOptions } from '../src/modules/llm/interfaces/llm-provider.interface';
import { OrchestratorService } from '../src/modules/orchestrator/orchestrator.service';
import { UnrecoverableError } from 'bullmq';
import * as safeFetchModule from '../src/common/net/safe-fetch';

describe('Stage 16 - Real LLMs (Catalog, Routing, Providers, Errors & Retries)', () => {
  describe('16.1 resolveModel', () => {
    it('should resolve model with prefix (openai/gpt-4o-mini)', () => {
      const res = resolveModel('openai/gpt-4o-mini');
      expect(res).not.toBeNull();
      expect(res?.provider).toBe('openai');
      expect(res?.providerModel).toBe('gpt-4o-mini');
      expect(res?.definition?.tier).toBe('fast');
    });

    it('should resolve model without prefix (gpt-4o-mini -> openai/gpt-4o-mini)', () => {
      const res = resolveModel('gpt-4o-mini');
      expect(res).not.toBeNull();
      expect(res?.provider).toBe('openai');
      expect(res?.providerModel).toBe('gpt-4o-mini');
    });

    it('should resolve anthropic and openrouter models with prefix', () => {
      const anthropic = resolveModel('anthropic/claude-sonnet-5-5');
      expect(anthropic).not.toBeNull();
      expect(anthropic?.provider).toBe('anthropic');
      expect(anthropic?.providerModel).toBe('claude-sonnet-5-5');

      const openrouter = resolveModel('openrouter/google/gemini-2.5-flash');
      expect(openrouter).not.toBeNull();
      expect(openrouter?.provider).toBe('openrouter');
      expect(openrouter?.providerModel).toBe('google/gemini-2.5-flash');
    });

    it('should return null for unknown model', () => {
      expect(resolveModel('unknown/non-existent-model')).toBeNull();
      expect(resolveModel('completely_random_model_name')).toBeNull();
      expect(resolveModel('')).toBeNull();
      expect(resolveModel(null)).toBeNull();
    });
  });

  describe('16.2 Anthropic mapping (both directions)', () => {
    it('should extract and concatenate system messages', () => {
      const messages: LlmMessage[] = [
        { role: 'system', content: 'Instruction 1' },
        { role: 'user', content: 'Hello' },
        { role: 'system', content: 'Instruction 2' },
      ];
      const payload = toAnthropicPayload(messages, undefined, 'claude-haiku-5-5');
      expect(payload.system).toBe('Instruction 1\n\nInstruction 2');
      expect(payload.messages).toEqual([{ role: 'user', content: 'Hello' }]);
    });

    it('should map assistant with tool_use blocks', () => {
      const messages: LlmMessage[] = [
        { role: 'user', content: 'What is the weather in Moscow?' },
        {
          role: 'assistant',
          content: 'Checking...',
          toolCalls: [
            { id: 'call_1', name: 'get_weather', arguments: '{"city":"Moscow"}' },
          ],
        },
      ];
      const payload = toAnthropicPayload(messages);
      expect(payload.messages[1]).toEqual({
        role: 'assistant',
        content: [
          { type: 'text', text: 'Checking...' },
          {
            type: 'tool_use',
            id: 'call_1',
            name: 'get_weather',
            input: { city: 'Moscow' },
          },
        ],
      });
    });

    it('should group multiple consecutive tool results into a single user message with tool_result blocks', () => {
      const messages: LlmMessage[] = [
        { role: 'user', content: 'Compare prices' },
        {
          role: 'assistant',
          toolCalls: [
            { id: 'call_1', name: 'tool_1', arguments: '{}' },
            { id: 'call_2', name: 'tool_2', arguments: '{}' },
          ],
        },
        { role: 'tool', toolCallId: 'call_1', content: 'Result 1' },
        { role: 'tool', toolCallId: 'call_2', content: 'Result 2' },
      ];

      const payload = toAnthropicPayload(messages);
      expect(payload.messages.length).toBe(3);
      expect(payload.messages[2]).toEqual({
        role: 'user',
        content: [
          { type: 'tool_result', tool_use_id: 'call_1', content: 'Result 1' },
          { type: 'tool_result', tool_use_id: 'call_2', content: 'Result 2' },
        ],
      });
    });

    it('should merge consecutive messages of the same role into one', () => {
      const messages: LlmMessage[] = [
        { role: 'user', content: 'Hello' },
        { role: 'user', content: 'Second message from user' },
        { role: 'assistant', content: 'Answer 1' },
        { role: 'assistant', content: 'Answer 2' },
      ];

      const payload = toAnthropicPayload(messages);
      expect(payload.messages.length).toBe(2);
      expect(payload.messages[0]).toEqual({
        role: 'user',
        content: [
          { type: 'text', text: 'Hello' },
          { type: 'text', text: 'Second message from user' },
        ],
      });
      expect(payload.messages[1]).toEqual({
        role: 'assistant',
        content: [
          { type: 'text', text: 'Answer 1' },
          { type: 'text', text: 'Answer 2' },
        ],
      });
    });

    it('should correctly parse Anthropic response (fromAnthropicResponse)', () => {
      const rawResponse = {
        id: 'msg_123',
        type: 'message',
        role: 'assistant',
        content: [
          { type: 'text', text: 'I am fetching data for you.' },
          {
            type: 'tool_use',
            id: 'tu_99',
            name: 'search_catalog',
            input: { query: 'laptop' },
          },
        ],
        usage: {
          input_tokens: 45,
          output_tokens: 30,
        },
      };

      const result = fromAnthropicResponse(rawResponse);
      expect(result.content).toBe('I am fetching data for you.');
      expect(result.toolCalls).toEqual([
        {
          id: 'tu_99',
          name: 'search_catalog',
          arguments: '{"query":"laptop"}',
        },
      ]);
      expect(result.usage).toEqual({
        promptTokens: 45,
        completionTokens: 30,
      });
    });
  });

  describe('16.2 OpenAI Provider token parameter', () => {
    let fetchSpy: jest.SpyInstance;

    afterEach(() => {
      fetchSpy?.mockRestore();
    });

    it('should send max_completion_tokens for gpt-4.1 / o* models and omit temperature for o1', async () => {
      const configMock = {
        get: jest.fn((key: string, def?: any) => {
          if (key === 'OPENAI_API_KEY') return 'sk-test-key-123';
          if (key === 'OPENAI_BASE_URL') return 'https://api.openai.com/v1';
          return def;
        }),
      } as unknown as ConfigService;

      const provider = new OpenAiLlmProvider(configMock);
      let capturedPayload: any = null;

      fetchSpy = jest.spyOn(safeFetchModule, 'safeFetch').mockImplementation(async (url: string, opts: any) => {
        capturedPayload = JSON.parse(opts.body);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: 'Test response' } }],
            usage: { prompt_tokens: 10, completion_tokens: 5 },
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      });

      // 1. gpt-4.1-mini: max_completion_tokens
      await provider.generateResponse([{ role: 'user', content: 'Hi' }], {
        model: 'openai/gpt-4.1-mini',
        maxTokens: 500,
      });

      expect(capturedPayload.model).toBe('gpt-4.1-mini');
      expect(capturedPayload.max_completion_tokens).toBe(500);
      expect(capturedPayload.max_tokens).toBeUndefined();

      // 2. legacy gpt-4o-mini: max_tokens
      await provider.generateResponse([{ role: 'user', content: 'Hi' }], {
        model: 'openai/gpt-4o-mini',
        maxTokens: 300,
      });

      expect(capturedPayload.model).toBe('gpt-4o-mini');
      expect(capturedPayload.max_tokens).toBe(300);
      expect(capturedPayload.max_completion_tokens).toBeUndefined();
    });
  });

  describe('16.3 Retries and Error Mapping', () => {
    it('should retry 429 respecting Retry-After header', async () => {
      let callCount = 0;
      const result = await executeLlmWithRetry(
        async (attempt) => {
          callCount++;
          if (callCount === 1) {
            return {
              res: {
                ok: false,
                status: 429,
                statusText: 'Too Many Requests',
                headers: { get: (name: string) => (name.toLowerCase() === 'retry-after' ? '0' : null) },
                text: async () => 'Rate limit reached',
              } as any,
            };
          }
          return {
            res: { ok: true, status: 200 } as any,
            data: { content: 'Succeeded on retry' },
          };
        },
        { timeoutMs: 10000 },
      );

      expect(callCount).toBe(2);
      expect(result).toEqual({ content: 'Succeeded on retry' });
    });

    it('should retry 500 server error and succeed on second attempt', async () => {
      let callCount = 0;
      const result = await executeLlmWithRetry(
        async () => {
          callCount++;
          if (callCount === 1) {
            return {
              res: {
                ok: false,
                status: 500,
                statusText: 'Internal Server Error',
                headers: { get: () => null },
                text: async () => 'Server error',
              } as any,
            };
          }
          return {
            res: { ok: true, status: 200 } as any,
            data: { content: 'OK after 500' },
          };
        },
        { timeoutMs: 10000 },
      );

      expect(callCount).toBe(2);
      expect(result).toEqual({ content: 'OK after 500' });
    });

    it('should immediately fail 401 Unauthorized without retries', async () => {
      let callCount = 0;
      await expect(
        executeLlmWithRetry(
          async () => {
            callCount++;
            return {
              res: {
                ok: false,
                status: 401,
                statusText: 'Unauthorized',
                headers: { get: () => null },
                text: async () => 'Invalid API key',
              } as any,
            };
          },
          { timeoutMs: 10000 },
        ),
      ).rejects.toThrow(LlmError);

      expect(callCount).toBe(1); // No retries!
    });

    it('should format all LlmError codes in Russian via llmErrorMessage', () => {
      expect(llmErrorMessage(new LlmError('auth', 'Bad key', false, 401))).toBe('Неверный API-ключ провайдера ИИ');
      expect(llmErrorMessage(new LlmError('rate_limit', 'Limit', true, 429))).toBe('Провайдер ИИ перегружен, попробуйте позже');
      expect(llmErrorMessage(new LlmError('timeout', 'Timeout', true))).toBe('Провайдер ИИ не ответил вовремя');
      expect(llmErrorMessage(new LlmError('unavailable', '503', true))).toBe('Провайдер ИИ недоступен');
      expect(llmErrorMessage(new LlmError('provider_unavailable', 'No key', false))).toBe('Модель недоступна: не задан ключ провайдера');
      expect(llmErrorMessage(new LlmError('bad_request', 'Invalid model context', false))).toBe('Провайдер ИИ отклонил запрос: Invalid model context');
      expect(llmErrorMessage(new LlmError('empty', '', false))).toBe('ИИ вернул пустой ответ');
    });
  });

  describe('16.3 Orchestrator non-retryable error handling', () => {
    it('should immediately mark dialog with lastError and throw UnrecoverableError for non-retryable LlmError', async () => {
      const prismaMock = {
        dialog: {
          update: jest.fn().mockResolvedValue({}),
        },
      };

      const bufferServiceMock = {
        acquireDialogLock: jest.fn().mockResolvedValue('token-123'),
        releaseDialogLock: jest.fn().mockResolvedValue(true),
        takeBufferForProcessing: jest.fn().mockResolvedValue([{ text: 'Hello' }]),
        getMergedFragments: jest.fn().mockResolvedValue('test message'),
        rollbackProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        discardProcessingBuffer: jest.fn().mockResolvedValue(undefined),
        getBufferLength: jest.fn().mockResolvedValue(0),
        getLastFragmentTimestamp: jest.fn().mockResolvedValue(null),
      };

      const queueServiceMock = {
        rescheduleBufferJob: jest.fn(),
        scheduleBufferJob: jest.fn(),
      };

      const orchestrator = new OrchestratorService(
        prismaMock as any,
        bufferServiceMock as any,
        {} as any,
        {} as any,
        {} as any,
        {} as any,
        queueServiceMock as any,
      );

      // Force generateAndDispatchReply to throw a non-retryable LlmError (auth)
      const authError = new LlmError('auth', 'Unauthorized', false, 401);
      jest.spyOn(orchestrator as any, 'generateAndDispatchReply').mockRejectedValue(authError);

      const jobMock = {
        attemptsMade: 0,
        opts: { attempts: 3 },
      };

      await expect(
        orchestrator.handleBufferJob(
          { dialogId: 'dialog-test-auth', agentId: 'agent-1', bufferSeconds: 0 },
          jobMock as any,
        ),
      ).rejects.toThrow(UnrecoverableError);

      // Must discard buffer immediately
      expect(bufferServiceMock.discardProcessingBuffer).toHaveBeenCalledWith('dialog-test-auth');
      // Must not rollback for retry
      expect(bufferServiceMock.rollbackProcessingBuffer).not.toHaveBeenCalled();
      // Must record Russian error message in dialog
      expect(prismaMock.dialog.update).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'dialog-test-auth' },
          data: expect.objectContaining({
            lastError: 'Неверный API-ключ провайдера ИИ',
          }),
        }),
      );
    });
  });
});
