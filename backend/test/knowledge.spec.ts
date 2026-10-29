import { BadRequestException } from '@nestjs/common';
import { chunk, extractSearchTerms, KnowledgeService } from '../src/modules/knowledge/knowledge.service';
import { MockLlmProvider } from '../src/modules/llm/providers/mock-llm.provider';
import { AgentsService } from '../src/modules/agents/agents.service';
import { PrismaService } from '../src/modules/prisma/prisma.service';

describe('Stage 10 — Knowledge Base (RAG) Spec', () => {
  describe('1. chunk(text) function', () => {
    it('should split text with headers, preserving headers in subsequent chunks', () => {
      const text = `
# Тарифы и цены
Базовый тариф стоит 1000 рублей в месяц.

Продвинутый тариф стоит 2500 рублей в месяц.

# Контакты
Наш телефон: +7 999 123-45-67.
      `;

      const chunks = chunk(text);
      expect(chunks.length).toBe(2);
      expect(chunks[0]).toContain('# Тарифы и цены');
      expect(chunks[0]).toContain('Базовый тариф');
      expect(chunks[0]).toContain('Продвинутый тариф');
      expect(chunks[1]).toContain('# Контакты');
      expect(chunks[1]).toContain('Наш телефон');
    });

    it('should split long paragraphs by sentences', () => {
      const sentence = 'Это длинное предложение для теста нарезки текста на предложения. ';
      const longPara = sentence.repeat(25); // ~1650 chars
      const text = `# Раздел\n${longPara}`;

      const chunks = chunk(text);
      expect(chunks.length).toBeGreaterThan(1);
      for (const ch of chunks) {
        expect(ch.length).toBeLessThanOrEqual(1050); // with header prefix
      }
    });

    it('should hard split sentence longer than 1000 chars', () => {
      const hugeSentence = 'а'.repeat(2500);
      const chunks = chunk(hugeSentence);
      expect(chunks.length).toBe(3);
      expect(chunks[0].length).toBe(1000);
      expect(chunks[1].length).toBe(1000);
      expect(chunks[2].length).toBe(500);
    });

    it('should collapse 3+ empty lines and discard empty chunks', () => {
      const text = `


# Раздел 1



Текст раздела.




      `;
      const chunks = chunk(text);
      expect(chunks.length).toBe(1);
      expect(chunks[0]).toBe('# Раздел 1\nТекст раздела.');
    });
  });

  describe('2. extractSearchTerms function', () => {
    it('should extract unique lowercase terms >= 3 characters, max 12 terms', () => {
      const query = 'где и как купить тариф Pro или базовый тариф для бота? 123 & | : \' test';
      const terms = extractSearchTerms(query);

      // "где", "как", "купить", "тариф", "pro", "или", "базовый", "для", "бота", "123", "test"
      // "и" is length 1 (<3)
      expect(terms).not.toContain('и');
      expect(terms).toContain('где');
      expect(terms).toContain('как');
      expect(terms).toContain('купить');
      expect(terms).toContain('тариф');
      // No duplicates:
      expect(terms.filter((t) => t === 'тариф').length).toBe(1);
      // Special characters stripped by regex
      expect(terms).not.toContain('&');
      expect(terms).not.toContain('|');
      expect(terms.length).toBeLessThanOrEqual(12);
    });

    it('should return empty array when no valid terms exist', () => {
      expect(extractSearchTerms('')).toEqual([]);
      expect(extractSearchTerms('!@#$%^&*()_+')).toEqual([]);
      expect(extractSearchTerms('я ты он')).toEqual([]);
    });
  });

  describe('3. MockLlmProvider knowledge base response', () => {
    it('should prioritize knowledge base block over standard keyword responses', async () => {
      const provider = new MockLlmProvider();
      const messages = [
        {
          role: 'system' as const,
          content: `Ты ассистент.
## Сведения из базы знаний
Отвечай, опираясь на эти сведения, если они относятся к вопросу. Если нужного ответа в них нет — не выдумывай.

[1] «Прайс-лист»
Стоимость доставки по городу составляет 500 рублей при заказе от 5000 бесплатно.

[2] «Контакты»
Адрес: ул. Пушкина, 10.`,
        },
        {
          role: 'user' as const,
          content: 'Какая цена доставки?', // has keyword "цена", but knowledge base must win!
        },
      ];

      const res = await provider.generateResponse(messages);
      expect(res.content).toBe(
        'По базе знаний: Стоимость доставки по городу составляет 500 рублей при заказе от 5000 бесплатно.',
      );
    });
  });

  describe('4. AgentsService: sourceId validation in knowledgeConfig', () => {
    it('should throw BadRequestException (400) if sourceId is not in organization', async () => {
      const prismaMock = {
        knowledgeSource: {
          count: jest.fn().mockResolvedValue(0), // found 0 sources
        },
      } as unknown as PrismaService;

      const service = new AgentsService(prismaMock);

      await expect(
        service.create('org-1', {
          name: 'Test Agent',
          systemPrompt: 'Prompt',
          knowledgeConfig: {
            enabled: true,
            sourceIds: ['00000000-0000-0000-0000-000000000001'],
          },
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('5. KnowledgeService.remove cleans sourceIds from agents', () => {
    it('should delete source and remove its id from all agents in organization', async () => {
      const sourceId = 'source-123';
      const prismaMock = {
        knowledgeSource: {
          findFirst: jest.fn().mockResolvedValue({ id: sourceId, organizationId: 'org-1' }),
          delete: jest.fn().mockResolvedValue({ id: sourceId }),
        },
        agent: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'agent-1',
              knowledgeConfig: { enabled: true, sourceIds: [sourceId, 'source-456'] },
            },
            {
              id: 'agent-2',
              knowledgeConfig: { enabled: false, sourceIds: ['source-999'] },
            },
          ]),
          update: jest.fn(),
        },
      } as unknown as PrismaService;

      const service = new KnowledgeService(prismaMock);
      await service.remove('org-1', sourceId);

      expect(prismaMock.knowledgeSource.delete).toHaveBeenCalledWith({ where: { id: sourceId } });
      expect(prismaMock.agent.update).toHaveBeenCalledWith({
        where: { id: 'agent-1' },
        data: {
          knowledgeConfig: {
            enabled: true,
            sourceIds: ['source-456'],
          },
        },
      });
      expect(prismaMock.agent.update).not.toHaveBeenCalledWith(
        expect.objectContaining({ where: { id: 'agent-2' } }),
      );
    });
  });
});
