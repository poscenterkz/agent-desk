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
  delayMode?: 'fixed' | 'random' | 'typing';
  fixedDelaySeconds?: number;
  randomMinSeconds?: number;
  randomMaxSeconds?: number;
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
        // Split on . ! ? … followed by whitespace and an uppercase Cyrillic/Latin letter
        // Preserving punctuation with the preceding sentence
        splitter = /(?<=[.!?…])\s+(?=[A-ZА-ЯЁ])/u;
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

    const delayMode = options.delayMode || 'fixed';
    const fixedDelay = options.fixedDelaySeconds ?? 2;
    const randomMin = options.randomMinSeconds ?? 2;
    const randomMax = options.randomMaxSeconds ?? 5;
    const minDelay = options.minDelayMs ?? 1000;
    const maxDelay = options.maxDelayMs ?? 3000;

    let cumulativeDelay = 0;

    return rawParts.map((content, index) => {
      let delayMs = 0;
      if (index > 0) {
        let stepDelayMs = 0;
        if (delayMode === 'random') {
          const minSec = Math.min(randomMin, randomMax);
          const maxSec = Math.max(randomMin, randomMax);
          const delaySec = minSec + Math.random() * (maxSec - minSec);
          stepDelayMs = Math.round(delaySec * 1000);
        } else if (delayMode === 'typing') {
          const charBased = Math.min(content.length * 30, maxDelay);
          stepDelayMs = Math.max(minDelay, charBased);
        } else {
          // fixed
          stepDelayMs = Math.max(0, fixedDelay) * 1000;
        }

        cumulativeDelay += stepDelayMs;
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
