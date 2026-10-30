import { CanActivate, ExecutionContext, HttpException, HttpStatus, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { AuthRateLimitRoute, AuthRateLimitService } from './auth-rate-limit.service';

export const AUTH_RATE_LIMIT_ROUTE = 'auth-rate-limit-route';
export const AuthRateLimit = (route: AuthRateLimitRoute) => SetMetadata(AUTH_RATE_LIMIT_ROUTE, route);

export const AUTH_TOO_MANY_MESSAGE = 'Слишком много попыток. Попробуйте позже.';

@Injectable()
export class AuthRateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: AuthRateLimitService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const route = this.reflector.get<AuthRateLimitRoute | undefined>(AUTH_RATE_LIMIT_ROUTE, context.getHandler());
    if (!route) return true;

    const http = context.switchToHttp();
    const req = http.getRequest<Request>();
    const res = http.getResponse<Response>();

    const result = await this.limiter.consume(route, req.ip);
    if (result.allowed) return true;

    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    throw new HttpException(
      {
        statusCode: HttpStatus.TOO_MANY_REQUESTS,
        message: AUTH_TOO_MANY_MESSAGE,
        retryAfterSeconds: result.retryAfterSeconds,
      },
      HttpStatus.TOO_MANY_REQUESTS,
    );
  }
}
