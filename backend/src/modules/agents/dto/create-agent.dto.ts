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
} from 'class-validator';
import { Type } from 'class-transformer';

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
  userIntervention?: boolean = false;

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

export class CreateAgentDto {
  @IsNotEmpty()
  @IsString()
  name: string;

  @IsNotEmpty()
  @IsString()
  systemPrompt: string;

  @IsOptional()
  @IsString()
  model?: string = 'gpt-4o-mini';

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
  @IsString()
  timezone?: string = 'Europe/Moscow';

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  toolCallsLimit?: number = 10;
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
  @IsString()
  timezone?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(30)
  toolCallsLimit?: number;
}
