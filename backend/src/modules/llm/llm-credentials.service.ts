import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { CryptoService } from '../crypto/crypto.service';
import {
  filterChatModels,
  getProviderCatalogEntry,
  LLM_PROVIDER_CATALOG,
  LlmProviderCatalogEntry,
} from './provider-catalog';
import { assertSafeUrl, SAFE_URL_ERROR_MESSAGE } from '../../common/net/safe-url';
import { CreateLlmCredentialDto, UpdateLlmCredentialDto } from './dto/llm-credential.dto';

export interface RecommendedTierItem {
  id: string;
  tier: 'fast' | 'smart';
  title: string;
  hint: string;
  label: string;
}

export interface ModelsResponseDto {
  source: 'provider' | 'suggested';
  models: { id: string; label: string }[];
  recommended: RecommendedTierItem[];
  defaultModel: string | null;
}

interface CachedModels {
  timestamp: number;
  data: ModelsResponseDto;
}

@Injectable()
export class LlmCredentialsService {
  private readonly logger = new Logger(LlmCredentialsService.name);
  private readonly modelsCache = new Map<string, CachedModels>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly cryptoService: CryptoService,
  ) {}

  getProvidersCatalog(mode: 'mock' | 'live') {
    return {
      mode,
      providers: LLM_PROVIDER_CATALOG.map((p) => ({
        id: p.id,
        label: p.label,
        kind: p.kind,
        docsUrl: p.docsUrl,
        needsBaseUrl: p.baseUrl === null,
        extraFields: p.extraFields || [],
        recommended: p.recommended,
        suggestedModels: p.suggestedModels,
        supportsTools: p.supportsTools,
      })),
    };
  }

  async listCredentials(organizationId: string) {
    const credentials = await this.prisma.llmCredential.findMany({
      where: { organizationId },
      include: {
        _count: {
          select: { agents: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    return credentials.map((c) => ({
      id: c.id,
      provider: c.provider,
      label: c.label,
      baseUrl: c.baseUrl,
      keyLast4: c.keyLast4,
      extra: c.extra,
      status: c.status,
      lastError: c.lastError,
      lastCheckedAt: c.lastCheckedAt,
      createdAt: c.createdAt,
      agentsCount: c._count.agents,
    }));
  }

  async getCredentialOrThrow(organizationId: string, id: string) {
    const cred = await this.prisma.llmCredential.findFirst({
      where: { id, organizationId },
      include: {
        _count: {
          select: { agents: true },
        },
      },
    });
    if (!cred) {
      throw new NotFoundException(`Ключ ИИ с ID ${id} не найден`);
    }
    return cred;
  }

  async createCredential(organizationId: string, dto: CreateLlmCredentialDto) {
    const providerId = (dto.provider || '').toLowerCase().trim();
    if (!providerId) {
      throw new BadRequestException('Укажите провайдера');
    }

    const catalogEntry = getProviderCatalogEntry(providerId);
    if (!catalogEntry && providerId !== 'custom') {
      throw new BadRequestException('Неизвестный провайдер');
    }

    const apiKey = (dto.apiKey || '').trim();
    if (!apiKey) {
      throw new BadRequestException('Укажите ключ');
    }

    if (providerId === 'custom' || providerId === 'azure') {
      if (!dto.baseUrl || !dto.baseUrl.trim()) {
        throw new BadRequestException('Укажите адрес API');
      }
    }

    let baseUrlToSave: string | null = null;
    if (dto.baseUrl && dto.baseUrl.trim()) {
      await assertSafeUrl(dto.baseUrl.trim());
      baseUrlToSave = dto.baseUrl.trim();
    }

    // Check duplicate for non-custom providers
    if (providerId !== 'custom') {
      const existing = await this.prisma.llmCredential.findFirst({
        where: { organizationId, provider: providerId },
      });
      if (existing) {
        throw new ConflictException('Этот провайдер уже подключён');
      }
    }

    const encryptedKey = this.cryptoService.encrypt(apiKey);
    const keyLast4 = apiKey.length >= 4 ? apiKey.slice(-4) : apiKey;
    const label = dto.label?.trim() || catalogEntry?.label || (providerId === 'custom' ? 'Другое' : providerId);

    const credential = await this.prisma.llmCredential.create({
      data: {
        organizationId,
        provider: providerId,
        label,
        baseUrl: baseUrlToSave,
        encryptedKey,
        keyLast4,
        extra: dto.extra ? (dto.extra as any) : undefined,
        status: 'unchecked',
      },
    });

    // Run immediate check
    const checkResult = await this.executeCheck(credential, apiKey);
    const updated = await this.prisma.llmCredential.update({
      where: { id: credential.id },
      data: {
        status: checkResult.status,
        lastError: checkResult.lastError,
        lastCheckedAt: new Date(),
      },
    });

    return {
      id: updated.id,
      provider: updated.provider,
      label: updated.label,
      baseUrl: updated.baseUrl,
      keyLast4: updated.keyLast4,
      extra: updated.extra,
      status: updated.status,
      lastError: updated.lastError,
      lastCheckedAt: updated.lastCheckedAt,
      createdAt: updated.createdAt,
      agentsCount: 0,
    };
  }

  async updateCredential(organizationId: string, id: string, dto: UpdateLlmCredentialDto) {
    const credential = await this.getCredentialOrThrow(organizationId, id);

    let encryptedKey = credential.encryptedKey;
    let keyLast4 = credential.keyLast4;
    let plainKeyToTest: string | null = null;
    let keyChanged = false;

    if (dto.apiKey !== undefined) {
      const apiKey = dto.apiKey.trim();
      if (!apiKey) {
        throw new BadRequestException('Укажите ключ');
      }
      encryptedKey = this.cryptoService.encrypt(apiKey);
      keyLast4 = apiKey.length >= 4 ? apiKey.slice(-4) : apiKey;
      plainKeyToTest = apiKey;
      keyChanged = true;
    }

    let baseUrlToSave = credential.baseUrl;
    let baseUrlChanged = false;
    if (dto.baseUrl !== undefined) {
      if (dto.baseUrl && dto.baseUrl.trim()) {
        await assertSafeUrl(dto.baseUrl.trim());
        baseUrlToSave = dto.baseUrl.trim();
      } else {
        if (credential.provider === 'custom' || credential.provider === 'azure') {
          throw new BadRequestException('Укажите адрес API');
        }
        baseUrlToSave = null;
      }
      baseUrlChanged = true;
    }

    const label = dto.label !== undefined ? (dto.label.trim() || credential.label) : credential.label;
    const extra = dto.extra !== undefined ? (dto.extra as any) : credential.extra;

    let updated = await this.prisma.llmCredential.update({
      where: { id },
      data: {
        label,
        baseUrl: baseUrlToSave,
        encryptedKey,
        keyLast4,
        extra,
      },
      include: {
        _count: {
          select: { agents: true },
        },
      },
    });

    // Invalidate cached models if credentials changed
    if (keyChanged || baseUrlChanged) {
      this.modelsCache.delete(id);
      const keyForCheck = plainKeyToTest || this.cryptoService.decrypt(updated.encryptedKey);
      const checkResult = await this.executeCheck(updated, keyForCheck);

      updated = await this.prisma.llmCredential.update({
        where: { id },
        data: {
          status: checkResult.status,
          lastError: checkResult.lastError,
          lastCheckedAt: new Date(),
        },
        include: {
          _count: {
            select: { agents: true },
          },
        },
      });
    }

    return {
      id: updated.id,
      provider: updated.provider,
      label: updated.label,
      baseUrl: updated.baseUrl,
      keyLast4: updated.keyLast4,
      extra: updated.extra,
      status: updated.status,
      lastError: updated.lastError,
      lastCheckedAt: updated.lastCheckedAt,
      createdAt: updated.createdAt,
      agentsCount: updated._count.agents,
    };
  }

  async deleteCredential(organizationId: string, id: string) {
    await this.getCredentialOrThrow(organizationId, id);

    const agentsDetached = await this.prisma.agent.count({
      where: { llmCredentialId: id, organizationId },
    });

    await this.prisma.llmCredential.delete({
      where: { id },
    });

    this.modelsCache.delete(id);

    return { ok: true, agentsDetached };
  }

  async checkCredential(organizationId: string, id: string) {
    const credential = await this.getCredentialOrThrow(organizationId, id);
    const plainApiKey = this.cryptoService.decrypt(credential.encryptedKey);

    const checkResult = await this.executeCheck(credential, plainApiKey);

    await this.prisma.llmCredential.update({
      where: { id },
      data: {
        status: checkResult.status,
        lastError: checkResult.lastError,
        lastCheckedAt: new Date(),
      },
    });

    return {
      status: checkResult.status,
      lastError: checkResult.lastError,
      modelsCount: checkResult.modelsCount,
    };
  }

  async getModels(organizationId: string, id: string): Promise<ModelsResponseDto> {
    const credential = await this.getCredentialOrThrow(organizationId, id);

    const cached = this.modelsCache.get(id);
    if (cached && Date.now() - cached.timestamp < 10 * 60 * 1000) {
      return cached.data;
    }

    const entry = getProviderCatalogEntry(credential.provider);
    const suggested = entry?.suggestedModels || [];
    const filteredSuggested = filterChatModels(suggested.map((m) => ({ id: m, label: m })));

    if (!entry?.listModels && credential.provider !== 'custom') {
      const { recommended, defaultModel } = this.buildRecommended(entry, filteredSuggested, 'suggested');
      const result: ModelsResponseDto = {
        source: 'suggested',
        models: filteredSuggested,
        recommended,
        defaultModel,
      };
      this.modelsCache.set(id, { timestamp: Date.now(), data: result });
      return result;
    }

    // Try fetching from provider GET /models
    try {
      const baseUrl = (credential.baseUrl || entry?.baseUrl || '').replace(/\/$/, '');
      if (!baseUrl) {
        throw new Error('No baseUrl');
      }
      await assertSafeUrl(baseUrl);

      const plainApiKey = this.cryptoService.decrypt(credential.encryptedKey);
      const headers = this.authHeaders(credential.provider, plainApiKey, credential.extra);

      const res = await fetch(`${baseUrl}/models`, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(10000),
        redirect: 'manual',
      });

      if (res.ok) {
        const json = await res.json();
        if (Array.isArray(json?.data) && json.data.length > 0) {
          const rawModels = json.data.map((m: any) => ({
            id: m.id,
            label: m.display_name || m.name || m.id,
          }));
          const models = filterChatModels(rawModels);
          const { recommended, defaultModel } = this.buildRecommended(entry, models, 'provider');
          const result: ModelsResponseDto = {
            source: 'provider',
            models,
            recommended,
            defaultModel,
          };
          this.modelsCache.set(id, { timestamp: Date.now(), data: result });
          return result;
        }
      } else {
        this.logger.warn(
          `Failed to fetch models for provider ${credential.provider} (${id}): HTTP ${res.status}`,
        );
      }
    } catch (err: any) {
      this.logger.warn(
        `Failed to fetch models for provider ${credential.provider} (${id}): ${err?.message || err}`,
      );
    }

    const { recommended, defaultModel } = this.buildRecommended(entry, filteredSuggested, 'suggested');
    const fallback: ModelsResponseDto = {
      source: 'suggested',
      models: filteredSuggested,
      recommended,
      defaultModel,
    };
    return fallback;
  }

  private buildRecommended(
    entry: LlmProviderCatalogEntry | undefined,
    models: { id: string; label: string }[],
    source: 'provider' | 'suggested',
  ): { recommended: RecommendedTierItem[]; defaultModel: string | null } {
    const recommendedList: RecommendedTierItem[] = [];

    const fastCandidates = entry?.recommended?.fast || [];
    const smartCandidates = entry?.recommended?.smart || [];

    if (source === 'provider') {
      const fastMatch = fastCandidates.find((cand) => models.some((m) => m.id === cand.id));
      if (fastMatch) {
        const modelObj = models.find((m) => m.id === fastMatch.id);
        recommendedList.push({
          id: fastMatch.id,
          tier: 'fast',
          title: 'Быстрая и недорогая',
          hint: 'Подходит для большинства чатов',
          label: modelObj?.label || fastMatch.label || fastMatch.id,
        });
      }

      const smartMatch = smartCandidates.find((cand) => models.some((m) => m.id === cand.id));
      if (smartMatch) {
        const modelObj = models.find((m) => m.id === smartMatch.id);
        recommendedList.push({
          id: smartMatch.id,
          tier: 'smart',
          title: 'Умная',
          hint: 'Лучше разбирается в сложных вопросах, дороже',
          label: modelObj?.label || smartMatch.label || smartMatch.id,
        });
      }
    } else {
      if (fastCandidates.length > 0) {
        const fastCand = fastCandidates[0];
        const modelObj = models.find((m) => m.id === fastCand.id);
        recommendedList.push({
          id: fastCand.id,
          tier: 'fast',
          title: 'Быстрая и недорогая',
          hint: 'Подходит для большинства чатов',
          label: fastCand.label || modelObj?.label || fastCand.id,
        });
      }

      if (smartCandidates.length > 0) {
        const smartCand = smartCandidates[0];
        const modelObj = models.find((m) => m.id === smartCand.id);
        recommendedList.push({
          id: smartCand.id,
          tier: 'smart',
          title: 'Умная',
          hint: 'Лучше разбирается в сложных вопросах, дороже',
          label: smartCand.label || modelObj?.label || smartCand.id,
        });
      }
    }

    const fastRec = recommendedList.find((r) => r.tier === 'fast');
    const smartRec = recommendedList.find((r) => r.tier === 'smart');
    const defaultModel = fastRec?.id || smartRec?.id || models[0]?.id || null;

    return { recommended: recommendedList, defaultModel };
  }

  private async executeCheck(
    credential: { provider: string; baseUrl: string | null; extra: any },
    plainApiKey: string,
  ): Promise<{ status: string; lastError: string | null; modelsCount?: number }> {
    const entry = getProviderCatalogEntry(credential.provider);
    const baseUrl = (credential.baseUrl || entry?.baseUrl || '').replace(/\/$/, '');

    if (!baseUrl) {
      return { status: 'error', lastError: 'Укажите адрес API' };
    }

    try {
      await assertSafeUrl(baseUrl);
    } catch (err: any) {
      return { status: 'error', lastError: SAFE_URL_ERROR_MESSAGE };
    }

    const timeout = AbortSignal.timeout(15000);

    try {
      let res: Response;

      if (credential.provider === 'openrouter') {
        const headers = this.authHeaders(credential.provider, plainApiKey, credential.extra);
        res = await fetch(`${baseUrl}/key`, {
          method: 'GET',
          headers,
          signal: timeout,
          redirect: 'manual',
        });
      } else if (entry?.kind === 'anthropic') {
        res = await fetch(`${baseUrl}/models`, {
          method: 'GET',
          headers: this.authHeaders(credential.provider, plainApiKey, credential.extra),
          signal: timeout,
          redirect: 'manual',
        });
      } else if (entry?.kind === 'azure') {
        const extra = credential.extra as any;
        const apiVersion = extra?.apiVersion || '2024-02-15-preview';
        const deployment = extra?.deployment || entry.suggestedModels[0];
        res = await fetch(`${baseUrl}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'api-key': plainApiKey,
          },
          body: JSON.stringify({
            messages: [{ role: 'user', content: 'hi' }],
            max_tokens: 1,
          }),
          signal: timeout,
          redirect: 'manual',
        });
      } else if (entry?.listModels && credential.provider !== 'yandex') {
        // OpenAI-compatible with listModels: GET /models
        const headers = this.authHeaders(credential.provider, plainApiKey, credential.extra);
        res = await fetch(`${baseUrl}/models`, {
          method: 'GET',
          headers,
          signal: timeout,
          redirect: 'manual',
        });
      } else {
        // 1-token generation fallback (e.g. Perplexity, Yandex)
        const headers: Record<string, string> = {
          'Content-Type': 'application/json',
        };
        Object.assign(headers, this.authHeaders(credential.provider, plainApiKey, credential.extra));
        const model = entry?.suggestedModels[0] || 'gpt-4o-mini';
        res = await fetch(`${baseUrl}/chat/completions`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            model,
            max_tokens: 1,
            messages: [{ role: 'user', content: 'hi' }],
          }),
          signal: timeout,
          redirect: 'manual',
        });
      }

      if (res.status >= 300 && res.status < 400) {
        return { status: 'error', lastError: SAFE_URL_ERROR_MESSAGE };
      }

      if (res.status === 200) {
        let modelsCount: number | undefined;
        try {
          const json = await res.json();
          if (Array.isArray(json?.data)) {
            modelsCount = json.data.length;
          }
        } catch {}
        return { status: 'ok', lastError: null, modelsCount };
      }

      if (res.status === 401 || res.status === 403) {
        return { status: 'invalid', lastError: 'Неверный ключ или нет доступа' };
      }

      if (res.status === 402) {
        return { status: 'error', lastError: 'Нет средств на балансе провайдера' };
      }

      let errText = '';
      try {
        errText = await res.text();
      } catch {}

      const errLower = errText.toLowerCase();
      if (
        (res.status === 400 || res.status === 404) &&
        (errLower.includes('api key') ||
          errLower.includes('api_key') ||
          errLower.includes('apikey') ||
          errLower.includes('authentication') ||
          errLower.includes('unauthorized'))
      ) {
        return { status: 'invalid', lastError: 'Неверный ключ или нет доступа' };
      }

      if (
        errLower.includes('insufficient_quota') ||
        errLower.includes('credit') ||
        errLower.includes('balance') ||
        errLower.includes('billing')
      ) {
        return { status: 'error', lastError: 'Нет средств на балансе провайдера' };
      }

      if (res.status === 429) {
        return { status: 'error', lastError: 'Провайдер ограничил запросы, попробуйте позже' };
      }

      return { status: 'error', lastError: 'Провайдер недоступен' };
    } catch (err: any) {
      if (err instanceof BadRequestException) {
        return { status: 'error', lastError: err.message };
      }
      return { status: 'error', lastError: 'Провайдер недоступен' };
    }
  }

  private authHeaders(provider: string, apiKey: string, extra: any): Record<string, string> {
    if (provider === 'anthropic') {
      return { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01' };
    }
    if (provider === 'yandex') {
      return extra?.folderId
        ? { Authorization: `Api-Key ${apiKey}`, 'x-folder-id': String(extra.folderId) }
        : { Authorization: `Api-Key ${apiKey}` };
    }
    if (provider === 'openrouter') {
      return {
        Authorization: `Bearer ${apiKey}`,
        'HTTP-Referer': process.env.FRONTEND_URL || 'http://localhost:3000',
        'X-Title': 'Agent Desk',
      };
    }
    return { Authorization: `Bearer ${apiKey}` };
  }
}
