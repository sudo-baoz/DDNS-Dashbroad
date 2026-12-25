import { APIRequestContext, expect, Page, test } from '@playwright/test';
import { call, resetInstance, STUB } from './support/instance';

/**
 * Drives the production build through the browser, with the real scheduler, database, queue and
 * agent endpoint. Only Cloudflare, Discord and the IP mirrors are stand-ins, reached over HTTP.
 */

const WEBHOOK =
  'https://discord.com/api/webhooks/123456789012345678/abcdefghijklmnopqrstuvwxyz0123456789-_ABCDEFGHIJKLMNOPQRST';

type StubState = { records: Record<string, any>; requests: any[]; [key: string]: any };
let api: APIRequestContext;

const stubState = async (): Promise<StubState> => (await api.get(`${STUB}/__state`)).json();
const setStub = (patch: Partial<StubState>) => api.post(`${STUB}/__state`, { data: patch });
const providerContent = async (id: string) => (await stubState()).records[id]?.content;

const json = (method: 'get' | 'post' | 'patch' | 'delete', url: string, data?: unknown) =>
  call(api, method, url, data);

const jobCard = (page: Page, name: string) =>
  page.locator('div.rounded-2xl', { has: page.getByRole('heading', { name, exact: true }) }).last();
const notificationsSwitch = (page: Page) => page.getByRole('switch').first();

test.beforeEach(async ({ request, page }) => {
  api = request;
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  (page as any).pageErrors = pageErrors;

  await resetInstance(request);
  await json('post', '/api/providers/cloudflare/verify', { apiToken: 'cf-test-token', name: 'E2E' });
});

test.afterEach(async ({ page }) => {
  // Uncaught exceptions, including React hydration errors
  expect((page as any).pageErrors).toEqual([]);
});

async function createJob(overrides: Record<string, unknown> = {}) {
  const { records } = await json('get', '/api/records');
  const type = (overrides.type as string) ?? 'A';
  const record = records.find((r: any) => r.type === type);
  const { job } = await json('post', '/api/jobs', {
    name: 'Seeded job',
    recordId: record.id,
    enabled: false,
    ...overrides,
    type: undefined,
  });
  return job;
}

async function createAgent(name = 'e2e-agent') {
  return json('post', '/api/agent/tokens', { name });
}

test('E2E-01/02/03/04: jobs are created through the form, which only allows matching IP versions', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Operational Overview' })).toBeVisible();

  await page.goto('/jobs');
  for (const [record, protocol, name] of [
    ['home.example.com (A)', 'IPv4', 'Home v4'],
    ['home6.example.com (AAAA)', 'IPv6', 'Home v6'],
  ]) {
    await page.getByRole('button', { name: 'Create DDNS Job' }).click();
    await page.getByLabel('Job Name').fill(name);
    const option = page.getByLabel('Target DNS Record').locator('option', { hasText: record });
    await page.getByLabel('Target DNS Record').selectOption(await option.getAttribute('value'));
    await expect(page.getByLabel('IP Protocol')).toHaveValue(protocol);
    await expect(page.getByLabel('IP Protocol')).toBeDisabled();
    await page.getByRole('button', { name: 'Create Job', exact: true }).click();
    await expect(jobCard(page, name)).toContainText(protocol);
  }

  // The background scheduler, not the browser, must now update both records
  await expect.poll(() => providerContent('cf-a'), { timeout: 25000 }).toBe('192.0.2.10');
  await expect.poll(() => providerContent('cf-aaaa'), { timeout: 25000 }).toBe('2001:db8::10');
  expect((await stubState()).records['cf-a'].proxied).toBe(true);

  await page.reload(); // E2E-15
  await expect(jobCard(page, 'Home v4')).toBeVisible();
  await expect(jobCard(page, 'Home v6')).toBeVisible();
});

