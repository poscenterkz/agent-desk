import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './analytics.service';
import { AnalyticsSummaryQueryDto } from './dto/analytics-summary.dto';
import { JwtAuthGuard } from '../../common/guards/jwt-auth.guard';
import { TenancyGuard } from '../../common/guards/tenancy.guard';
import { CurrentOrgId } from '../../common/decorators/current-user.decorator';

@UseGuards(JwtAuthGuard, TenancyGuard)
@Controller('api/analytics')
export class AnalyticsController {
  constructor(private readonly analyticsService: AnalyticsService) {}

  @Get('summary')
  async getSummary(
    @CurrentOrgId() organizationId: string,
    @Query() query: AnalyticsSummaryQueryDto,
  ) {
    return this.analyticsService.getSummary(organizationId, query);
  }
}
