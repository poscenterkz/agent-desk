import {
  Injectable,
  NotFoundException,
  ConflictException,
  BadRequestException,
  Logger,
  OnModuleInit,
  OnModuleDestroy,
  Inject,
  forwardRef,
  Optional,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, Job } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { OrchestratorService } from '../orchestrator/orchestrator.service';
import { getRedisConnectionOptions } from '../redis/redis-connection.util';
import {
  parseRecipientsCsv,
  renderCampaignTemplate,
} from '../../common/utils/csv-parser';
import {
  CreateCampaignDto,
  UpdateCampaignDto,
  AddRecipientsDto,
  StartCampaignDto,
  ListRecipientsQueryDto,
} from './dto/campaign.dto';

const DEFAULT_CLEANUP_OPTIONS = {
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
};

@Injectable()
export class CampaignsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(CampaignsService.name);
  private queue?: Queue;
  private worker?: Worker;

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly whatsappService: WhatsAppService,
    @Optional()
    @Inject(forwardRef(() => OrchestratorService))
    private readonly orchestratorService?: OrchestratorService,
  ) {}

  async onModuleInit() {
    try {
      const connection = getRedisConnectionOptions(this.config);
      this.queue = new Queue('campaign-queue', { connection });

      this.worker = new Worker(
        'campaign-queue',
        async (job: Job) => {
          if (job.name === 'campaign-tick') {
            await this.processCampaignTick(job.data.campaignId);
          } else if (job.name === 'campaign-start') {
            await this.processCampaignStart(job.data.campaignId);
          }
        },
        { connection, concurrency: 3 },
      );

      // On startup: resume any RUNNING campaigns
      const runningCampaigns = await this.prisma.campaign.findMany({
        where: { status: 'RUNNING' },
        select: { id: true },
      });
      for (const rc of runningCampaigns) {
        await this.scheduleCampaignTick(rc.id, 0);
      }

      // Check SCHEDULED campaigns whose start time has arrived
      const scheduledCampaigns = await this.prisma.campaign.findMany({
        where: { status: 'SCHEDULED' },
      });
      for (const sc of scheduledCampaigns) {
        if (sc.scheduledAt && sc.scheduledAt <= new Date()) {
          await this.prisma.campaign.update({
            where: { id: sc.id },
            data: { status: 'RUNNING', startedAt: new Date() },
          });
          await this.scheduleCampaignTick(sc.id, 0);
        } else if (sc.scheduledAt) {
          const delay = Math.max(0, sc.scheduledAt.getTime() - Date.now());
          await this.queue.add(
            'campaign-start',
            { campaignId: sc.id },
            { delay, jobId: `campaign-start__${sc.id}`, ...DEFAULT_CLEANUP_OPTIONS },
          );
        }
      }
    } catch (err) {
      this.logger.error('Failed to initialize campaign queue or worker:', err);
    }
  }

  async onModuleDestroy() {
    try {
      await this.worker?.close();
      await this.queue?.close();
    } catch (err) {
      this.logger.error('Error shutting down campaign queue/worker:', err);
    }
  }

  async scheduleCampaignTick(campaignId: string, delayMs: number = 0) {
    if (!this.queue) return;
    try {
      await this.queue.add(
        'campaign-tick',
        { campaignId },
        {
          jobId: `campaign-tick__${campaignId}__${Date.now()}`,
          delay: delayMs,
          ...DEFAULT_CLEANUP_OPTIONS,
        },
      );
    } catch (err) {
      this.logger.error(`Failed to schedule campaign tick for ${campaignId}:`, err);
    }
  }

  async processCampaignStart(campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign || campaign.status !== 'SCHEDULED') {
      return;
    }
    await this.prisma.campaign.update({
      where: { id: campaignId },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
      },
    });
    await this.scheduleCampaignTick(campaignId, 0);
  }

  async processCampaignTick(campaignId: string) {
    const campaign = await this.prisma.campaign.findUnique({
      where: { id: campaignId },
    });
    if (!campaign || campaign.status !== 'RUNNING') {
      return;
    }

    const recipients = await this.prisma.campaignRecipient.findMany({
      where: { campaignId, status: 'PENDING' },
      take: campaign.ratePerMinute,
      orderBy: { createdAt: 'asc' },
    });

    if (recipients.length === 0) {
      const remainingPending = await this.prisma.campaignRecipient.count({
        where: { campaignId, status: 'PENDING' },
      });
      if (remainingPending === 0) {
        await this.prisma.campaign.update({
          where: { id: campaignId },
          data: { status: 'COMPLETED', completedAt: new Date() },
        });
      }
      return;
    }

    const intervalMs = Math.floor(60000 / campaign.ratePerMinute);
    const sleepMs = process.env.NODE_ENV === 'test' ? 0 : intervalMs;

    for (let i = 0; i < recipients.length; i++) {
      const current = await this.prisma.campaign.findUnique({
        where: { id: campaignId },
        select: { status: true },
      });
      if (current?.status !== 'RUNNING') {
        return;
      }

      const recipient = recipients[i];
      await this.sendToRecipient(campaign, recipient);

      if (i < recipients.length - 1 && sleepMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, sleepMs));
      }
    }

    // After batch, check if more pending remain
    const stillPending = await this.prisma.campaignRecipient.count({
      where: { campaignId, status: 'PENDING' },
    });
    if (stillPending === 0) {
      await this.prisma.campaign.update({
        where: { id: campaignId },
        data: { status: 'COMPLETED', completedAt: new Date() },
      });
    } else {
      const nextTickDelay = process.env.NODE_ENV === 'test' ? 0 : 60000;
      await this.scheduleCampaignTick(campaignId, nextTickDelay);
    }
  }

  async sendToRecipient(campaign: any, recipient: any) {
    const rendered = renderCampaignTemplate(campaign.template, recipient);
    if ('error' in rendered) {
      await this.prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: 'SKIPPED',
          error: rendered.error,
        },
      });
      return;
    }

    // Find or create dialog. Inbound messages key dialogs by "+<digits>", recipients store bare digits,
    // so look up both forms and create with the "+" form to avoid a second dialog when the client replies.
    const chatPhone = `+${recipient.phone}`;
    const findByPhone = (clientPhone: string) =>
      this.prisma.dialog.findUnique({
        where: { agentId_clientPhone: { agentId: campaign.agentId, clientPhone } },
      });
    let dialog = (await findByPhone(chatPhone)) ?? (await findByPhone(recipient.phone));

    if (!dialog) {
      dialog = await this.prisma.dialog.create({
        data: {
          organizationId: campaign.organizationId,
          agentId: campaign.agentId,
          clientPhone: chatPhone,
          clientName: recipient.name || null,
          channel: 'WHATSAPP',
          externalChatId: chatPhone,
          isPaused: false,
          isBanned: false,
          lastMessageAt: new Date(),
        },
      });
    } else if (recipient.name && !dialog.clientName) {
      await this.prisma.dialog.update({
        where: { id: dialog.id },
        data: { clientName: recipient.name },
      });
    }

    // If dialog is banned -> SKIPPED
    if (dialog.isBanned) {
      await this.prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: 'SKIPPED',
          error: 'Клиент заблокирован',
          dialogId: dialog.id,
        },
      });
      return;
    }

    try {
      await this.whatsappService.sendMessage(campaign.agentId, recipient.phone, rendered.text);

      const sentAt = new Date();
      await this.prisma.message.create({
        data: {
          dialogId: dialog.id,
          direction: 'OUTBOUND',
          senderType: 'AGENT',
          content: rendered.text,
          tokensUsed: 0,
          kind: 'campaign',
          createdAt: sentAt,
        },
      });

      await this.prisma.dialog.update({
        where: { id: dialog.id },
        data: { lastMessageAt: sentAt },
      });

      await this.prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: 'SENT',
          sentAt,
          dialogId: dialog.id,
          error: null,
        },
      });

      // Schedule follow-ups after campaign message just like after AI reply
      if (this.orchestratorService) {
        await this.orchestratorService.scheduleNextFollowUp(dialog.id, 0);
      }
    } catch (sendErr: any) {
      const errMsg = sendErr?.message || 'Ошибка отправки WhatsApp';
      await this.prisma.campaignRecipient.update({
        where: { id: recipient.id },
        data: {
          status: 'FAILED',
          error: errMsg,
          dialogId: dialog.id,
        },
      });
    }
  }

  async listCampaigns(organizationId: string) {
    const campaigns = await this.prisma.campaign.findMany({
      where: { organizationId },
      include: {
        agent: {
          select: { id: true, name: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const statsGroup = await this.prisma.campaignRecipient.groupBy({
      by: ['campaignId', 'status'],
      where: {
        campaign: { organizationId },
      },
      _count: true,
    });

    const statsMap = new Map<
      string,
      { total: number; pending: number; sent: number; failed: number; skipped: number; replied: number }
    >();

    for (const row of statsGroup) {
      let s = statsMap.get(row.campaignId);
      if (!s) {
        s = { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, replied: 0 };
        statsMap.set(row.campaignId, s);
      }
      const count = row._count;
      s.total += count;
      const st = row.status.toLowerCase();
      if (st in s) {
        (s as any)[st] += count;
      }
    }

    return campaigns.map((c) => ({
      ...c,
      stats: statsMap.get(c.id) || {
        total: 0,
        pending: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        replied: 0,
      },
    }));
  }

  async createCampaign(organizationId: string, dto: CreateCampaignDto) {
    const agent = await this.prisma.agent.findFirst({
      where: { id: dto.agentId, organizationId },
    });
    if (!agent) {
      throw new NotFoundException('Агент не найден в вашей организации');
    }

    const campaign = await this.prisma.campaign.create({
      data: {
        organizationId,
        agentId: dto.agentId,
        name: dto.name,
        template: dto.template,
        ratePerMinute: dto.ratePerMinute ?? 20,
        status: 'DRAFT',
      },
      include: {
        agent: { select: { id: true, name: true } },
      },
    });

    return {
      ...campaign,
      stats: { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, replied: 0 },
    };
  }

  async getCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
      include: {
        agent: { select: { id: true, name: true } },
      },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }

    const statsGroup = await this.prisma.campaignRecipient.groupBy({
      by: ['status'],
      where: { campaignId: id },
      _count: true,
    });

    const stats = { total: 0, pending: 0, sent: 0, failed: 0, skipped: 0, replied: 0 };
    for (const row of statsGroup) {
      const count = row._count;
      stats.total += count;
      const st = row.status.toLowerCase();
      if (st in stats) {
        (stats as any)[st] += count;
      }
    }

    return {
      ...campaign,
      stats,
    };
  }

  async updateCampaign(organizationId: string, id: string, dto: UpdateCampaignDto) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'DRAFT') {
      throw new ConflictException('Рассылку уже нельзя изменить');
    }

    if (dto.agentId) {
      const agent = await this.prisma.agent.findFirst({
        where: { id: dto.agentId, organizationId },
      });
      if (!agent) {
        throw new NotFoundException('Агент не найден в вашей организации');
      }
    }

    await this.prisma.campaign.update({
      where: { id },
      data: {
        name: dto.name,
        agentId: dto.agentId,
        template: dto.template,
        ratePerMinute: dto.ratePerMinute,
      },
    });

    return this.getCampaign(organizationId, id);
  }

  async deleteCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status === 'RUNNING') {
      throw new ConflictException('Нельзя удалить запущенную рассылку');
    }

    if (this.queue) {
      const startJob = await this.queue.getJob(`campaign-start__${id}`);
      if (startJob) await startJob.remove().catch(() => {});
    }

    await this.prisma.campaign.delete({
      where: { id },
    });
  }

  async addRecipients(organizationId: string, id: string, dto: AddRecipientsDto) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'DRAFT') {
      throw new ConflictException('Получателей можно добавлять только в черновик рассылки');
    }

    if (Buffer.byteLength(dto.csv, 'utf8') > 1024 * 1024) {
      throw new BadRequestException('Размер CSV не должен превышать 1 МБ');
    }

    const parsed = parseRecipientsCsv(dto.csv);

    const existingRecipients = await this.prisma.campaignRecipient.findMany({
      where: { campaignId: id },
      select: { phone: true },
    });
    const existingSet = new Set(existingRecipients.map((r) => r.phone));

    const toInsert: { campaignId: string; phone: string; name?: string; variables: any }[] = [];
    let duplicates = parsed.duplicates;

    for (const r of parsed.recipients) {
      if (existingSet.has(r.phone)) {
        duplicates++;
      } else {
        existingSet.add(r.phone);
        toInsert.push({
          campaignId: id,
          phone: r.phone,
          name: r.name,
          variables: r.variables,
        });
      }
    }

    if (toInsert.length > 0) {
      await this.prisma.campaignRecipient.createMany({
        data: toInsert,
      });
    }

    return {
      added: toInsert.length,
      duplicates,
      invalid: parsed.invalid,
    };
  }

  async deleteRecipients(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'DRAFT') {
      throw new ConflictException('Удалять получателей можно только в черновике рассылки');
    }

    const deleted = await this.prisma.campaignRecipient.deleteMany({
      where: { campaignId: id },
    });

    return { ok: true, deleted: deleted.count };
  }

  async listRecipients(organizationId: string, id: string, query: ListRecipientsQueryDto) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
      select: { id: true },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }

    const where: any = { campaignId: id };
    if (query.status) {
      where.status = query.status;
    }

    const [items, total] = await Promise.all([
      this.prisma.campaignRecipient.findMany({
        where,
        take: query.limit ?? 50,
        skip: query.offset ?? 0,
        orderBy: { createdAt: 'asc' },
        select: {
          id: true,
          phone: true,
          name: true,
          status: true,
          error: true,
          sentAt: true,
          repliedAt: true,
          dialogId: true,
        },
      }),
      this.prisma.campaignRecipient.count({ where }),
    ]);

    return { items, total };
  }

  async previewCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }

    const recipients = await this.prisma.campaignRecipient.findMany({
      where: { campaignId: id },
      take: 3,
      orderBy: { createdAt: 'asc' },
    });

    return recipients.map((r) => {
      const rendered = renderCampaignTemplate(campaign.template, r);
      if ('error' in rendered) {
        return {
          phone: r.phone,
          name: r.name,
          text: null,
          error: rendered.error,
        };
      }
      return {
        phone: r.phone,
        name: r.name,
        text: rendered.text,
      };
    });
  }

  async startCampaign(organizationId: string, id: string, dto: StartCampaignDto) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'DRAFT' && campaign.status !== 'SCHEDULED') {
      throw new ConflictException(`Нельзя запустить рассылку в статусе ${campaign.status}`);
    }

    const totalRecipients = await this.prisma.campaignRecipient.count({
      where: { campaignId: id },
    });
    if (totalRecipients === 0) {
      throw new BadRequestException('Добавьте получателей');
    }

    if (dto.scheduledAt) {
      const sched = new Date(dto.scheduledAt);
      if (isNaN(sched.getTime())) {
        throw new BadRequestException('Неверный формат даты');
      }
      if (sched.getTime() > Date.now()) {
        const delay = sched.getTime() - Date.now();
        await this.prisma.campaign.update({
          where: { id },
          data: {
            status: 'SCHEDULED',
            scheduledAt: sched,
          },
        });
        if (this.queue) {
          await this.queue.add(
            'campaign-start',
            { campaignId: id },
            { delay, jobId: `campaign-start__${id}`, ...DEFAULT_CLEANUP_OPTIONS },
          );
        }
        return this.getCampaign(organizationId, id);
      }
    }

    await this.prisma.campaign.update({
      where: { id },
      data: {
        status: 'RUNNING',
        startedAt: new Date(),
        scheduledAt: dto.scheduledAt ? new Date(dto.scheduledAt) : null,
      },
    });

    await this.scheduleCampaignTick(id, 0);
    return this.getCampaign(organizationId, id);
  }

  async pauseCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'RUNNING' && campaign.status !== 'SCHEDULED') {
      throw new ConflictException(`Нельзя приостановить рассылку в статусе ${campaign.status}`);
    }

    if (this.queue) {
      const startJob = await this.queue.getJob(`campaign-start__${id}`);
      if (startJob) await startJob.remove().catch(() => {});
    }

    await this.prisma.campaign.update({
      where: { id },
      data: { status: 'PAUSED' },
    });

    return this.getCampaign(organizationId, id);
  }

  async resumeCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status !== 'PAUSED') {
      throw new ConflictException(`Нельзя возобновить рассылку в статусе ${campaign.status}`);
    }

    await this.prisma.campaign.update({
      where: { id },
      data: { status: 'RUNNING' },
    });

    await this.scheduleCampaignTick(id, 0);
    return this.getCampaign(organizationId, id);
  }

  async cancelCampaign(organizationId: string, id: string) {
    const campaign = await this.prisma.campaign.findFirst({
      where: { id, organizationId },
    });
    if (!campaign) {
      throw new NotFoundException('Рассылка не найдена');
    }
    if (campaign.status === 'COMPLETED' || campaign.status === 'CANCELLED') {
      throw new ConflictException('Рассылка уже завершена или отменена');
    }

    if (this.queue) {
      const startJob = await this.queue.getJob(`campaign-start__${id}`);
      if (startJob) await startJob.remove().catch(() => {});
    }

    await this.prisma.campaign.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });

    await this.prisma.campaignRecipient.updateMany({
      where: { campaignId: id, status: 'PENDING' },
      data: { status: 'SKIPPED', error: 'Рассылка отменена' },
    });

    return this.getCampaign(organizationId, id);
  }
}
