import {
  IsString,
  IsBoolean,
  IsOptional,
  IsIn,
  Matches,
  Length,
  MaxLength,
  ArrayMaxSize,
  ValidateNested,
  IsArray,
  IsObject,
} from 'class-validator';
import { Type } from 'class-transformer';

export class FunctionParameterDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{0,63}$/, {
    message: 'Parameter name must match ^[a-z][a-z0-9_]{0,63}$',
  })
  name: string;

  @IsIn(['string', 'number', 'boolean'])
  type: 'string' | 'number' | 'boolean';

  @IsString()
  @MaxLength(500)
  description: string;

  @IsBoolean()
  required: boolean;
}

export class FunctionWebhookDto {
  @IsString()
  url: string;

  @IsOptional()
  @IsObject()
  headers?: Record<string, string>;
}

export class CreateFunctionDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, {
    message: 'Function name must match ^[a-z][a-z0-9_]{1,63}$',
  })
  name: string;

  @IsString()
  @Length(1, 1000)
  description: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean = true;

  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => FunctionParameterDto)
  parameters: FunctionParameterDto[];

  @IsOptional()
  @IsIn(['ai', 'template', 'silent'])
  responseMode?: 'ai' | 'template' | 'silent' = 'ai';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  templateText?: string | null;

  @IsOptional()
  @IsIn(['continue', 'pause', 'switch_prompt'])
  afterAction?: 'continue' | 'pause' | 'switch_prompt' = 'continue';

  @IsOptional()
  @IsString()
  targetPromptId?: string | null;

  @IsOptional()
  @IsBoolean()
  saveToVariables?: boolean = true;

  @IsOptional()
  @ValidateNested()
  @Type(() => FunctionWebhookDto)
  webhook?: FunctionWebhookDto | null;
}

export class UpdateFunctionDto {
  @IsOptional()
  @IsString()
  @Matches(/^[a-z][a-z0-9_]{1,63}$/, {
    message: 'Function name must match ^[a-z][a-z0-9_]{1,63}$',
  })
  name?: string;

  @IsOptional()
  @IsString()
  @Length(1, 1000)
  description?: string;

  @IsOptional()
  @IsBoolean()
  isActive?: boolean;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => FunctionParameterDto)
  parameters?: FunctionParameterDto[];

  @IsOptional()
  @IsIn(['ai', 'template', 'silent'])
  responseMode?: 'ai' | 'template' | 'silent';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  templateText?: string | null;

  @IsOptional()
  @IsIn(['continue', 'pause', 'switch_prompt'])
  afterAction?: 'continue' | 'pause' | 'switch_prompt';

  @IsOptional()
  @IsString()
  targetPromptId?: string | null;

  @IsOptional()
  @IsBoolean()
  saveToVariables?: boolean;

  @IsOptional()
  @ValidateNested()
  @Type(() => FunctionWebhookDto)
  webhook?: FunctionWebhookDto | null;
}
