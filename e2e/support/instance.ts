import { APIRequestContext, expect } from '@playwright/test';

export const STUB = 'http://127.0.0.1:4010';

export async function call(
  api: APIRequestContext,
  method: 'get' | 'post' | 'patch' | 'delete',
  url: string,
  data?: unknown
) {
  const res = await api[method](url, { data });
  expect(res.ok(), `${method} ${url}: ${await res.text()}`).toBeTruthy();
  return res.json();
}

/** Return the shared app instance and the stub services to their initial, empty state. */
export async function resetInstance(api: APIRequestContext) {
  await api.post(`${STUB}/__state`, {
    data: {
      ipv4: '192.0.2.10',
      ipv6: '2001:db8::10',
      cloudflare: null,
      discord: null,
      requests: [],
      records: {
        'cf-a': { id: 'cf-a', zone_id: 'zone-1', name: 'home.example.com', type: 'A', content: '192.0.2.1', proxied: true, ttl: 1 },
        'cf-aaaa': { id: 'cf-aaaa', zone_id: 'zone-1', name: 'home6.example.com', type: 'AAAA', content: '2001:db8::1', proxied: false, ttl: 300 },
      },
    },
  });

  for (const { id } of (await call(api, 'get', '/api/providers')).connectedProviders) {
    await call(api, 'delete', `/api/providers/${id}`);
  }
  for (const { id } of (await call(api, 'get', '/api/agent/tokens')).agents) {
    await call(api, 'delete', `/api/agent/tokens?id=${id}`);
  }
  await call(api, 'patch', '/api/notifications/settings', {
    enabled: false,
    removeWebhook: true,
    periodicSummaryEnabled: false,
  });
  await call(api, 'delete', '/api/notifications/history');
}
