import {
  IsOptional,
  IsString,
  IsUUID,
  IsIn,
  Length,
  IsInt,
  Min,
  Max,
  IsISO8601,
  IsArray,
  ArrayMinSize,
  ArrayMaxSize,
} from 'class-validator';
import { Type } from 'class-transformer';

export class ListDialogsQueryDto {
  @IsOptional()
  @IsUUID('4')
  agentId?: string;

  @IsOptional()
  @IsIn(['all', 'active', 'paused', 'banned', 'error', 'draft'])
  status?: 'all' | 'active' | 'paused' | 'banned' | 'error' | 'draft' = 'all';

  @IsOptional()
  @IsString()
  assignee?: string;

  @IsOptional()
  @IsString()
  @Length(2, 100, { message: 'Поисковый запрос "q" должен быть от 2 до 100 символов' })
  q?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(200)
  limit?: number = 100;

  @IsOptional()
  @IsISO8601({}, { message: 'Параметр "before" должен быть валидной ISO датой' })
  before?: string;
}

export class DialogCountsQueryDto {
  @IsOptional()
  @IsUUID('4')
  agentId?: string;
}

export class BulkActionDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @IsUUID('all', { each: true })
  ids: string[];

  @IsIn(['pause', 'resume', 'ban', 'unban', 'clear_error', 'assign'])
  action: 'pause' | 'resume' | 'ban' | 'unban' | 'clear_error' | 'assign';

  @IsOptional()
  @IsUUID('all')
  assigneeId?: string | null;
}

export class AssignDialogDto {
  @IsOptional()
  @IsUUID('all')
  userId: string | null;
}
