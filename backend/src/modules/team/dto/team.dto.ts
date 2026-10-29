import { IsEmail, IsIn, IsString, MinLength } from 'class-validator';

export class UpdateMemberRoleDto {
  @IsIn(['ADMIN', 'OPERATOR'], { message: 'Роль должна быть ADMIN или OPERATOR' })
  role: 'ADMIN' | 'OPERATOR';
}

export class CreateInvitationDto {
  @IsEmail({}, { message: 'Некорректный email' })
  email: string;

  @IsIn(['ADMIN', 'OPERATOR'], { message: 'Роль должна быть ADMIN или OPERATOR' })
  role: 'ADMIN' | 'OPERATOR';
}

export class AcceptInvitationDto {
  @IsString()
  @MinLength(1, { message: 'Пароль обязателен' })
  password: string;
}
