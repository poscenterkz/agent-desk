import { IsNotEmpty, IsOptional, IsString, IsObject, MaxLength } from 'class-validator';

export class CreateLlmCredentialDto {
  @IsNotEmpty({ message: 'Укажите провайдера' })
  @IsString()
  provider: string;

  @IsNotEmpty({ message: 'Укажите ключ' })
  @IsString()
  apiKey: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsObject()
  extra?: Record<string, any>;
}

export class UpdateLlmCredentialDto {
  @IsOptional()
  @IsString()
  apiKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(100)
  label?: string;

  @IsOptional()
  @IsString()
  baseUrl?: string;

  @IsOptional()
  @IsObject()
  extra?: Record<string, any>;
}
