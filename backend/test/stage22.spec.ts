import { BadRequestException } from '@nestjs/common';
import * as http from 'node:http';
import * as https from 'node:https';
import * as dns from 'node:dns';
import * as net from 'node:net';
import { EventEmitter } from 'node:events';
import {
  isPrivateOrLoopbackIp,
  assertSafeUrl,
  SAFE_URL_ERROR_MESSAGE,
} from '../src/common/net/safe-url';
import { safeFetch } from '../src/common/net/safe-fetch';

describe('Stage 22 - Safe Outbound Requests & DNS Rebinding Protection', () => {
  let localServer: http.Server;
  let localServerPort: number;
  const originalEnv = { ...process.env };

  beforeAll((done) => {
    localServer = http.createServer((req, res) => {
      if (req.url === '/redirect') {
        res.writeHead(302, {
          Location: 'https://attacker.com/evil',
          'Content-Type': 'text/plain',
        });
        res.end('Redirecting');
      } else if (req.url === '/large') {
        res.writeHead(200, { 'Content-Type': 'text/plain' });
        res.write('A'.repeat(50));
        res.write('B'.repeat(100));
        res.end();
      } else if (req.url === '/slow') {
        // Keep open to test timeout/abort
      } else if (req.url === '/echo') {
        let body = '';
        req.on('data', (c) => (body += c));
        req.on('end', () => {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ received: body, method: req.method }));
        });
      } else {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ status: 'ok' }));
      }
    });

    localServer.listen(0, '127.0.0.1', () => {
      const addr = localServer.address() as net.AddressInfo;
      localServerPort = addr.port;
      done();
    });
  });

  afterAll((done) => {
    localServer.close(done);
  });

  beforeEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  afterEach(() => {
    process.env = { ...originalEnv };
    jest.restoreAllMocks();
  });

  describe('22.1 DNS Rebinding Prevention', () => {
    it('should perform exactly one DNS lookup and pass verified IP to socket connection', async () => {
      let lookupCount = 0;
      jest.spyOn(dns, 'lookup').mockImplementation(((host: string, options: any, callback?: any) => {
        lookupCount++;
        const cb = typeof options === 'function' ? options : callback;
        // Rebinding attack simulation:
        // Call 1 returns public IP, Call 2 would return loopback
        const ip = lookupCount === 1 ? '93.184.216.34' : '127.0.0.1';
        cb(null, [{ address: ip, family: 4 }]);
      }) as any);

      let capturedOptions: any;
      let socketAddressPassed: string | undefined;

      jest.spyOn(https, 'request').mockImplementation((options: any, callback?: any) => {
        capturedOptions = options;
        const req = new EventEmitter() as any;
        req.write = jest.fn();
        req.destroy = jest.fn();
        req.end = jest.fn(() => {
          // Socket calls options.lookup
          if (options.lookup) {
            options.lookup(options.hostname, { all: true }, (err: any, addresses: any) => {
              if (!err && addresses && addresses[0]) {
                socketAddressPassed = addresses[0].address;
              }
            });
          }

          const res = new EventEmitter() as any;
          res.statusCode = 200;
          res.headers = { 'content-type': 'application/json' };
          if (callback) callback(res);
          process.nextTick(() => {
            res.emit('data', Buffer.from(JSON.stringify({ success: true })));
            res.emit('end');
          });
        });
        return req;
      });

      const res = await safeFetch('https://rebind.attacker.com/v1/test');
      expect(res.ok).toBe(true);

      // Verify that safeFetch only executed 1 DNS lookup
      expect(lookupCount).toBe(1);
      // Verify that socket received the verified public IP, not 127.0.0.1
      expect(socketAddressPassed).toBe('93.184.216.34');
      // Verify SNI and Host preserved original hostname
      expect(capturedOptions.hostname).toBe('rebind.attacker.com');
      expect(capturedOptions.servername).toBe('rebind.attacker.com');
    });

    it('should reject request when dns.lookup returns multiple IPs and any of them is private', async () => {
      jest.spyOn(dns, 'lookup').mockImplementation(((host: string, options: any, callback?: any) => {
        const cb = typeof options === 'function' ? options : callback;
        // Returns mixed: 1 public IP and 1 internal IP
        cb(null, [
          { address: '93.184.216.34', family: 4 },
          { address: '127.0.0.1', family: 4 },
        ]);
      }) as any);

      jest.spyOn(https, 'request').mockImplementation((options: any, callback?: any) => {
        const req = new EventEmitter() as any;
        req.write = jest.fn();
        req.destroy = jest.fn();
        req.end = jest.fn(() => {
          if (options.lookup) {
            options.lookup(options.hostname, { all: true }, (err: any) => {
              if (err) {
                req.emit('error', err);
              }
            });
          }
        });
        return req;
      });

      await expect(safeFetch('https://dual-homed.attacker.com/api')).rejects.toThrow(
        BadRequestException,
      );
      await expect(safeFetch('https://dual-homed.attacker.com/api')).rejects.toThrow(
        SAFE_URL_ERROR_MESSAGE,
      );
    });

    it('should accept request when dns.lookup returns multiple all-public IPs', async () => {
      jest.spyOn(dns, 'lookup').mockImplementation(((host: string, options: any, callback?: any) => {
        const cb = typeof options === 'function' ? options : callback;
        cb(null, [
          { address: '93.184.216.34', family: 4 },
          { address: '93.184.216.35', family: 4 },
        ]);
      }) as any);

      jest.spyOn(https, 'request').mockImplementation((options: any, callback?: any) => {
        const req = new EventEmitter() as any;
        req.write = jest.fn();
        req.destroy = jest.fn();
        req.end = jest.fn(() => {
          if (options.lookup) {
            options.lookup(options.hostname, { all: true }, (err: any, addresses: any) => {
              if (err) return req.emit('error', err);
              const res = new EventEmitter() as any;
              res.statusCode = 200;
              res.headers = {};
              if (callback) callback(res);
              process.nextTick(() => {
                res.emit('data', Buffer.from('ok'));
                res.emit('end');
              });
            });
          }
        });
        return req;
      });

      const res = await safeFetch('https://cdn.example.com/api');
      expect(res.ok).toBe(true);
      expect(await res.text()).toBe('ok');
    });

    it('should correctly provide single target address and family when socket lookup omits all: true', async () => {
      jest.spyOn(dns, 'lookup').mockImplementation(((host: string, options: any, callback?: any) => {
        const cb = typeof options === 'function' ? options : callback;
        cb(null, [
          { address: '93.184.216.34', family: 4 },
          { address: '2606:4700:4700::1111', family: 6 },
        ]);
      }) as any);

      let capturedAddress: string | undefined;
      let capturedFamily: number | undefined;

      jest.spyOn(https, 'request').mockImplementation((options: any, callback?: any) => {
        const req = new EventEmitter() as any;
        req.write = jest.fn();
        req.destroy = jest.fn();
        req.end = jest.fn(() => {
          if (options.lookup) {
            // Socket requests specifically family 4 without all: true
            options.lookup(options.hostname, { family: 4 }, (err: any, address: string, family: number) => {
              if (!err) {
                capturedAddress = address;
                capturedFamily = family;
              }
              const res = new EventEmitter() as any;
              res.statusCode = 200;
              res.headers = {};
              if (callback) callback(res);
              process.nextTick(() => {
                res.emit('data', Buffer.from('family-ok'));
                res.emit('end');
              });
            });
          }
        });
        return req;
      });

      const res = await safeFetch('https://family.example.com/api');
      expect(res.ok).toBe(true);
      expect(await res.text()).toBe('family-ok');
      expect(capturedAddress).toBe('93.184.216.34');
      expect(capturedFamily).toBe(4);
    });
  });

  describe('22.2 Banned IP Ranges and Mask Parsing', () => {
    it('blocks all new IPv4 ranges from 22.2', () => {
      expect(isPrivateOrLoopbackIp('192.0.0.1')).toBe(true); // 192.0.0.0/24
      expect(isPrivateOrLoopbackIp('192.0.2.1')).toBe(true); // 192.0.2.0/24
      expect(isPrivateOrLoopbackIp('198.18.0.1')).toBe(true); // 198.18.0.0/15
      expect(isPrivateOrLoopbackIp('198.19.255.254')).toBe(true); // 198.18.0.0/15 upper bound
      expect(isPrivateOrLoopbackIp('198.51.100.1')).toBe(true); // 198.51.100.0/24
      expect(isPrivateOrLoopbackIp('203.0.113.1')).toBe(true); // 203.0.113.0/24
      expect(isPrivateOrLoopbackIp('224.0.0.1')).toBe(true); // 224.0.0.0/4 multicast
      expect(isPrivateOrLoopbackIp('239.255.255.255')).toBe(true); // 224.0.0.0/4 multicast
      expect(isPrivateOrLoopbackIp('240.0.0.1')).toBe(true); // 240.0.0.0/4 reserved
      expect(isPrivateOrLoopbackIp('255.255.255.255')).toBe(true); // broadcast
    });

    it('blocks all new IPv6 ranges from 22.2', () => {
      // ::ffff:0:0/96 in all forms
      expect(isPrivateOrLoopbackIp('::ffff:7f00:1')).toBe(true); // hex 127.0.0.1
      expect(isPrivateOrLoopbackIp('::ffff:127.0.0.1')).toBe(true); // dotted 127.0.0.1
      expect(isPrivateOrLoopbackIp('::ffff:10.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::ffff:192.168.1.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::ffff:169.254.169.254')).toBe(true);

      // 64:ff9b::/96 (NAT64 with embedded IPv4)
      expect(isPrivateOrLoopbackIp('64:ff9b::127.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('64:ff9b::7f00:1')).toBe(true);
      expect(isPrivateOrLoopbackIp('64:ff9b::10.0.0.5')).toBe(true);
      expect(isPrivateOrLoopbackIp('64:ff9b::a00:5')).toBe(true);

      // 2002::/16 (6to4 with embedded IPv4)
      expect(isPrivateOrLoopbackIp('2002:7f00:1::')).toBe(true); // 127.0.0.1
      expect(isPrivateOrLoopbackIp('2002:0a00:0001::')).toBe(true); // 10.0.0.1
      expect(isPrivateOrLoopbackIp('2002:c0a8:0101::')).toBe(true); // 192.168.1.1

      // ff00::/8 (multicast)
      expect(isPrivateOrLoopbackIp('ff02::1')).toBe(true);
      expect(isPrivateOrLoopbackIp('ff01::1')).toBe(true);
      expect(isPrivateOrLoopbackIp('ff0e::1')).toBe(true);

      // ::/96 (IPv4-compatible deprecated IPv6)
      expect(isPrivateOrLoopbackIp('::127.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::7f00:1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::10.0.0.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('::93.184.216.34')).toBe(true);

      // IPv6 with zone index / scope ID
      expect(isPrivateOrLoopbackIp('fe80::1%eth0')).toBe(true);
      expect(isPrivateOrLoopbackIp('fe80::1%25eth0')).toBe(true);
    });

    it('allows valid public IPv4 and IPv6 addresses', () => {
      // Standard public IPs
      expect(isPrivateOrLoopbackIp('93.184.216.34')).toBe(false); // example.com
      expect(isPrivateOrLoopbackIp('1.1.1.1')).toBe(false);
      expect(isPrivateOrLoopbackIp('8.8.8.8')).toBe(false);
      expect(isPrivateOrLoopbackIp('2606:4700:4700::1111')).toBe(false); // Cloudflare IPv6
      expect(isPrivateOrLoopbackIp('2001:4860:4860::8888')).toBe(false); // Google IPv6

      // Public embedded in NAT64 / 6to4
      expect(isPrivateOrLoopbackIp('64:ff9b::5db8:d822')).toBe(false); // 93.184.216.34 in NAT64
      expect(isPrivateOrLoopbackIp('2002:5db8:d822::')).toBe(false); // 93.184.216.34 in 6to4
      expect(isPrivateOrLoopbackIp('::ffff:5db8:d822')).toBe(false); // Public IPv4-mapped
    });

    it('blocks custom IPs defined in SSRF_BLOCKED_IPS environment variable', () => {
      process.env.SSRF_BLOCKED_IPS =
        '203.0.113.7,198.51.100.0/24,198.51.200.1,198.51.201.0/24,2001:db8:beef::1';

      // Specified in prompt 22.2
      expect(isPrivateOrLoopbackIp('203.0.113.7')).toBe(true);
      expect(isPrivateOrLoopbackIp('198.51.100.42')).toBe(true);
      expect(isPrivateOrLoopbackIp('198.51.100.1')).toBe(true);

      // Genuine public IPs blocked solely by SSRF_BLOCKED_IPS
      expect(isPrivateOrLoopbackIp('198.51.200.1')).toBe(true);
      expect(isPrivateOrLoopbackIp('198.51.201.99')).toBe(true);
      expect(isPrivateOrLoopbackIp('2001:db8:beef::1')).toBe(true);

      // Unlisted public IP remains allowed
      expect(isPrivateOrLoopbackIp('93.184.216.34')).toBe(false);
    });

    it('assertSafeUrl rejects URLs targeting newly banned IPs and allows public IP literals', async () => {
      await expect(assertSafeUrl('https://192.0.2.1/v1')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://[::ffff:7f00:1]/v1')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://[2002:7f00:1::]/v1')).rejects.toThrow(BadRequestException);
      await expect(assertSafeUrl('https://[ff02::1]/v1')).rejects.toThrow(BadRequestException);

      // Public IP literals are accepted directly without DNS
      await expect(assertSafeUrl('https://93.184.216.34/v1')).resolves.not.toThrow();
      await expect(assertSafeUrl('https://[2606:4700:4700::1111]/v1')).resolves.not.toThrow();
    });

    it('safeFetch properly handles IP literals in URL directly without DNS', async () => {
      // Loopback IP literal rejected immediately
      await expect(safeFetch('https://127.0.0.1/v1')).rejects.toThrow(SAFE_URL_ERROR_MESSAGE);
      await expect(safeFetch('https://[::1]/v1')).rejects.toThrow(SAFE_URL_ERROR_MESSAGE);
      await expect(safeFetch('https://[::ffff:7f00:1]/v1')).rejects.toThrow(SAFE_URL_ERROR_MESSAGE);

      // Public IPv4/IPv6 literal passes initial check and proceeds to connection
      let requestedHostname = '';
      let requestedServername: any;
      jest.spyOn(https, 'request').mockImplementation((options: any, callback?: any) => {
        requestedHostname = options.hostname;
        requestedServername = options.servername;
        const req = new EventEmitter() as any;
        req.write = jest.fn();
        req.destroy = jest.fn();
        req.end = jest.fn(() => {
          const res = new EventEmitter() as any;
          res.statusCode = 200;
          res.headers = {};
          if (callback) callback(res);
          process.nextTick(() => {
            res.emit('data', Buffer.from('literal-ok'));
            res.emit('end');
          });
        });
        return req;
      });

      const res = await safeFetch('https://[2606:4700:4700::1111]/v1');
      expect(res.ok).toBe(true);
      expect(await res.text()).toBe('literal-ok');
      expect(requestedHostname).toBe('2606:4700:4700::1111');
      // For IP literals, servername (SNI) should not be set
      expect(requestedServername).toBeUndefined();
    });
  });

  describe('22.1 & 22.3 HTTP Client Behavior (Redirects, Streaming Limit, Signals)', () => {
    it('returns 3xx response as-is and does NOT follow redirect', async () => {
      const res = await safeFetch(
        `http://127.0.0.1:${localServerPort}/redirect`,
        {},
        { allowHttp: true, allowPrivate: true },
      );

      expect(res.status).toBe(302);
      expect(res.headers.get('location')).toBe('https://attacker.com/evil');
      const text = await res.text();
      expect(text).toBe('Redirecting');
    });

    it('aborts and rejects request when response body exceeds maxResponseBytes', async () => {
      await expect(
        safeFetch(
          `http://127.0.0.1:${localServerPort}/large`,
          { maxResponseBytes: 80 },
          { allowHttp: true, allowPrivate: true },
        ),
      ).rejects.toThrow('Превышен максимальный размер ответа (80 байт)');
    });

    it('successfully streams response when body is within maxResponseBytes', async () => {
      const res = await safeFetch(
        `http://127.0.0.1:${localServerPort}/large`,
        { maxResponseBytes: 200 },
        { allowHttp: true, allowPrivate: true },
      );

      expect(res.status).toBe(200);
      const text = await res.text();
      expect(text.length).toBe(150);
      expect(text.startsWith('AAAAA')).toBe(true);
    });

    it('aborts request when AbortSignal is triggered', async () => {
      const controller = new AbortController();

      const fetchPromise = safeFetch(
        `http://127.0.0.1:${localServerPort}/slow`,
        { signal: controller.signal },
        { allowHttp: true, allowPrivate: true },
      );

      setTimeout(() => {
        controller.abort();
      }, 50);

      await expect(fetchPromise).rejects.toThrow();
    });

    it('rejects immediately when AbortSignal is already aborted', async () => {
      const controller = new AbortController();
      controller.abort();

      await expect(
        safeFetch(
          `http://127.0.0.1:${localServerPort}/echo`,
          { signal: controller.signal },
          { allowHttp: true, allowPrivate: true },
        ),
      ).rejects.toThrow(/aborted/i);
    });

    it('aborts request when timeoutMs expires', async () => {
      await expect(
        safeFetch(
          `http://127.0.0.1:${localServerPort}/slow`,
          { timeoutMs: 50 },
          { allowHttp: true, allowPrivate: true },
        ),
      ).rejects.toThrow('Request timed out');
    });

    it('correctly passes headers, method, and request body', async () => {
      const payload = JSON.stringify({ hello: 'world' });
      const res = await safeFetch(
        `http://127.0.0.1:${localServerPort}/echo`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-custom-test': 'safe-fetch-test',
          },
          body: payload,
        },
        { allowHttp: true, allowPrivate: true },
      );

      expect(res.status).toBe(200);
      const data = await res.json();
      expect(data.received).toBe(payload);
      expect(data.method).toBe('POST');
    });
  });

  describe('22.1 & 22.3 Orchestrator Webhook Integration', () => {
    it('blocks internal webhook by default when ALLOW_PRIVATE_WEBHOOKS is false', async () => {
      process.env.ALLOW_PRIVATE_WEBHOOKS = 'false';

      await expect(
        safeFetch(
          'http://127.0.0.1:8080/webhook',
          { method: 'POST', body: '{}' },
          {
            allowHttp: true,
            allowPrivate: process.env.ALLOW_PRIVATE_WEBHOOKS === 'true',
          },
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('allows internal webhook when ALLOW_PRIVATE_WEBHOOKS=true', async () => {
      process.env.ALLOW_PRIVATE_WEBHOOKS = 'true';

      const res = await safeFetch(
        `http://127.0.0.1:${localServerPort}/echo`,
        { method: 'POST', body: '{"event":"lead"}' },
        {
          allowHttp: true,
          allowPrivate: process.env.ALLOW_PRIVATE_WEBHOOKS === 'true',
        },
      );

      expect(res.ok).toBe(true);
      const data = await res.json();
      expect(data.received).toBe('{"event":"lead"}');
    });
  });
});
