import { BadRequestException } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import * as dns from 'node:dns';
import * as net from 'node:net';
import { isPrivateOrLoopbackIp, SAFE_URL_ERROR_MESSAGE } from './safe-url';

export interface SafeFetchInit {
  method?: string;
  headers?: Record<string, string> | Headers | [string, string][] | any;
  body?: string;
  signal?: AbortSignal;
  timeoutMs?: number;
  maxResponseBytes?: number;
  redirect?: string;
}

export interface SafeFetchOptions {
  allowHttp?: boolean;
  allowPrivate?: boolean;
}

/**
 * Performs an HTTP/HTTPS request with DNS rebinding and SSRF protection.
 * Performs a single DNS lookup with validation so the socket connects
 * strictly to the verified IP address while preserving SNI and Host headers.
 */
export async function safeFetch(
  url: string,
  init: SafeFetchInit = {},
  opts: SafeFetchOptions = {},
): Promise<Response> {
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(url);
  } catch {
    throw new BadRequestException(SAFE_URL_ERROR_MESSAGE);
  }

  const allowInsecure = process.env.ALLOW_INSECURE_LLM_URLS === 'true';
  const isHttps = parsedUrl.protocol === 'https:';
  const isHttp = parsedUrl.protocol === 'http:';

  if (!isHttps) {
    if (!((opts.allowHttp || allowInsecure) && isHttp)) {
      throw new BadRequestException(SAFE_URL_ERROR_MESSAGE);
    }
  }

  const rawHostname = parsedUrl.hostname.toLowerCase().trim();
  const cleanHost = rawHostname.replace(/^\[|\]$/g, '');

  if (!opts.allowPrivate) {
    if (!cleanHost || cleanHost === 'localhost' || cleanHost === '0.0.0.0' || cleanHost === '::' || cleanHost === '::1') {
      throw new BadRequestException(SAFE_URL_ERROR_MESSAGE);
    }

    if (!cleanHost.includes('.') && !cleanHost.includes(':')) {
      throw new BadRequestException(SAFE_URL_ERROR_MESSAGE);
    }
  }

  const ipType = net.isIP(cleanHost);
  if (ipType !== 0) {
    if (!opts.allowPrivate && isPrivateOrLoopbackIp(cleanHost)) {
      throw new BadRequestException(SAFE_URL_ERROR_MESSAGE);
    }
  }

  // Build headers
  const reqHeaders: Record<string, string> = {};
  if (init.headers) {
    if (init.headers instanceof Headers) {
      init.headers.forEach((v, k) => {
        reqHeaders[k] = v;
      });
    } else if (Array.isArray(init.headers)) {
      for (const [k, v] of init.headers) {
        reqHeaders[k] = String(v);
      }
    } else if (typeof init.headers === 'object') {
      for (const [k, v] of Object.entries(init.headers)) {
        if (v !== undefined && v !== null) {
          reqHeaders[k] = String(v);
        }
      }
    }
  }

  if (init.body !== undefined && init.body !== null) {
    const hasContentLength = Object.keys(reqHeaders).some(
      (k) => k.toLowerCase() === 'content-length',
    );
    if (!hasContentLength) {
      reqHeaders['content-length'] = String(Buffer.byteLength(init.body));
    }
  }

  // Custom lookup function verifying all resolved IPs and preventing DNS rebinding
  const customLookup = (
    hostname: string,
    options: any,
    callback: (err: any, address?: any, family?: any) => void,
  ) => {
    let cb = callback;
    let lookupOptions = options;
    if (typeof lookupOptions === 'function') {
      cb = lookupOptions;
      lookupOptions = {};
    }

    dns.lookup(hostname, { all: true }, (err, addresses) => {
      if (err) {
        return cb(new BadRequestException(SAFE_URL_ERROR_MESSAGE));
      }
      if (!addresses || addresses.length === 0) {
        return cb(new BadRequestException(SAFE_URL_ERROR_MESSAGE));
      }

      if (!opts.allowPrivate) {
        for (const entry of addresses) {
          if (isPrivateOrLoopbackIp(entry.address)) {
            return cb(new BadRequestException(SAFE_URL_ERROR_MESSAGE));
          }
        }
      }

      if (lookupOptions && lookupOptions.all) {
        return cb(null, addresses as any);
      }

      const target =
        (lookupOptions?.family && addresses.find((a) => a.family === lookupOptions.family)) ||
        addresses[0];
      return cb(null, target.address, target.family);
    });
  };

  const client = isHttps ? https : http;
  const maxBytes = init.maxResponseBytes !== undefined ? init.maxResponseBytes : 5 * 1024 * 1024;

  return new Promise<Response>((resolve, reject) => {
    let settled = false;
    let timer: NodeJS.Timeout | null = null;
    let req: http.ClientRequest | null = null;

    const cleanup = () => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (init.signal && onAbort) {
        init.signal.removeEventListener('abort', onAbort);
      }
    };

    const safeResolve = (val: Response) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(val);
    };

    const safeReject = (err: any) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    };

    const onAbort = () => {
      const abortErr = init.signal?.reason || new Error('The operation was aborted');
      if (req) {
        req.destroy(abortErr);
      }
      safeReject(abortErr);
    };

    if (init.signal) {
      if (init.signal.aborted) {
        return onAbort();
      }
      init.signal.addEventListener('abort', onAbort, { once: true });
    }

    const defaultPort = isHttps ? 443 : 80;
    const port = parsedUrl.port ? parseInt(parsedUrl.port, 10) : defaultPort;

    const requestOptions: https.RequestOptions = {
      protocol: parsedUrl.protocol,
      hostname: cleanHost,
      port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: init.method || 'GET',
      headers: reqHeaders,
      lookup: customLookup,
      servername: isHttps && ipType === 0 ? cleanHost : undefined,
    };

    if (parsedUrl.username || parsedUrl.password) {
      requestOptions.auth = `${parsedUrl.username}:${parsedUrl.password}`;
    }

    req = (client as typeof https).request(requestOptions, (res) => {
      const chunks: Buffer[] = [];
      let totalBytes = 0;

      res.on('data', (chunk: Buffer) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          res.destroy();
          if (req) {
            req.destroy();
          }
          safeReject(new BadRequestException(`Превышен максимальный размер ответа (${maxBytes} байт)`));
        } else {
          chunks.push(chunk);
        }
      });

      res.on('end', () => {
        const bodyBuffer = Buffer.concat(chunks);
        const headers = new Headers();
        for (const [k, v] of Object.entries(res.headers)) {
          if (Array.isArray(v)) {
            for (const item of v) headers.append(k, item);
          } else if (v !== undefined) {
            headers.set(k, v);
          }
        }

        const isNullBodyStatus =
          res.statusCode === 204 || res.statusCode === 205 || res.statusCode === 304;
        const responseBody = isNullBodyStatus ? null : bodyBuffer;

        const response = new Response(responseBody, {
          status: res.statusCode || 200,
          statusText: res.statusMessage || '',
          headers,
        });

        safeResolve(response);
      });

      res.on('error', (err) => {
        safeReject(err);
      });
    });

    if (init.timeoutMs && init.timeoutMs > 0) {
      timer = setTimeout(() => {
        const timeoutErr = new Error('Request timed out');
        timeoutErr.name = 'TimeoutError';
        if (req) {
          req.destroy(timeoutErr);
        }
        safeReject(timeoutErr);
      }, init.timeoutMs);
    }

    req.on('error', (err) => {
      safeReject(err);
    });

    if (init.body !== undefined && init.body !== null) {
      req.write(init.body);
    }
    req.end();
  });
}
