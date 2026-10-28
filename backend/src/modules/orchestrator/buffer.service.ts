import { Injectable, Inject, Logger } from '@nestjs/common';
import Redis from 'ioredis';
import * as crypto from 'crypto';
import { REDIS_CLIENT } from '../redis/redis.module';

export interface BufferedFragment {
  messageId: string;
  senderPhone: string;
  senderName: string;
  text: string;
  timestamp: number;
}

@Injectable()
export class BufferService {
  private readonly logger = new Logger(BufferService.name);

  constructor(@Inject(REDIS_CLIENT) private readonly redis: Redis) {}

  /**
   * Push incoming fragment into sliding buffer.
   * Records fragment in list and updates last_at timestamp for debounce.
   */
  async appendFragment(
    dialogId: string,
    fragment: BufferedFragment,
    bufferTimeSeconds: number,
  ): Promise<{ fragments: BufferedFragment[]; isFirstFragment: boolean }> {
    const listKey = `buffer:${dialogId}:fragments`;
    const lastAtKey = `buffer:${dialogId}:last_at`;

    const existingTimestamp = await this.redis.get(lastAtKey);
    const isFirstFragment = !existingTimestamp;

    const serialized = JSON.stringify(fragment);
    await this.redis.rpush(listKey, serialized);

    const now = Date.now();
    await this.redis.set(lastAtKey, String(now));

    // TTL to prevent memory leaks across inactive dialogs
    const ttlSeconds = Math.max(bufferTimeSeconds * 10, 86400);
    await this.redis.expire(listKey, ttlSeconds);
    await this.redis.expire(lastAtKey, ttlSeconds);

    const rawList = await this.redis.lrange(listKey, 0, -1);
    const fragments: BufferedFragment[] = rawList.map((item) => JSON.parse(item));

    return { fragments, isFirstFragment };
  }

  /**
   * Atomically move fragments from buffer to processing key.
   * If failure occurs, items can be rolled back to buffer without loss.
   */
  async takeBufferForProcessing(dialogId: string): Promise<BufferedFragment[]> {
    const srcKey = `buffer:${dialogId}:fragments`;
    const procKey = `buffer:${dialogId}:processing`;

    const script = `
      local srcKey = KEYS[1]
      local procKey = KEYS[2]
      if redis.call("exists", srcKey) == 0 then
        if redis.call("exists", procKey) == 1 then
          return redis.call("lrange", procKey, 0, -1)
        end
        return {}
      end
      if redis.call("exists", procKey) == 0 then
        redis.call("rename", srcKey, procKey)
        return redis.call("lrange", procKey, 0, -1)
      else
        local items = redis.call("lrange", srcKey, 0, -1)
        for i = 1, #items do
          redis.call("rpush", procKey, items[i])
        end
        redis.call("del", srcKey)
        return redis.call("lrange", procKey, 0, -1)
      end
    `;

    try {
      const rawList = (await this.redis.eval(script, 2, srcKey, procKey)) as string[];
      if (!Array.isArray(rawList)) return [];
      return rawList.map((item) => JSON.parse(item));
    } catch (err: any) {
      this.logger.error(`Error taking buffer for processing: ${err.message}`);
      return [];
    }
  }

  /**
   * Commit processing buffer upon successful LLM generation & send
   */
  async commitProcessingBuffer(dialogId: string): Promise<void> {
    const procKey = `buffer:${dialogId}:processing`;
    const srcKey = `buffer:${dialogId}:fragments`;
    const lastAtKey = `buffer:${dialogId}:last_at`;

    const script = `
      redis.call("del", KEYS[1])
      if redis.call("exists", KEYS[2]) == 0 then
        redis.call("del", KEYS[3])
      end
      return 1
    `;

    try {
      await this.redis.eval(script, 3, procKey, srcKey, lastAtKey);
    } catch (err: any) {
      this.logger.error(`Error committing processing buffer: ${err.message}`);
    }
  }

