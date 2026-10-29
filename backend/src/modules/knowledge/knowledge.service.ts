import {
  Injectable,
  NotFoundException,
  BadRequestException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import {
  CreateKnowledgeSourceDto,
  UpdateKnowledgeSourceDto,
} from './dto/knowledge.dto';

export function splitSentences(text: string): string[] {
  const regex = /([^.!?]+[.!?]+(?:\s+|$)|[^.!?]+$)/g;
  const matches = text.match(regex);
  return matches ? matches.map((s) => s.trim()).filter(Boolean) : [text.trim()];
}

export function chunk(rawText: string): string[] {
  if (!rawText) return [];
  const normalized = rawText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (!normalized) return [];

  const rawParagraphs = normalized.split(/\n\n+/);
  const chunks: string[] = [];
  let currentHeader = '';
  let currentChunkBody = '';

  function flushChunk() {
    if (!currentChunkBody.trim()) return;
    const prefix = currentHeader ? `${currentHeader}\n` : '';
    chunks.push(prefix + currentChunkBody.trim());
    currentChunkBody = '';
  }

  function processParagraph(p: string) {
    const maxLen = 1000;
    const headerPrefixLen = currentHeader ? currentHeader.length + 1 : 0;
    const effectiveLimit = Math.max(100, maxLen - headerPrefixLen);

    const testChunk = currentChunkBody ? `${currentChunkBody}\n\n${p}` : p;
    if (testChunk.length <= effectiveLimit) {
      currentChunkBody = testChunk;
      return;
    }

    if (currentChunkBody) {
      flushChunk();
    }

    if (p.length <= effectiveLimit) {
      currentChunkBody = p;
      return;
    }

    const sentences = splitSentences(p);
    for (const sent of sentences) {
      if (sent.length <= effectiveLimit) {
        const testSentChunk = currentChunkBody ? `${currentChunkBody} ${sent}` : sent;
        if (testSentChunk.length <= effectiveLimit) {
          currentChunkBody = testSentChunk;
        } else {
          flushChunk();
          currentChunkBody = sent;
        }
      } else {
        flushChunk();
        let remainingSent = sent;
        while (remainingSent.length > 0) {
          const slice = remainingSent.slice(0, effectiveLimit);
          remainingSent = remainingSent.slice(effectiveLimit);
          chunks.push((currentHeader ? `${currentHeader}\n` : '') + slice.trim());
        }
      }
    }
  }

  for (const para of rawParagraphs) {
    const trimmedPara = para.trim();
    if (!trimmedPara) continue;

    if (trimmedPara.startsWith('#')) {
      const firstLineEnd = trimmedPara.indexOf('\n');
      if (firstLineEnd === -1) {
        flushChunk();
        currentHeader = trimmedPara;
        continue;
      } else {
        flushChunk();
        currentHeader = trimmedPara.slice(0, firstLineEnd).trim();
        const remaining = trimmedPara.slice(firstLineEnd + 1).trim();
        if (remaining) {
          processParagraph(remaining);
        }
        continue;
      }
    }

    processParagraph(trimmedPara);
  }

  flushChunk();
  return chunks.filter((c) => c.trim().length > 0);
}

export function extractSearchTerms(query: string): string[] {
  if (!query) return [];
  const words = query.match(/[\p{L}\p{N}]+/gu) || [];
  const terms: string[] = [];
  const seen = new Set<string>();

  for (const w of words) {
    const lower = w.toLowerCase();
    if (lower.length >= 3 && !seen.has(lower)) {
      seen.add(lower);
      terms.push(lower);
      if (terms.length >= 12) break;
    }
  }
  return terms;
}

@Injectable()
export class KnowledgeService {
  constructor(private readonly prisma: PrismaService) {}

  async list(organizationId: string) {
    const [sources, agents] = await Promise.all([
      this.prisma.knowledgeSource.findMany({
        where: { organizationId },
        orderBy: { updatedAt: 'desc' },
      }),
      this.prisma.agent.findMany({
        where: { organizationId },
        select: { knowledgeConfig: true },
      }),
    ]);

    return sources.map((s) => {
      let agentCount = 0;
      for (const a of agents) {
        const cfg = (a.knowledgeConfig as any) || {};
        if (Array.isArray(cfg.sourceIds) && cfg.sourceIds.includes(s.id)) {
          agentCount++;
        }
      }

      return {
        id: s.id,
        name: s.name,
        chunkCount: s.chunkCount,
        charCount: s.content.length,
        agentCount,
        createdAt: s.createdAt,
        updatedAt: s.updatedAt,
      };
    });
  }

  async get(organizationId: string, id: string) {
    const source = await this.prisma.knowledgeSource.findFirst({
      where: { id, organizationId },
    });
    if (!source) {
      throw new NotFoundException(`Источник знаний с ID ${id} не найден`);
    }
    return source;
  }

  async create(organizationId: string, dto: CreateKnowledgeSourceDto) {
    const name = dto.name?.trim();
    if (!name || name.length < 1 || name.length > 120) {
      throw new BadRequestException('Название источника должно быть от 1 до 120 символов');
    }
    if (!dto.content || dto.content.length < 1) {
      throw new BadRequestException('Содержимое источника не может быть пустым');
    }
    if (dto.content.length > 200000) {
      throw new BadRequestException('Не более 200 000 символов');
    }

    const chunkTexts = chunk(dto.content);

    return this.prisma.$transaction(async (tx) => {
      const source = await tx.knowledgeSource.create({
        data: {
          organizationId,
          name,
          content: dto.content,
          chunkCount: chunkTexts.length,
        },
      });

      if (chunkTexts.length > 0) {
        await tx.knowledgeChunk.createMany({
          data: chunkTexts.map((cText, idx) => ({
            sourceId: source.id,
            organizationId,
            position: idx,
            content: cText,
          })),
        });
      }

      return source;
    });
  }

  async update(organizationId: string, id: string, dto: UpdateKnowledgeSourceDto) {
    const existing = await this.get(organizationId, id);

    let name = existing.name;
    if (dto.name !== undefined) {
      const trimmed = dto.name.trim();
      if (!trimmed || trimmed.length < 1 || trimmed.length > 120) {
        throw new BadRequestException('Название источника должно быть от 1 до 120 символов');
      }
      name = trimmed;
    }

    if (dto.content !== undefined) {
      if (!dto.content || dto.content.length < 1) {
        throw new BadRequestException('Содержимое источника не может быть пустым');
      }
      if (dto.content.length > 200000) {
        throw new BadRequestException('Не более 200 000 символов');
      }

      const chunkTexts = chunk(dto.content);

      return this.prisma.$transaction(async (tx) => {
        await tx.knowledgeChunk.deleteMany({
          where: { sourceId: id },
        });

        const updated = await tx.knowledgeSource.update({
          where: { id },
          data: {
            name,
            content: dto.content,
            chunkCount: chunkTexts.length,
          },
        });

        if (chunkTexts.length > 0) {
          await tx.knowledgeChunk.createMany({
            data: chunkTexts.map((cText, idx) => ({
              sourceId: id,
              organizationId,
              position: idx,
              content: cText,
            })),
          });
        }

        return updated;
      });
    }

    return this.prisma.knowledgeSource.update({
      where: { id },
      data: { name },
    });
  }

  async remove(organizationId: string, id: string) {
    await this.get(organizationId, id);

    await this.prisma.knowledgeSource.delete({
      where: { id },
    });

    // Remove id from knowledgeConfig.sourceIds of all agents in organization
    const agents = await this.prisma.agent.findMany({
      where: { organizationId },
    });

    for (const agent of agents) {
      const cfg = (agent.knowledgeConfig as any) || {};
      if (Array.isArray(cfg.sourceIds) && cfg.sourceIds.includes(id)) {
        const updatedSourceIds = cfg.sourceIds.filter((sid: string) => sid !== id);
        await this.prisma.agent.update({
          where: { id: agent.id },
          data: {
            knowledgeConfig: {
              ...cfg,
              sourceIds: updatedSourceIds,
            },
          },
        });
      }
    }

    return;
  }

  async search(
    organizationId: string,
    query: string,
    sourceIds?: string[],
    topK: number = 5,
  ): Promise<
    Array<{
      chunkId: string;
      sourceId: string;
      sourceName: string;
      position: number;
      content: string;
      rank: number;
    }>
  > {
    const terms = extractSearchTerms(query);
    if (terms.length === 0) {
      return [];
    }

    const tsQueryString = terms.map((t) => `${t}:*`).join(' | ');

    const sourceFilter =
      sourceIds && sourceIds.length > 0
        ? Prisma.sql`AND kc."sourceId" IN (${Prisma.join(
            sourceIds.map((id) => Prisma.sql`${id}::uuid`),
          )})`
        : Prisma.empty;

    const rows = await this.prisma.$queryRaw<any[]>`
      SELECT
        kc.id AS "chunkId",
        kc."sourceId",
        ks.name AS "sourceName",
        kc.position,
        kc.content,
        ts_rank_cd(to_tsvector('russian', kc.content), to_tsquery('russian', ${tsQueryString})) AS rank
      FROM knowledge_chunks kc
      JOIN knowledge_sources ks ON kc."sourceId" = ks.id
      WHERE kc."organizationId" = ${organizationId}::uuid
        ${sourceFilter}
        AND to_tsvector('russian', kc.content) @@ to_tsquery('russian', ${tsQueryString})
      ORDER BY rank DESC, kc.position ASC
      LIMIT ${topK};
    `;

    return rows.map((r) => ({
      chunkId: r.chunkId,
      sourceId: r.sourceId,
      sourceName: r.sourceName,
      position: Number(r.position),
      content: r.content,
      rank: Number(r.rank),
    }));
  }

  async getChunks(organizationId: string, id: string) {
    await this.get(organizationId, id);

    return this.prisma.knowledgeChunk.findMany({
      where: { sourceId: id, organizationId },
      orderBy: { position: 'asc' },
      select: {
        id: true,
        position: true,
        content: true,
      },
    });
  }
}