test('E2E-04/14: a rejected form shows the server message and keeps what was typed', async ({ page }) => {
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Create DDNS Job' }).click();
  await page.getByLabel('Job Name').fill('   ');
  await page.getByLabel('Check Interval').selectOption('900');
  await page.getByRole('button', { name: 'Create Job', exact: true }).click();

  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Job name is required');
  await expect(page.getByLabel('Check Interval')).toHaveValue('900');
  expect((await json('get', '/api/jobs')).jobs).toHaveLength(0);
});

test('E2E-05/06/07: a job can be edited, paused, resumed and deleted', async ({ page }) => {
  await createJob({ enabled: true });
  await page.goto('/jobs');

  await jobCard(page, 'Seeded job').getByTitle('Edit Job').click();
  await expect(page.getByLabel('Job Name')).toHaveValue('Seeded job');
  await page.getByLabel('Job Name').fill('Renamed job');
  await page.getByLabel('Check Interval').selectOption('1800');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const card = jobCard(page, 'Renamed job');
  await expect(card).toContainText('30m');

  await card.getByTitle('Pause Job').click();
  await expect(card).toContainText('PAUSED');
  await card.getByTitle('Resume Job').click();
  await expect(card).toContainText('ACTIVE');
  await page.reload();
  await expect(jobCard(page, 'Renamed job')).toContainText('30m');

  await jobCard(page, 'Renamed job').getByTitle('Delete Job').click();
  await page.getByRole('button', { name: 'Delete Job' }).last().click();
  await expect(page.getByRole('heading', { name: 'Renamed job' })).toHaveCount(0);
  await expect(page.getByText('No DDNS Jobs Configured')).toBeVisible();
});

test('E2E-08/09: forcing an update twice adds executions but only one IP change', async ({ page }) => {
  const job = await createJob();
  await page.goto('/jobs');
  const run = jobCard(page, 'Seeded job').getByRole('button', { name: 'Run Now' });

  await run.click();
  await expect(page.getByText('Updated DNS: Updated DNS record to 192.0.2.10')).toBeVisible();
  await run.click();
  await expect(page.getByText(/IP address unchanged/)).toBeVisible();

  const { job: detail } = await json('get', `/api/jobs/${job.id}`);
  expect(detail.executions.map((e: any) => e.status)).toEqual(['SUCCESS', 'SUCCESS']);
  const { logs } = await json('get', '/api/activity?action=DNS_UPDATE');
  const mine = logs.filter((l: any) => l.description.includes('home.example.com')).slice(0, 2);
  expect(mine[0].description).toContain('IP unchanged');
  expect(mine[1].description).toContain('Updated DNS record');
});

test('E2E-14: a provider failure is shown on the job', async ({ page }) => {
  await createJob();
  await setStub({ cloudflare: { status: 403, code: 10000, message: 'Authentication error' } });
  await page.goto('/jobs');
  await jobCard(page, 'Seeded job').getByRole('button', { name: 'Run Now' }).click();
  await expect(jobCard(page, 'Seeded job')).toContainText('Authentication error');
});

test('E2E-10: agent addresses are shown per family, and one report updates A and AAAA', async ({ page }) => {
  const { token, agent } = await createAgent();
  const bind = { sourceMode: 'REMOTE_AGENT', remoteAgentId: agent.id, enabled: true };
  await createJob({ ...bind, name: 'Agent v4' });
  await createJob({ ...bind, name: 'Agent v6', type: 'AAAA' });

  const report = (data: unknown) =>
    api.post('/api/agent/update', { headers: { Authorization: `Bearer ${token}` }, data });
  const first = await (await report({ ipv4: '198.51.100.4' })).json();
  expect(first).toMatchObject({ success: true, status: 'SUCCESS', summary: { total: 1 } });

  await page.goto('/settings');
  await page.getByRole('button', { name: 'Remote Agents' }).click();
  const row = page.getByRole('row', { name: /e2e-agent/ });
  await expect(row).toContainText('198.51.100.4');
  await expect(row).toContainText('Never reported');

  const second = await (await report({ ipv6: '2001:db8::66' })).json();
  expect(second).toMatchObject({ success: true, summary: { total: 1, failed: 0 } });
  await page.reload();
  await page.getByRole('button', { name: 'Remote Agents' }).click();
  await expect(row).toContainText('198.51.100.4');
  await expect(row).toContainText('2001:db8::66');

  const { records } = await stubState();
  expect([records['cf-a'].content, records['cf-aaaa'].content]).toEqual(['198.51.100.4', '2001:db8::66']);
});

