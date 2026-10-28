import { Injectable } from '@nestjs/common';

export interface SplitMessagePart {
  partIndex: number;
  totalParts: number;
  content: string;
  delayMs: number;
}

export interface SplittingOptions {
  enabled: boolean;
  delimiter?: 'paragraph' | 'double_newline' | 'line' | 'newline' | 'sentence' | 'custom' | string;
  customDelimiter?: string;
  fixedDelaySeconds?: number;
  minDelayMs?: number;
  maxDelayMs?: number;
}

@Injectable()
export class SplittingService {
  /**
   * Split reply into smaller fragments according to delimiter and typing delays
   */
  splitResponse(
    text: string,
    options: SplittingOptions = { enabled: false },
  ): SplitMessagePart[] {
    if (!options?.enabled || !text) {
      return [{ partIndex: 0, totalParts: 1, content: text ? text.trim() : '', delayMs: 0 }];
    }

    let splitter: RegExp | string = /\n\s*\n/;
    const delimType = options.delimiter || 'double_newline';

    switch (delimType) {
      case 'paragraph':
      case 'double_newline':
        splitter = /\n\s*\n/;
        break;
      case 'line':
      case 'newline':
        splitter = /\n+/;
        break;
      case 'sentence':
        splitter = /(?<=[.!?…])\s+/;
        break;
      case 'custom':
        splitter = options.customDelimiter || /\n\s*\n/;
        break;
      default:
        splitter = /\n\s*\n/;
    }

    const rawParts = text
      .split(splitter)
      .map((p) => p.trim())
      .filter((p) => p.length > 0);

    if (rawParts.length <= 1) {
      return [{ partIndex: 0, totalParts: 1, content: text.trim(), delayMs: 0 }];
    }

    const fixedDelay = options.fixedDelaySeconds;
    const minDelay = options.minDelayMs ?? 1000;
    const maxDelay = options.maxDelayMs ?? 3000;

    let cumulativeDelay = 0;

    return rawParts.map((content, index) => {
      let delayMs = 0;
      if (index > 0) {
        if (fixedDelay !== undefined && fixedDelay !== null && fixedDelay > 0) {
          cumulativeDelay += fixedDelay * 1000;
        } else {
          const charBased = Math.min(content.length * 30, maxDelay);
          cumulativeDelay += Math.max(minDelay, charBased);
        }
        delayMs = cumulativeDelay;
      }

      return {
        partIndex: index,
        totalParts: rawParts.length,
        content,
        delayMs,
      };
    });
  }
}
