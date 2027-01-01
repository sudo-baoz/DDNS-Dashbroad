import { APIRequestContext, expect, Page, test as base } from '@playwright/test';
import { signedIn } from '../../test-support/session';

export const STUB = `http://127.0.0.1:${4010 + Number(process.env.E2E_SLOT ?? 0)}`;

/** Changes need the dashboard's own origin, which a browser adds by itself. */
export const ORIGIN = { Origin: `http://localhost:${3100 + Number(process.env.E2E_SLOT ?? 0)}` };

export async function call(
  api: APIRequestContext,
  method: 'get' | 'post' | 'patch' | 'delete',
  url: string,
  data?: unknown
) {
  const res = await api[method](url, { data, headers: { 'Content-Type': 'application/json', ...ORIGIN } });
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
      failOnly: null,
      failId: null,
      delayMs: 0,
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
  await call(api, 'patch', '/api/settings', { dashboardName: 'PulseDNS', timezone: 'UTC', defaultInterval: 300 });
}

export const WEBHOOK =
  'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789-_ABCDEFGHIJKLMNOPQRST';

export type StubState = { records: Record<string, any>; requests: any[]; [key: string]: any };

/** What a test needs from the running instance, without going through the browser. */
export class App {
  constructor(readonly request: APIRequestContext) {}

  json = (method: 'get' | 'post' | 'patch' | 'delete', url: string, data?: unknown) => call(this.request, method, url, data);
  stub = async (): Promise<StubState> => (await this.request.get(`${STUB}/__state`)).json();
  setStub = (patch: Partial<StubState>) => this.request.post(`${STUB}/__state`, { data: patch });
  providerContent = async (id: string) => (await this.stub()).records[id]?.content;

  connect = () => this.json('post', '/api/providers/cloudflare/verify', { apiToken: 'cf-test-token', name: 'E2E' });

  async createJob({ type = 'A', ...overrides }: Record<string, unknown> = {}) {
    const { records } = await this.json('get', '/api/records');
    const record = records.find((r: any) => r.type === type);
    const { job } = await this.json('post', '/api/jobs', { name: 'Seeded job', recordId: record.id, enabled: false, ...overrides });
    return job;
  }

  createAgent = (name = 'e2e-agent') => this.json('post', '/api/agent/tokens', { name });
  report = (token: string, data: unknown) =>
    this.request.post('/api/agent/update', { headers: { Authorization: `Bearer ${token}` }, data });
}

/** Every test starts with an empty instance and must end without an uncaught browser exception. */
export const test = base.extend<{ app: App; isConnected: boolean }>({
  isConnected: [true, { option: true }],
  storageState: async ({}, use) => use(await signedIn()),
  app: [
    async ({ request, page, isConnected }, use) => {
      const errors: string[] = [];
      page.on('pageerror', (err) => {
        // WebKit reports our own requests as exceptions when a page change cancels them; nothing broke
        if (!/^\/localhost:\d+\/\S* due to access control checks\.$/.test(err.message)) errors.push(err.message);
      });
      await resetInstance(request);
      const app = new App(request);
      if (isConnected) await app.connect();
      await use(app);
      expect(errors, 'uncaught exceptions, including hydration errors').toEqual([]);
    },
    { auto: true },
  ],
});
export { expect };

export const jobRow = (page: Page, name: string) => page.getByRole('article', { name, exact: true });
/** A message in the toast area, apart from the same words elsewhere on the page. */
export const toast = (page: Page, text: string | RegExp) => page.getByTestId('toasts').getByText(text).last();