test('E2E-11/12/13: digest schedules persist, and an agent IP change reaches Discord and the history', async ({ page }) => {
  await json('patch', '/api/notifications/settings', {
    enabled: true,
    webhookUrl: WEBHOOK,
    cooldownSeconds: 0,
    periodicSummaryEnabled: false,
  });
  await page.goto('/settings?tab=notifications');
  await expect(notificationsSwitch(page)).toHaveAttribute('aria-checked', 'true');
  const digestSwitch = page.locator('div', { hasText: /^Periodic DigestSend scheduled activity summaries$/ }).getByRole('switch');
  await digestSwitch.click();
  const schedule = page.locator('select', { has: page.locator('option[value="weekly"]') });
  for (const value of ['daily', 'weekly']) {
    await schedule.selectOption(value);
    await page.getByRole('button', { name: 'Save Configuration' }).click();
    await expect
      .poll(async () => (await json('get', '/api/notifications/settings')).settings)
      .toMatchObject({ periodicSummaryEnabled: true, periodicSummarySchedule: value });
    await page.reload();
    await expect(schedule).toHaveValue(value);
  }

  const { token, agent } = await createAgent('notify-agent');
  await createJob({ sourceMode: 'REMOTE_AGENT', remoteAgentId: agent.id, enabled: true });
  await setStub({ requests: [] });
  await api.post('/api/agent/update', {
    headers: { Authorization: `Bearer ${token}` },
    data: { ip: `198.51.100.${test.info().project.name.startsWith('Mobile') ? 21 : 20}` },
  });
  await expect
    .poll(
      async () =>
        (await stubState()).requests
          .filter((r) => r.service === 'discord')
          .map((r) => r.body.embeds[0].title),
      { timeout: 20000 }
    )
    .toEqual(expect.arrayContaining(['🟢 Remote Agent Online', '✅ DNS Update Succeeded']));

  await page.reload();
  await expect(page.getByText('🟢 Remote Agent Online').first()).toBeVisible();
});

for (const [width, height] of [[375, 812], [390, 844], [768, 1024], [1440, 900], [1920, 1080]]) {
  test(`layout holds at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    await createAgent();
    await createJob({ name: 'A job with a fairly long descriptive name for the home server' });

    for (const path of ['/', '/domains', '/records', '/jobs', '/integrations', '/activity', '/settings', '/settings?tab=agents', '/settings?tab=notifications']) {
      await page.goto(path);
      await page.waitForLoadState('networkidle');
      await expect(page.getByText(/^Loading/)).toHaveCount(0);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth
      );
      expect(overflow, `horizontal overflow on ${path}`).toBeLessThanOrEqual(0);
    }

    await page.goto('/jobs');
    for (const title of ['Execution History', 'Edit Job', 'Resume Job', 'Delete Job']) {
      await page.getByTitle(title).click({ trial: true });
    }
    await page.getByRole('button', { name: 'Create DDNS Job' }).click();
    const dialog = await page.getByRole('dialog').boundingBox();
    expect(dialog!.x).toBeGreaterThanOrEqual(0);
    expect(dialog!.y).toBeGreaterThanOrEqual(0);
    expect(dialog!.x + dialog!.width).toBeLessThanOrEqual(width);
    expect(dialog!.y + dialog!.height).toBeLessThanOrEqual(height);
    await page.getByRole('button', { name: 'Create Job', exact: true }).click({ trial: true });
  });
}
