import { afterEach, expect, it, vi } from 'vitest';
import { api } from '@/lib/queries';

afterEach(() => vi.unstubAllGlobals());

it('an answer that was cut off is an error, not empty data', async () => {
  vi.stubGlobal('fetch', async () => new Response('{"ipv4":"192.0', { status: 200 }));
  await expect(api('/api/ip/detect')).rejects.toThrow(/could not be read/);
});
