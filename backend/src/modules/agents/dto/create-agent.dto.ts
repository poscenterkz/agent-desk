import { IsNotEmpty, IsOptional, IsString, IsNumber, Min, Max, IsBoolean, IsObject } from 'class-validator';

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
  @IsObject()
  splittingConfig?: Record<string, any>;

  @IsOptional()
  @IsObject()
  pauseConfig?: Record<string, any>;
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
  @IsObject()
  splittingConfig?: Record<string, any>;

  @IsOptional()
  @IsObject()
  pauseConfig?: Record<string, any>;
}
