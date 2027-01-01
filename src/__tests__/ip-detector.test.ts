import dns from 'node:dns/promises';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { isPublicIp } from '../lib/ip-ranges';
import {
  isValidIPv4,
  isValidIPv6,
  detectPublicIPv4,
  detectPublicIPv6,
} from '../lib/ip-detector';

describe('IP Detector & Validator', () => {
  describe('isValidIPv4', () => {
    it('should validate valid IPv4 addresses', () => {
      expect(isValidIPv4('192.168.1.1')).toBe(true);
      expect(isValidIPv4('8.8.8.8')).toBe(true);
      expect(isValidIPv4('104.21.45.12')).toBe(true);
      expect(isValidIPv4('255.255.255.255')).toBe(true);
      expect(isValidIPv4('0.0.0.0')).toBe(true);
    });

    it('should reject invalid IPv4 addresses', () => {
      expect(isValidIPv4('256.1.1.1')).toBe(false);
      expect(isValidIPv4('192.168.1')).toBe(false);
      expect(isValidIPv4('192.168.1.1.1')).toBe(false);
      expect(isValidIPv4('abc.def.ghi.jkl')).toBe(false);
      expect(isValidIPv4('')).toBe(false);
      expect(isValidIPv4('2001:db8::1')).toBe(false); // IPv6 in IPv4 validator
    });
  });

  describe('isValidIPv6', () => {
    it('should validate valid IPv6 addresses', () => {
      expect(isValidIPv6('2001:0db8:85a3:0000:0000:8a2e:0370:7334')).toBe(true);
      expect(isValidIPv6('2001:db8:85a3::8a2e:370:7334')).toBe(true);
      expect(isValidIPv6('::1')).toBe(true);
      expect(isValidIPv6('2606:4700:4700::1111')).toBe(true);
    });

    it('should reject invalid IPv6 addresses', () => {
      expect(isValidIPv6('192.168.1.1')).toBe(false);
      expect(isValidIPv6('2001:xyz::1')).toBe(false);
      expect(isValidIPv6('')).toBe(false);
      expect(isValidIPv6('2001:db8:::1')).toBe(false);
    });
  });

  describe('detectPublicIPv4 with fallback', () => {
    beforeEach(() => {
      vi.restoreAllMocks();
      // Names are resolved before they are fetched; tests must not ask a real DNS server
      vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '198.51.100.1', family: 4 }] as any);
    });

    it('should return detected IP from first responsive mirror', async () => {
      global.fetch = vi.fn().mockResolvedValueOnce({
        ok: true,
        text: async () => '203.0.113.195\n',
      } as any);

      const res = await detectPublicIPv4(['https://api.ipify.org']);
      expect(res.ip).toBe('203.0.113.195');
      expect(res.serviceUsed).toBe('https://api.ipify.org');
    });

    it('should fallback to second service if first service fails', async () => {
      global.fetch = vi
        .fn()
        .mockRejectedValueOnce(new Error('Network timeout'))
        .mockResolvedValueOnce({
          ok: true,
          text: async () => '198.51.100.42',
        } as any);

      const res = await detectPublicIPv4([
        'https://failing-service.com',
        'https://backup-service.com',
      ]);
      expect(res.ip).toBe('198.51.100.42');
      expect(res.serviceUsed).toBe('https://backup-service.com');
    });

    it('should handle complete failure of all mirrors gracefully', async () => {
      global.fetch = vi.fn().mockRejectedValue(new Error('All mirrors down'));

      const res = await detectPublicIPv4(['https://mirror1.com', 'https://mirror2.com']);
      expect(res.ip).toBeNull();
      expect(res.error).toBeDefined();
    });
  });

  describe('isPublicIp', () => {
    it.each(['8.8.8.8', '100.63.255.255', '100.128.0.1', '172.15.0.1', '172.32.0.1', '2606:4700::1111', '64:ff9b::808:808'])(
      '%s is public',
      (ip) => expect(isPublicIp(ip)).toBe(true)
    );
    it.each([
      '0.0.0.0', '10.0.0.1', '127.0.0.1', '100.64.0.1', '100.127.255.255', '169.254.169.254', '172.16.0.1', '172.31.255.255',
      '192.168.1.1', '224.0.0.1', '255.255.255.255', '::', '::1', 'fc00::1', 'fdff::1', 'fe80::1', 'febf::1', 'ff02::1',
      '::ffff:127.0.0.1', '::FFFF:192.168.1.1', '::ffff:7f00:1', '::127.0.0.1', '64:ff9b::7f00:1', '2002:c0a8:101::1',
      '', 'example.com', '1.2.3', '256.1.1.1',
    ])('"%s" is not', (ip) => expect(isPublicIp(ip)).toBe(false));
  });

  describe('mirrors cannot reach this network', () => {
    const answer = (status: number, body: string, headers = {}) => new Response(body, { status, headers });
    let lookup: ReturnType<typeof vi.spyOn>;
    beforeEach(() => {
      vi.restoreAllMocks();
      lookup = vi.spyOn(dns, 'lookup').mockResolvedValue([{ address: '198.51.100.1', family: 4 }] as any);
    });

    it.each(['http://127.0.0.1:8080/', 'http://2130706433/', 'http://[::1]/', 'http://[::ffff:10.0.0.1]/', 'http://169.254.169.254/latest', 'file:///etc/passwd'])(
      'does not request %s',
      async (url) => {
        const fetch = (global.fetch = vi.fn());
        expect((await detectPublicIPv4([url])).ip).toBeNull();
        expect(fetch).not.toHaveBeenCalled();
      }
    );

    it('does not request a name with any private address', async () => {
      const fetch = (global.fetch = vi.fn());
      lookup.mockResolvedValue([{ address: '198.51.100.1', family: 4 }, { address: '192.168.1.1', family: 4 }] as any);
      expect((await detectPublicIPv4(['http://rebind.example/'])).error).toContain('private network');
      expect(fetch).not.toHaveBeenCalled();
    });

    it('follows redirects to public addresses only', async () => {
      const fetch = (global.fetch = vi.fn().mockResolvedValueOnce(answer(302, '', { location: 'http://10.0.0.1/admin' })));
      expect((await detectPublicIPv4(['https://a.example/'])).ip).toBeNull();
      expect(fetch).toHaveBeenCalledTimes(1);

      fetch.mockResolvedValueOnce(answer(301, '', { location: '/ip' })).mockResolvedValueOnce(answer(200, '203.0.113.5'));
      expect((await detectPublicIPv4(['https://a.example/'])).ip).toBe('203.0.113.5');
    });

    it('stops after a few redirects and when the lookup hangs', async () => {
      global.fetch = vi.fn().mockImplementation(async () => answer(302, '', { location: '/again' }));
      expect((await detectPublicIPv4(['https://a.example/'])).error).toContain('too many redirects');
      lookup.mockReturnValue(new Promise(() => {}) as any);
      expect((await detectPublicIPv4(['https://a.example/'], 50)).error).toContain('timed out');
    });

    it('never repeats what the other side answered', async () => {
      for (const reply of [answer(200, 'root:x:0:0'), new Response('root:x:0:0', { status: 500, statusText: 'root:x:0:0' })]) {
        global.fetch = vi.fn().mockResolvedValue(reply);
        expect((await detectPublicIPv4(['https://a.example/'])).error).not.toContain('root');
      }
    });

    it('does not accept a private address from a mirror', async () => {
      global.fetch = vi.fn().mockImplementation(async () => answer(200, '192.168.1.20'));
      expect((await detectPublicIPv4(['https://a.example/'])).ip).toBeNull();
      global.fetch = vi.fn().mockImplementation(async () => answer(200, 'fd00::1'));
      expect((await detectPublicIPv6(['https://a.example/'])).ip).toBeNull();
    });
  });
});
