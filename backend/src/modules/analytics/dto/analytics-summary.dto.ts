import { IsNotEmpty, IsOptional, IsString, IsUUID, Matches } from 'class-validator';

export class AnalyticsSummaryQueryDto {
  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Параметр "from" должен быть в формате YYYY-MM-DD' })
  from: string;

  @IsString()
  @IsNotEmpty()
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'Параметр "to" должен быть в формате YYYY-MM-DD' })
  to: string;

  @IsOptional()
  @IsUUID('4', { message: 'Параметр "agentId" должен быть валидным UUID' })
  agentId?: string;

  @IsOptional()
  @IsString()
  tz?: string = 'Europe/Moscow';
}
