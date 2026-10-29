import { BadRequestException } from '@nestjs/common';
import * as dns from 'node:dns/promises';
import * as net from 'node:net';

export const SAFE_URL_ERROR_MESSAGE = 'Адрес недоступен: используйте публичный HTTPS-адрес API';

/**
 * Checks whether an IP (v4 or v6) is private, loopback, link-local, carrier-grade NAT, or unspecified.
 */
export function isPrivateOrLoopbackIp(ip: string): boolean {
  let normalized = ip.toLowerCase().trim();

  // Handle IPv4-mapped IPv6 normalization (::ffff:a.b.c.d or ::ffff:hex1:hex2)
  if (normalized.startsWith('::ffff:')) {
    const rest = normalized.slice(7);
    if (rest.includes('.')) {
      normalized = rest;
    } else {
      const hexParts = rest.split(':');
      if (hexParts.length === 2) {
        const g1 = parseInt(hexParts[0], 16);
        const g2 = parseInt(hexParts[1], 16);
        if (!isNaN(g1) && !isNaN(g2)) {
          normalized = [
            (g1 >> 8) & 0xff,
            g1 & 0xff,
            (g2 >> 8) & 0xff,
            g2 & 0xff,
          ].join('.');
        }
      }
    }
  }

  // IPv4 checks
  if (normalized.includes('.')) {
    const parts = normalized.split('.').map(Number);
    if (parts.length === 4 && parts.every((n) => !isNaN(n) && n >= 0 && n <= 255)) {
      const [a, b] = parts;
      if (a === 127) return true; // 127.0.0.0/8 (loopback)
      if (a === 10) return true; // 10.0.0.0/8 (private)
      if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (private)
      if (a === 192 && b === 168) return true; // 192.168.0.0/16 (private)
      if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local)
      if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
      if (a === 0) return true; // 0.0.0.0/8 (unspecified)
    }
  }

  // IPv6 checks
  if (normalized === '::1' || normalized === '::') return true;
  if (normalized.startsWith('fe80') || normalized.startsWith('fe9') || normalized.startsWith('fea') || normalized.startsWith('feb')) {
    return true; // fe80::/10 (link-local)
  }
  if (normalized.startsWith('fc') || normalized.startsWith('fd')) {
    return true; // fc00::/7 (unique-local)
  }

  return false;
}

/**
 * Validates that the given URL string is a safe, public HTTPS endpoint.
 * Throws BadRequestException(SAFE_URL_ERROR_MESSAGE) if validation fails.
 */
export async function assertSafeUrl(urlString: string, customError?: string): Promise<URL> {
  const errorMsg = customError || SAFE_URL_ERROR_MESSAGE;

  let parsed: URL;
  try {
    parsed = new URL(urlString);
  } catch {
    throw new BadRequestException(errorMsg);
  }

  const allowInsecure = process.env.ALLOW_INSECURE_LLM_URLS === 'true';

  if (parsed.protocol !== 'https:') {
    if (!(allowInsecure && parsed.protocol === 'http:')) {
      throw new BadRequestException(errorMsg);
    }
  }

  const hostname = parsed.hostname.toLowerCase().trim();

  // Reject empty host, localhost, unspecified
  if (!hostname || hostname === 'localhost' || hostname === '0.0.0.0' || hostname === '::' || hostname === '::1') {
    throw new BadRequestException(errorMsg);
  }

  // Reject single-label hosts without a dot (e.g. 'postgres', 'redis', 'backend') unless it's a raw IPv6
  if (!hostname.includes('.') && !hostname.includes(':')) {
    throw new BadRequestException(errorMsg);
  }

  // If hostname is directly an IP address
  if (net.isIP(hostname)) {
    if (isPrivateOrLoopbackIp(hostname)) {
      throw new BadRequestException(errorMsg);
    }
    return parsed;
  }

  // Resolve hostname via DNS
  try {
    const lookups = await dns.lookup(hostname, { all: true });
    if (!lookups || lookups.length === 0) {
      throw new BadRequestException(errorMsg);
    }
    for (const entry of lookups) {
      if (isPrivateOrLoopbackIp(entry.address)) {
        throw new BadRequestException(errorMsg);
      }
    }
  } catch (err) {
    if (err instanceof BadRequestException) {
      throw err;
    }
    throw new BadRequestException(errorMsg);
  }

  return parsed;
}
