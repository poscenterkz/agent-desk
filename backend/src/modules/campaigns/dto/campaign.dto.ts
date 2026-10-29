import {
  IsString,
  IsNotEmpty,
  IsOptional,
  IsInt,
  Min,
  Max,
  MaxLength,
  IsISO8601,
  IsIn,
} from 'class-validator';
import { Type } from 'class-transformer';

export class CreateCampaignDto {
  @IsString()
  @IsNotEmpty({ message: 'Название рассылки обязательно' })
  @MaxLength(120, { message: 'Название рассылки не должно превышать 120 символов' })
  name: string;

  @IsString()
  @IsNotEmpty({ message: 'agentId обязателен' })
  agentId: string;

  @IsString()
  @IsNotEmpty({ message: 'Шаблон рассылки обязателен' })
  @MaxLength(2000, { message: 'Шаблон рассылки не должен превышать 2000 символов' })
  template: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  ratePerMinute?: number = 20;
}

export class UpdateCampaignDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  agentId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  template?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  ratePerMinute?: number;
}

export class AddRecipientsDto {
  @IsString()
  @IsNotEmpty({ message: 'CSV данные обязательны' })
  csv: string;
}

export class StartCampaignDto {
  @IsOptional()
  @IsISO8601({}, { message: 'scheduledAt должен быть датой в формате ISO' })
  scheduledAt?: string;
}

export class ListRecipientsQueryDto {
  @IsOptional()
  @IsIn(['PENDING', 'SENT', 'FAILED', 'SKIPPED', 'REPLIED'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 50;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number = 0;
}
