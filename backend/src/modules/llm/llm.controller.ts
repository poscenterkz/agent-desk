import { Controller, Get, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { LlmService } from './llm.service';

@Controller('api/llm')
@UseGuards(JwtAuthGuard, TenancyGuard)
export class LlmController {
  constructor(private readonly llmService: LlmService) {}

  @Get('models')
  getModels() {
    return this.llmService.getModelsCatalog();
  }
}
