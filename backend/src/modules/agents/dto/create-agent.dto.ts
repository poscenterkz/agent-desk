import {
  IsNotEmpty,
  IsOptional,
  IsString,
  IsNumber,
  Min,
  Max,
  IsBoolean,
  IsArray,
  ArrayMaxSize,
  MaxLength,
  IsIn,
  IsInt,
  ValidateNested,
  Matches,
  IsUUID,
} from 'class-validator';
import { Type } from 'class-transformer';
import { BadRequestException } from '@nestjs/common';

export class ContextConfigDto {
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  maxMessages?: number = 30;

  @IsOptional()
  @IsInt()
  @Min(0)
  maxAgeHours?: number = 0;
}

export class SplittingConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = false;

  @IsOptional()
  @IsIn(['double_newline', 'newline', 'sentence', 'custom'])
  delimiter?: 'double_newline' | 'newline' | 'sentence' | 'custom' = 'double_newline';

  @IsOptional()
  @IsString()
  @MaxLength(50)
  customDelimiter?: string;

  @IsOptional()
  @IsIn(['fixed', 'random', 'typing'])
  delayMode?: 'fixed' | 'random' | 'typing' = 'fixed';

  @IsOptional()
  @IsNumber()
  @Min(0)
  fixedDelaySeconds?: number = 2;

  @IsOptional()
  @IsNumber()
  @Min(0)
  randomMinSeconds?: number = 2;

  @IsOptional()
  @IsNumber()
  @Min(0)
  randomMaxSeconds?: number = 5;
}

export class PauseConfigDto {
  @IsOptional()
  @IsBoolean()
  userIntervention?: boolean = true;

  @IsOptional()
  @IsNumber()
  @Min(0)
  autoResumeHours?: number = 0;

  @IsOptional()
  @IsBoolean()
  ignoreFirstMessage?: boolean = false;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  exemptionPhrases?: string[] = [];
}

export class KeywordConfigDto {
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  stopPhrases?: string[] = [];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  resumePhrases?: string[] = [];
}

export class LimitsConfigDto {
  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100000000)
  dailyTokens?: number = 0;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(10000000)
  clientDailyTokens?: number = 0;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  limitMessage?: string = '';
}

export class ReplyFilterDto {
  @IsOptional()
  @IsBoolean()
  skipExistingChats?: boolean = true;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  stopList?: string[] = [];
}

export class AgentPromptDto {
  @IsString()
  @Matches(/^[a-z0-9_-]{1,40}$/, {
    message: 'ID промпта должен содержать от 1 до 40 символов [a-z0-9_-]',
  })
  id: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  name: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(16000)
  content: string;
}

export function validateAgentPrompts(prompts?: AgentPromptDto[]) {
  if (!prompts) return;
  if (prompts.length > 10) {
    throw new BadRequestException('Не более 10 дополнительных промптов');
  }
  const seenIds = new Set<string>();
  const seenNames = new Set<string>();

  for (const p of prompts) {
    if (p.id === 'main') {
      throw new BadRequestException('ID "main" зарезервирован для основного промпта');
    }
    if (!p.id || !/^[a-z0-9_-]{1,40}$/.test(p.id)) {
      throw new BadRequestException('ID промпта должен содержать от 1 до 40 символов [a-z0-9_-]');
    }
    const trimmedName = p.name ? p.name.trim() : '';
    if (!trimmedName || trimmedName.length < 1 || trimmedName.length > 60) {
      throw new BadRequestException('Название промпта должно быть от 1 до 60 символов');
    }
    if (!p.content || p.content.length < 1 || p.content.length > 16000) {
      throw new BadRequestException('Содержимое промпта должно быть от 1 до 16 000 символов');
    }

    if (seenIds.has(p.id)) {
      throw new BadRequestException(`ID промптов должны быть уникальными: "${p.id}" дублируется`);
    }
    seenIds.add(p.id);

    const lowerName = trimmedName.toLowerCase();
    if (seenNames.has(lowerName)) {
      throw new BadRequestException(`Названия промптов должны быть уникальными: "${trimmedName}" дублируется`);
    }
    seenNames.add(lowerName);
  }
}

