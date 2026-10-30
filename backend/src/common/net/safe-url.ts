import { BadRequestException } from '@nestjs/common';
import * as dns from 'node:dns/promises';
import * as net from 'node:net';

export const SAFE_URL_ERROR_MESSAGE = 'Адрес недоступен: используйте публичный HTTPS-адрес API';

export interface BlockedCidrV4 {
  range: number;
  mask: number;
}

export interface BlockedCidrV6 {
  range: bigint;
  mask: bigint;
}

/**
 * Parses an IPv4 string into a 32-bit unsigned number.
 */
export function parseIpv4(ip: string): number | null {
  if (!net.isIPv4(ip)) return null;
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((p) => isNaN(p) || p < 0 || p > 255)) return null;
  return ((parts[0] << 24) | (parts[1] << 16) | (parts[2] << 8) | parts[3]) >>> 0;
}

/**
 * Parses an IPv6 string into a 128-bit unsigned BigInt.
 */
export function parseIpv6(ip: string): bigint | null {
  let clean = ip.trim().toLowerCase();
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  const zoneIndex = clean.indexOf('%');
  if (zoneIndex !== -1) {
    clean = clean.slice(0, zoneIndex);
  }

  // Handle embedded IPv4 at the end (e.g. ::ffff:192.168.1.1, 64:ff9b::192.0.2.1)
  const lastColon = clean.lastIndexOf(':');
  if (lastColon !== -1) {
    const afterLastColon = clean.slice(lastColon + 1);
    if (afterLastColon.includes('.')) {
      if (!net.isIPv4(afterLastColon)) return null;
      const parts = afterLastColon.split('.').map(Number);
      const hi = ((parts[0] << 8) | parts[1]).toString(16);
      const lo = ((parts[2] << 8) | parts[3]).toString(16);
      clean = clean.slice(0, lastColon + 1) + hi + ':' + lo;
    }
  }

  const doubleColonCount = clean.split('::').length - 1;
  if (doubleColonCount > 1) return null;

  let groups: string[];
  if (doubleColonCount === 1) {
    const [left, right] = clean.split('::');
    const leftGroups = left ? left.split(':') : [];
    const rightGroups = right ? right.split(':') : [];
    const missing = 8 - (leftGroups.length + rightGroups.length);
    if (missing < 1) return null;
    const zeros = new Array(missing).fill('0');
    groups = [...leftGroups, ...zeros, ...rightGroups];
  } else {
    groups = clean.split(':');
  }

  if (groups.length !== 8) return null;

  let result = 0n;
  for (const group of groups) {
    if (group.length === 0 || group.length > 4) return null;
    const val = parseInt(group, 16);
    if (isNaN(val) || val < 0 || val > 0xffff) return null;
    result = (result << 16n) | BigInt(val);
  }

  return result;
}

/**
 * Checks whether an IPv4 32-bit unsigned number falls into private, loopback,
 * multicast, link-local, carrier-grade NAT, or reserved ranges.
 */
export function isBlockedIpv4(ipNum: number): boolean {
  const a = (ipNum >>> 24) & 0xff;
  const b = (ipNum >>> 16) & 0xff;
  const c = (ipNum >>> 8) & 0xff;

  if (a === 0) return true; // 0.0.0.0/8 (unspecified)
  if (a === 10) return true; // 10.0.0.0/8 (private)
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 (private)
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24 (IETF protocol assignments)
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24 (TEST-NET-1)
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 (private)
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15 (benchmarking)
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24 (TEST-NET-2)
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24 (TEST-NET-3)
  if (a >= 224 && a <= 239) return true; // 224.0.0.0/4 (multicast)
  if (a >= 240) return true; // 240.0.0.0/4 (reserved) and 255.255.255.255 (broadcast)

  return false;
}

/**
 * Parses SSRF_BLOCKED_IPS environment variable (comma-separated IPs and CIDRs).
 */
export function parseSsrfBlockedIps(envVal?: string): { v4: BlockedCidrV4[]; v6: BlockedCidrV6[] } {
  const val = envVal !== undefined ? envVal : (process.env.SSRF_BLOCKED_IPS || '');
  if (!val.trim()) return { v4: [], v6: [] };

  const entries = val.split(',').map((s) => s.trim()).filter(Boolean);
  const v4: BlockedCidrV4[] = [];
  const v6: BlockedCidrV6[] = [];

  for (const entry of entries) {
    const [ipPart, cidrPart] = entry.split('/');
    const cleanIp = ipPart.trim().replace(/^\[|\]$/g, '');
    if (net.isIPv4(cleanIp)) {
      const parsed = parseIpv4(cleanIp);
      if (parsed === null) continue;
      let bits = 32;
      if (cidrPart !== undefined) {
        const b = parseInt(cidrPart.trim(), 10);
        if (!isNaN(b) && b >= 0 && b <= 32) bits = b;
      }
      const mask = bits === 0 ? 0 : ((~0 << (32 - bits)) >>> 0);
      v4.push({ range: (parsed & mask) >>> 0, mask });
    } else if (net.isIPv6(cleanIp) || cleanIp.includes(':')) {
      const parsed = parseIpv6(cleanIp);
      if (parsed === null) continue;
      let bits = 128;
      if (cidrPart !== undefined) {
        const b = parseInt(cidrPart.trim(), 10);
        if (!isNaN(b) && b >= 0 && b <= 128) bits = b;
      }
      const mask = bits === 0 ? 0n : (((1n << BigInt(bits)) - 1n) << BigInt(128 - bits));
      v6.push({ range: parsed & mask, mask });
    }
  }

  return { v4, v6 };
}

