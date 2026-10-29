import { Injectable, Logger, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker, Job } from 'bullmq';
import { getRedisConnectionOptions } from '../redis/redis-connection.util';

export interface BufferJobPayload {
  dialogId: string;
  agentId: string;
  bufferSeconds: number;
}

export interface OutboundJobPayload {
  outboundJobId: string;
  dialogId: string;
  agentId: string;
  clientPhone: string;
  content: string;
  jobCreatedAt: string;
}

export interface ResumeJobPayload {
  dialogId: string;
  pausedAt: string;
}

export interface FollowUpJobPayload {
  dialogId: string;
  stepIndex: number;
}

const DEFAULT_CLEANUP_OPTIONS = {
  removeOnComplete: { age: 7 * 24 * 3600, count: 1000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 1000 },
};

@Injectable()
export class OrchestratorQueueService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(OrchestratorQueueService.name);

  private bufferQueue: Queue<BufferJobPayload>;
  private outboundQueue: Queue<OutboundJobPayload>;
  private resumeQueue: Queue<ResumeJobPayload>;
  private followUpQueue: Queue<FollowUpJobPayload>;

  private bufferWorker?: Worker<BufferJobPayload>;
  private outboundWorker?: Worker<OutboundJobPayload>;
  private resumeWorker?: Worker<ResumeJobPayload>;
  private followUpWorker?: Worker<FollowUpJobPayload>;

  private bufferHandler?: (data: BufferJobPayload, job?: Job<BufferJobPayload>) => Promise<void>;
  private outboundHandler?: (data: OutboundJobPayload, job?: Job<OutboundJobPayload>) => Promise<void>;
  private resumeHandler?: (data: ResumeJobPayload, job?: Job<ResumeJobPayload>) => Promise<void>;
  private followUpHandler?: (data: FollowUpJobPayload, job?: Job<FollowUpJobPayload>) => Promise<void>;

  constructor(private readonly config: ConfigService) {
    const connection = getRedisConnectionOptions(this.config);
    this.bufferQueue = new Queue<BufferJobPayload>('dialog-buffer-queue', { connection });
    this.outboundQueue = new Queue<OutboundJobPayload>('dialog-outbound-queue', { connection });
    this.resumeQueue = new Queue<ResumeJobPayload>('dialog-resume-queue', { connection });
    this.followUpQueue = new Queue<FollowUpJobPayload>('dialog-followup-queue', { connection });
  }

  registerBufferHandler(handler: (data: BufferJobPayload, job?: Job<BufferJobPayload>) => Promise<void>) {
    this.bufferHandler = handler;
  }

  registerOutboundHandler(handler: (data: OutboundJobPayload, job?: Job<OutboundJobPayload>) => Promise<void>) {
    this.outboundHandler = handler;
  }

  registerResumeHandler(handler: (data: ResumeJobPayload, job?: Job<ResumeJobPayload>) => Promise<void>) {
    this.resumeHandler = handler;
  }

  registerFollowUpHandler(handler: (data: FollowUpJobPayload, job?: Job<FollowUpJobPayload>) => Promise<void>) {
    this.followUpHandler = handler;
  }

  async onModuleInit() {
    const connection = getRedisConnectionOptions(this.config);

    this.bufferWorker = new Worker<BufferJobPayload>(
      'dialog-buffer-queue',
      async (job: Job<BufferJobPayload>) => {
        if (this.bufferHandler) {
          await this.bufferHandler(job.data, job);
        }
      },
      { connection, concurrency: 5 },
    );

    this.outboundWorker = new Worker<OutboundJobPayload>(
      'dialog-outbound-queue',
      async (job: Job<OutboundJobPayload>) => {
        if (this.outboundHandler) {
          await this.outboundHandler(job.data, job);
        }
      },
      { connection, concurrency: 5 },
    );

    this.resumeWorker = new Worker<ResumeJobPayload>(
      'dialog-resume-queue',
      async (job: Job<ResumeJobPayload>) => {
        if (this.resumeHandler) {
          await this.resumeHandler(job.data, job);
        }
      },
      { connection, concurrency: 5 },
    );

    this.followUpWorker = new Worker<FollowUpJobPayload>(
      'dialog-followup-queue',
      async (job: Job<FollowUpJobPayload>) => {
        if (this.followUpHandler) {
          await this.followUpHandler(job.data, job);
        }
      },
      { connection, concurrency: 5 },
    );

    this.bufferWorker.on('failed', (job, err) => {
      this.logger.error(`Buffer job ${job?.id} failed: ${err.message}`);
    });

    this.outboundWorker.on('failed', (job, err) => {
      this.logger.error(`Outbound job ${job?.id} failed: ${err.message}`);
    });

    this.resumeWorker.on('failed', (job, err) => {
      this.logger.error(`Resume job ${job?.id} failed: ${err.message}`);
    });

    this.followUpWorker.on('failed', (job, err) => {
      this.logger.error(`FollowUp job ${job?.id} failed: ${err.message}`);
    });
  }

  /**
   * Schedule or reschedule a sliding buffer job.
   * Cancels prior delayed job for this dialog so execution is shifted to now + bufferSeconds.
   */
  async scheduleBufferJob(dialogId: string, agentId: string, bufferSeconds: number): Promise<void> {
    const defaultJobId = `buffer__${dialogId}`;
    let targetJobId = defaultJobId;

    try {
      const existing = await this.bufferQueue.getJob(defaultJobId);
      if (existing) {
        await existing.remove();
        this.logger.debug(`Reset existing buffer job ${defaultJobId} to extend sliding window`);
      }
    } catch (err: any) {
      targetJobId = `buffer__${dialogId}__${Date.now()}__${Math.random().toString(36).substring(2, 7)}`;
      this.logger.debug(`Existing job could not be removed (${err.message}); scheduling with unique jobId ${targetJobId}`);
    }

    await this.bufferQueue.add(
      'process-buffer',
      { dialogId, agentId, bufferSeconds },
      {
        jobId: targetJobId,
        delay: bufferSeconds * 1000,
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        ...DEFAULT_CLEANUP_OPTIONS,
      },
    );
  }

  /**
   * Retry/reschedule buffer execution with custom delay (e.g. lock contention or window extension)
   */
  async rescheduleBufferJob(dialogId: string, agentId: string, bufferSeconds: number, delayMs: number): Promise<void> {
    await this.bufferQueue.add(
      'process-buffer',
      { dialogId, agentId, bufferSeconds },
      {
        delay: Math.max(delayMs, 500),
        attempts: 3,
        backoff: {
          type: 'exponential',
          delay: 2000,
        },
        ...DEFAULT_CLEANUP_OPTIONS,
      },
    );
  }

  /**
   * Schedule a delayed outbound message part with OutboundJob ID
   */
  async scheduleOutboundPartJob(payload: OutboundJobPayload, delayMs: number, jobId: string): Promise<void> {
    await this.outboundQueue.add('send-outbound-part', payload, {
      jobId,
      delay: delayMs,
      ...DEFAULT_CLEANUP_OPTIONS,
    });
  }

  /**
   * Schedule or reschedule an automatic unpause job.
   * Cancels prior resume job for this dialog so execution is shifted to pausedAt + delayMs.
   */
  async scheduleResumeJob(dialogId: string, pausedAt: Date, delayMs: number): Promise<void> {
    const jobId = `resume__${dialogId}`;
    try {
      const existing = await this.resumeQueue.getJob(jobId);
      if (existing) {
        await existing.remove();
        this.logger.debug(`Removed existing resume job ${jobId} to reschedule`);
      }
    } catch (err: any) {
      this.logger.debug(`Could not remove existing resume job ${jobId}: ${err.message}`);
    }

    await this.resumeQueue.add(
      'auto-resume',
      { dialogId, pausedAt: pausedAt.toISOString() },
      {
        jobId,
        delay: Math.max(delayMs, 0),
        ...DEFAULT_CLEANUP_OPTIONS,
      },
    );
    this.logger.log(`Scheduled auto-resume job ${jobId} in ${delayMs}ms for pausedAt ${pausedAt.toISOString()}`);
  }

  /**
   * Cancel an existing auto-resume job (e.g. upon manual unpause)
   */
  async cancelResumeJob(dialogId: string): Promise<void> {
    const jobId = `resume__${dialogId}`;
    try {
      const existing = await this.resumeQueue.getJob(jobId);
      if (existing) {
        await existing.remove();
        this.logger.debug(`Cancelled auto-resume job ${jobId}`);
      }
    } catch (err: any) {
      this.logger.debug(`Could not cancel resume job ${jobId}: ${err.message}`);
    }
  }

  /**
   * Schedule or reschedule a follow-up step job.
   * Job ID is strictly followup:<dialogId>. Existing job is removed first.
   */
  async scheduleFollowUpJob(dialogId: string, stepIndex: number, delayMs: number): Promise<void> {
    const jobId = `followup__${dialogId}`;
    try {
      const existing = await this.followUpQueue.getJob(jobId);
      if (existing) {
        await existing.remove();
        this.logger.debug(`Removed existing follow-up job ${jobId} to reschedule`);
      }
    } catch (err: any) {
      this.logger.debug(`Could not remove existing follow-up job ${jobId}: ${err.message}`);
    }

    await this.followUpQueue.add(
      'followup-step',
      { dialogId, stepIndex },
      {
        jobId,
        delay: Math.max(delayMs, 0),
        ...DEFAULT_CLEANUP_OPTIONS,
      },
    );
    this.logger.log(`Scheduled follow-up job ${jobId} (step ${stepIndex}) in ${delayMs}ms`);
  }

  /**
   * Cancel an existing follow-up job
   */
  async cancelFollowUpJob(dialogId: string): Promise<void> {
    const jobId = `followup__${dialogId}`;
    try {
      const existing = await this.followUpQueue.getJob(jobId);
      if (existing) {
        await existing.remove();
        this.logger.debug(`Cancelled follow-up job ${jobId}`);
      }
    } catch (err: any) {
      this.logger.debug(`Could not cancel follow-up job ${jobId}: ${err.message}`);
    }
  }

  async onModuleDestroy() {
    this.logger.log('Shutting down BullMQ workers and queues...');
    try {
      await this.bufferWorker?.close();
      await this.outboundWorker?.close();
      await this.resumeWorker?.close();
      await this.followUpWorker?.close();
      await this.bufferQueue?.close();
      await this.outboundQueue?.close();
      await this.resumeQueue?.close();
      await this.followUpQueue?.close();
    } catch (err: any) {
      this.logger.warn(`Error during BullMQ shutdown: ${err.message}`);
    }
  }
}