export class KnowledgeConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = false;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(50)
  @IsUUID('4', { each: true })
  sourceIds?: string[] = [];

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(10)
  topK?: number = 4;

  @IsOptional()
  @IsInt()
  @Min(500)
  @Max(8000)
  maxChars?: number = 3000;
}

export class ScheduleIntervalDto {
  @IsString()
  from: string;

  @IsString()
  to: string;
}

export class ScheduleConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = false;

  @IsOptional()
  days?: Record<string, ScheduleIntervalDto[]>;

  @IsOptional()
  @IsIn(['silent', 'message', 'reply'])
  offHoursMode?: 'silent' | 'message' | 'reply' = 'silent';

  @IsOptional()
  @IsString()
  @MaxLength(500)
  offHoursMessage?: string = '';
}

export class FollowUpStepDto {
  @IsInt()
  @Min(1)
  @Max(10080)
  delayMinutes: number;

  @IsIn(['ai', 'template'])
  mode: 'ai' | 'template';

  @IsString()
  @MaxLength(1000)
  text: string;
}

export class FollowUpConfigDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean = false;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(3)
  @ValidateNested({ each: true })
  @Type(() => FollowUpStepDto)
  steps?: FollowUpStepDto[] = [];
}

export function validateScheduleConfig(config: any) {
  if (!config) return;
  if (config.enabled) {
    if (config.offHoursMode && !['silent', 'message', 'reply'].includes(config.offHoursMode)) {
      throw new BadRequestException('Некорректный режим offHoursMode (ожидается silent, message или reply)');
    }
    if (config.offHoursMode === 'message' && (!config.offHoursMessage || config.offHoursMessage.trim().length === 0)) {
      throw new BadRequestException('При режиме "message" поле offHoursMessage обязательно');
    }
    if (config.offHoursMessage && config.offHoursMessage.length > 500) {
      throw new BadRequestException('Сообщение нерабочего времени не должно превышать 500 символов');
    }
    const validDays = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'];
    if (config.days && typeof config.days === 'object') {
      const timeRegex = /^([01]\d|2[0-3]):([0-5]\d)$/;
      const toTimeRegex = /^(([01]\d|2[0-3]):([0-5]\d)|24:00)$/;
      for (const [day, intervals] of Object.entries(config.days)) {
        if (!validDays.includes(day)) {
          throw new BadRequestException(`Неизвестный день недели в расписании: ${day}`);
        }
        if (!Array.isArray(intervals)) {
          throw new BadRequestException(`Интервалы для дня ${day} должны быть массивом`);
        }
        if (intervals.length > 3) {
          throw new BadRequestException(`Не более 3 интервалов для дня ${day}`);
        }
        const parsed: { from: number; to: number }[] = [];
        for (const it of intervals as any[]) {
          if (!it.from || !timeRegex.test(it.from)) {
            throw new BadRequestException(`Некорректное время начала "${it.from}" для дня ${day} (формат HH:MM)`);
          }
          if (!it.to || !toTimeRegex.test(it.to)) {
            throw new BadRequestException(`Некорректное время окончания "${it.to}" для дня ${day} (формат HH:MM или 24:00)`);
          }
          const [fh, fm] = it.from.split(':').map(Number);
          const [th, tm] = it.to.split(':').map(Number);
          const fromMin = fh * 60 + fm;
          const toMin = th * 60 + tm;
          if (fromMin >= toMin) {
            throw new BadRequestException(`Время начала должно быть меньше времени окончания в интервале ${it.from}-${it.to}`);
          }
          parsed.push({ from: fromMin, to: toMin });
        }
        parsed.sort((a, b) => a.from - b.from);
        for (let i = 1; i < parsed.length; i++) {
          if (parsed[i - 1].to > parsed[i].from) {
            throw new BadRequestException(`Интервалы для дня ${day} не должны пересекаться`);
          }
        }
      }
    }
  }
}