/**
 * Checks whether an IPv6 128-bit unsigned BigInt falls into private, loopback,
 * multicast, link-local, unique-local, or embedded private IPv4 ranges.
 */
export function isBlockedIpv6(ipBigInt: bigint, ssrfBlockedV4: BlockedCidrV4[]): boolean {
  if (ipBigInt === 1n) return true; // ::1 (loopback)
  if (ipBigInt === 0n) return true; // :: (unspecified)

  const top16 = Number(ipBigInt >> 112n) & 0xffff;
  if ((top16 & 0xffc0) === 0xfe80) return true; // fe80::/10 (link-local)
  if ((top16 & 0xfe00) === 0xfc00) return true; // fc00::/7 (unique-local)
  if ((top16 & 0xff00) === 0xff00) return true; // ff00::/8 (multicast)

  // 2002::/16 (6to4 — check embedded IPv4 in bits 16..47)
  if (top16 === 0x2002) {
    const embeddedIpv4 = Number((ipBigInt >> 80n) & 0xffffffffn);
    if (isBlockedIpv4(embeddedIpv4)) return true;
    for (const b of ssrfBlockedV4) {
      if (((embeddedIpv4 & b.mask) >>> 0) === b.range) return true;
    }
  }

  const top96 = ipBigInt >> 32n;

  // 64:ff9b::/96 (NAT64 — check embedded IPv4 in bits 96..127)
  if (top96 === ((0x0064n << 80n) | (0xff9bn << 64n))) {
    const embeddedIpv4 = Number(ipBigInt & 0xffffffffn);
    if (isBlockedIpv4(embeddedIpv4)) return true;
    for (const b of ssrfBlockedV4) {
      if (((embeddedIpv4 & b.mask) >>> 0) === b.range) return true;
    }
  }

  // ::ffff:0:0/96 (IPv4-mapped — check embedded IPv4 in bits 96..127)
  if (top96 === 0xffffn) {
    const embeddedIpv4 = Number(ipBigInt & 0xffffffffn);
    if (isBlockedIpv4(embeddedIpv4)) return true;
    for (const b of ssrfBlockedV4) {
      if (((embeddedIpv4 & b.mask) >>> 0) === b.range) return true;
    }
  }

  // ::/96 (IPv4-compatible deprecated form)
  if (top96 === 0n) return true;

  return false;
}

/**
 * Checks whether an IP (v4 or v6) is private, loopback, link-local, carrier-grade NAT,
 * multicast, reserved, or blocked by SSRF_BLOCKED_IPS.
 */
export function isPrivateOrLoopbackIp(ip: string, customSsrfEnv?: string): boolean {
  const clean = ip.trim().replace(/^\[|\]$/g, '');
  const ssrfBlocked = parseSsrfBlockedIps(customSsrfEnv);

  const v4 = parseIpv4(clean);
  if (v4 !== null) {
    if (isBlockedIpv4(v4)) return true;
    for (const b of ssrfBlocked.v4) {
      if (((v4 & b.mask) >>> 0) === b.range) return true;
    }
    return false;
  }

  const v6 = parseIpv6(clean);
  if (v6 !== null) {
    if (isBlockedIpv6(v6, ssrfBlocked.v4)) return true;
    for (const b of ssrfBlocked.v6) {
      if ((v6 & b.mask) === b.range) return true;
    }
    return false;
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
  const cleanHost = hostname.replace(/^\[|\]$/g, '');

  // Reject empty host, localhost, unspecified
  if (!cleanHost || cleanHost === 'localhost' || cleanHost === '0.0.0.0' || cleanHost === '::' || cleanHost === '::1') {
    throw new BadRequestException(errorMsg);
  }

  // Reject single-label hosts without a dot unless it's a raw IPv6
  if (!cleanHost.includes('.') && !cleanHost.includes(':')) {
    throw new BadRequestException(errorMsg);
  }

  // If hostname is directly an IP address
  if (net.isIP(cleanHost)) {
    if (isPrivateOrLoopbackIp(cleanHost)) {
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