  /**
   * Rollback processing buffer back to main buffer upon error
   * Puts processing items at the HEAD of fragments to preserve chronological ordering.
   */
  async rollbackProcessingBuffer(dialogId: string): Promise<number> {
    const procKey = `buffer:${dialogId}:processing`;
    const srcKey = `buffer:${dialogId}:fragments`;

    const script = `
      local procKey = KEYS[1]
      local srcKey = KEYS[2]
      local items = redis.call("lrange", procKey, 0, -1)
      if #items > 0 then
        for i = #items, 1, -1 do
          redis.call("lpush", srcKey, items[i])
        end
      end
      redis.call("del", procKey)
      return #items
    `;

    try {
      const count = (await this.redis.eval(script, 2, procKey, srcKey)) as number;
      this.logger.warn(`Rolled back ${count} fragments to buffer for dialog ${dialogId}`);
      return count;
    } catch (err: any) {
      this.logger.error(`Error rolling back processing buffer: ${err.message}`);
      return 0;
    }
  }

  /**
   * Discard processing buffer only (e.g. after exhausting all retries)
   * Preserves incoming fragments in main buffer that arrived during retry attempts
   */
  async discardProcessingBuffer(dialogId: string): Promise<void> {
    const procKey = `buffer:${dialogId}:processing`;
    await this.redis.del(procKey);
  }

  /**
   * Read and atomically clear buffered fragments for dialog
   */
  async getAndClearBuffer(dialogId: string): Promise<BufferedFragment[]> {
    const listKey = `buffer:${dialogId}:fragments`;
    const lastAtKey = `buffer:${dialogId}:last_at`;

    const rawList = await this.redis.lrange(listKey, 0, -1);
    await this.redis.del(listKey);
    await this.redis.del(lastAtKey);

    return rawList.map((item) => JSON.parse(item));
  }

  /**
   * Get count of pending fragments currently in buffer
   */
  async getBufferLength(dialogId: string): Promise<number> {
    const listKey = `buffer:${dialogId}:fragments`;
    return this.redis.llen(listKey);
  }

  /**
   * Get timestamp of most recent fragment pushed to buffer
   */
  async getLastFragmentTimestamp(dialogId: string): Promise<number | null> {
    const lastAtKey = `buffer:${dialogId}:last_at`;
    const val = await this.redis.get(lastAtKey);
    return val ? Number(val) : null;
  }

  /**
   * Distributed Lock: Acquire dialog lock with safe token (Item 3)
   * Default TTL is 90s (covers 60s LLM timeout + 30s safety margin).
   * SET lock:dialog:<dialogId> <token> NX PX <ttlMs>
   */
  async acquireDialogLock(dialogId: string, ttlMs: number = 90000): Promise<string | null> {
    const token = crypto.randomUUID();
    const key = `lock:dialog:${dialogId}`;
    const result = await this.redis.set(key, token, 'PX', ttlMs, 'NX');
    if (result === 'OK') {
      this.logger.debug(`Acquired lock for dialog ${dialogId} with token ${token}`);
      return token;
    }
    this.logger.debug(`Dialog ${dialogId} is locked by another task`);
    return null;
  }

  /**
   * Extend existing dialog lock using token check via Lua script
   */
  async extendDialogLock(dialogId: string, token: string, ttlMs: number = 90000): Promise<boolean> {
    const key = `lock:dialog:${dialogId}`;
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("pexpire", KEYS[1], ARGV[2])
      else
        return 0
      end
    `;
    try {
      const result = await this.redis.eval(script, 1, key, token, ttlMs);
      return result === 1;
    } catch (err: any) {
      this.logger.error(`Error extending lock for dialog ${dialogId}: ${err.message}`);
      return false;
    }
  }

  /**
   * Distributed Lock: Release lock using Lua script verifying token ownership
   */
  async releaseDialogLock(dialogId: string, token: string): Promise<boolean> {
    const key = `lock:dialog:${dialogId}`;
    const script = `
      if redis.call("get", KEYS[1]) == ARGV[1] then
        return redis.call("del", KEYS[1])
      else
        return 0
      end
    `;
    try {
      const result = await this.redis.eval(script, 1, key, token);
      const released = result === 1;
      if (released) {
        this.logger.debug(`Released lock for dialog ${dialogId}`);
      }
      return released;
    } catch (err: any) {
      this.logger.error(`Error releasing lock for dialog ${dialogId}: ${err.message}`);
      return false;
    }
  }

  /**
   * Check if dialog is currently locked
   */
  async isDialogLocked(dialogId: string): Promise<boolean> {
    const key = `lock:dialog:${dialogId}`;
    const val = await this.redis.get(key);
    return !!val;
  }
}