export function validateFollowUpConfig(config: any) {
  if (!config) return;
  if (config.enabled) {
    if (!Array.isArray(config.steps) || config.steps.length === 0 || config.steps.length > 3) {
      throw new BadRequestException('Дожимы должны содержать от 1 до 3 шагов');
    }
    for (let i = 0; i < config.steps.length; i++) {
      const step = config.steps[i];
      if (!step || typeof step !== 'object') {
        throw new BadRequestException(`Шаг ${i + 1} некорректен`);
      }
      if (typeof step.delayMinutes !== 'number' || step.delayMinutes < 1 || step.delayMinutes > 10080) {
        throw new BadRequestException(`Задержка шага ${i + 1} должна быть от 1 до 10080 минут`);
      }
      if (!['ai', 'template'].includes(step.mode)) {
        throw new BadRequestException(`Режим шага ${i + 1} должен быть ai или template`);
      }
      if (!step.text || typeof step.text !== 'string' || step.text.trim().length === 0 || step.text.length > 1000) {
        throw new BadRequestException(`Текст шага ${i + 1} должен быть от 1 до 1000 символов`);
      }
    }
  }
}

export class CreateAgentDto {
  @IsNotEmpty()
  @IsString()
  name: string;

  @IsNotEmpty()
  @IsString()
  systemPrompt: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  model?: string = 'openai/gpt-4o-mini';

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  temperature?: number = 0.5;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(60)
  bufferSeconds?: number = 0;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;

  @IsOptional()
  @ValidateNested()
  @Type(() => ContextConfigDto)
  contextConfig?: ContextConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => SplittingConfigDto)
  splittingConfig?: SplittingConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => PauseConfigDto)
  pauseConfig?: PauseConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => KeywordConfigDto)
  keywordConfig?: KeywordConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => LimitsConfigDto)
  limitsConfig?: LimitsConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReplyFilterDto)
  replyFilter?: ReplyFilterDto;

  @IsOptional()
  @IsString()
  timezone?: string = 'Asia/Almaty';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  toolCallsLimit?: number = 10;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AgentPromptDto)
  prompts?: AgentPromptDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeConfigDto)
  knowledgeConfig?: KnowledgeConfigDto;

  @IsOptional()
  @IsIn(['auto', 'copilot'])
  replyMode?: 'auto' | 'copilot' = 'auto';

  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleConfigDto)
  scheduleConfig?: ScheduleConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => FollowUpConfigDto)
  followUpConfig?: FollowUpConfigDto;

  @IsOptional()
  @IsUUID()
  llmCredentialId?: string | null;
}

export class UpdateAgentDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  systemPrompt?: string;

  @IsOptional()
  @IsString()
  model?: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(1)
  temperature?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(60)
  bufferSeconds?: number;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => ContextConfigDto)
  contextConfig?: ContextConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => SplittingConfigDto)
  splittingConfig?: SplittingConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => PauseConfigDto)
  pauseConfig?: PauseConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => KeywordConfigDto)
  keywordConfig?: KeywordConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => LimitsConfigDto)
  limitsConfig?: LimitsConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => ReplyFilterDto)
  replyFilter?: ReplyFilterDto;

  @IsOptional()
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  toolCallsLimit?: number;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => AgentPromptDto)
  prompts?: AgentPromptDto[];

  @IsOptional()
  @ValidateNested()
  @Type(() => KnowledgeConfigDto)
  knowledgeConfig?: KnowledgeConfigDto;

  @IsOptional()
  @IsIn(['auto', 'copilot'])
  replyMode?: 'auto' | 'copilot';

  @IsOptional()
  @ValidateNested()
  @Type(() => ScheduleConfigDto)
  scheduleConfig?: ScheduleConfigDto;

  @IsOptional()
  @ValidateNested()
  @Type(() => FollowUpConfigDto)
  followUpConfig?: FollowUpConfigDto;

  @IsOptional()
  @IsUUID()
  llmCredentialId?: string | null;
}
