import { expect, jobRow, test, toast, WEBHOOK } from './support/instance';

/**
 * Drives the production build through the browser, with the real scheduler, database, queue and
 * agent endpoint. Only Cloudflare, Discord and the IP mirrors are stand-ins, reached over HTTP.
 */

test('@critical E2E-01/02/03/04 JOB-01/02/14: jobs are created through the form, which only allows matching IP versions', async ({ page, app }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Overview' })).toBeVisible();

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
    await expect(jobRow(page, name)).toContainText(protocol);
  }

  // The background scheduler, not the browser, must now update both records
  await expect.poll(() => app.providerContent('cf-a'), { timeout: 25000 }).toBe('192.0.2.10');
  await expect.poll(() => app.providerContent('cf-aaaa'), { timeout: 25000 }).toBe('2001:db8::10');
  expect((await app.stub()).records['cf-a'].proxied).toBe(true);

  await page.reload(); // E2E-15
  await expect(jobRow(page, 'Home v4')).toBeVisible();
  await expect(jobRow(page, 'Home v6')).toBeVisible();
});

test('E2E-04/14 JOB-10: a rejected form shows the server message and keeps what was typed', async ({ page, app }) => {
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Create DDNS Job' }).click();
  await page.getByLabel('Job Name').fill('   ');
  await page.getByLabel('Check Interval').selectOption('900');
  await page.getByRole('button', { name: 'Create Job', exact: true }).click();

  await expect(page.getByRole('dialog').getByRole('alert')).toContainText('Job name is required');
  await expect(page.getByLabel('Check Interval')).toHaveValue('900');
  expect((await app.json('get', '/api/jobs')).jobs).toHaveLength(0);
});

test('@critical E2E-05/06/07 JOB-04/05/06/09: a job can be edited, paused, resumed and deleted', async ({ page, app }) => {
  await app.createJob({ enabled: true });
  await page.goto('/jobs');

  await jobRow(page, 'Seeded job').getByRole('button', { name: 'Edit Job' }).click();
  await expect(page.getByLabel('Job Name')).toHaveValue('Seeded job');
  await page.getByLabel('Job Name').fill('Renamed job');
  await page.getByLabel('Check Interval').selectOption('1800');
  await page.getByRole('button', { name: 'Save Changes' }).click();
  const card = jobRow(page, 'Renamed job');
  await expect(card).toContainText('30m');

  await card.getByRole('button', { name: 'Pause Job' }).click();
  await expect(card).toContainText('Paused');
  await card.getByRole('button', { name: 'Resume Job' }).click();
  await expect(card.getByRole('button', { name: 'Pause Job' })).toBeVisible();
  await expect(card).not.toContainText('Paused');
  await page.reload();
  await expect(jobRow(page, 'Renamed job')).toContainText('30m');

  await jobRow(page, 'Renamed job').getByRole('button', { name: 'Delete Job' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete job' }).click();
  await expect(jobRow(page, 'Renamed job')).toHaveCount(0);
  await expect(page.getByText('No jobs yet')).toBeVisible();
});

test('@critical E2E-08/09 JOB-07/13: forcing an update twice adds executions but only one IP change', async ({ page, app }) => {
  const job = await app.createJob();
  await page.goto('/jobs');
  const run = jobRow(page, 'Seeded job').getByRole('button', { name: 'Run now' });

  await run.click();
  await expect(toast(page, /Updated DNS record to 192\.0\.2\.10/)).toBeVisible();
  await run.click();
  await expect(toast(page, /IP address unchanged/)).toBeVisible();

  const { job: detail } = await app.json('get', `/api/jobs/${job.id}`);
  expect(detail.executions.map((e: any) => e.status)).toEqual(['SUCCESS', 'SUCCESS']);
  const { logs } = await app.json('get', '/api/activity?action=DNS_UPDATE');
  const mine = logs.filter((l: any) => l.description.includes('home.example.com')).slice(0, 2);
  expect(mine[0].description).toContain('IP unchanged');
  expect(mine[1].description).toContain('Updated DNS record');
});

test('E2E-14 JOB-11: a provider failure is shown on the job', async ({ page, app }) => {
  await app.createJob();
  await app.setStub({ cloudflare: { status: 403, code: 10000, message: 'Authentication error' } });
  await page.goto('/jobs');
  await jobRow(page, 'Seeded job').getByRole('button', { name: 'Run now' }).click();
  await expect(jobRow(page, 'Seeded job')).toContainText('Authentication error');
});

test('E2E-10 AG-01/02/03: agent addresses are shown per family, and one report updates A and AAAA', async ({ page, app }) => {
  const { token, agent } = await app.createAgent();
  const bind = { sourceMode: 'REMOTE_AGENT', remoteAgentId: agent.id, enabled: true };
  await app.createJob({ ...bind, name: 'Agent v4' });
  await app.createJob({ ...bind, name: 'Agent v6', type: 'AAAA' });

  const report = (data: unknown) => app.report(token, data);
  const first = await (await report({ ipv4: '198.51.100.4' })).json();
  expect(first).toMatchObject({ success: true, status: 'SUCCESS', summary: { total: 1 } });

  await page.goto('/agents');
  const row = page.getByRole('listitem', { name: 'e2e-agent' });
  await expect(row).toContainText('198.51.100.4');
  await expect(row).toContainText('Not reported');

  const second = await (await report({ ipv6: '2001:db8::66' })).json();
  expect(second).toMatchObject({ success: true, summary: { total: 1, failed: 0 } });
  await page.reload();
  await expect(row).toContainText('198.51.100.4');
  await expect(row).toContainText('2001:db8::66');

  const { records } = await app.stub();
  expect([records['cf-a'].content, records['cf-aaaa'].content]).toEqual(['198.51.100.4', '2001:db8::66']);
});

test('E2E-11/12/13 NT-06/07/08: digest schedules persist, and an agent IP change reaches Discord and the history', async ({ page, app }) => {
  await app.json('patch', '/api/notifications/settings', {
    enabled: true,
    webhookUrl: WEBHOOK,
    cooldownSeconds: 0,
    periodicSummaryEnabled: false,
  });
  await page.goto('/settings?tab=notifications');
  await expect(page).toHaveURL('/notifications');
  await expect(page.getByRole('switch', { name: 'Discord notifications' })).toBeChecked();
  await page.getByRole('switch', { name: 'Periodic digest' }).click();
  const schedule = page.getByLabel('Digest schedule');
  for (const value of ['weekly', 'daily']) {
    await schedule.selectOption(value);
    await page.getByRole('button', { name: 'Save changes' }).click();
    await expect
      .poll(async () => (await app.json('get', '/api/notifications/settings')).settings)
      .toMatchObject({ periodicSummaryEnabled: true, periodicSummarySchedule: value });
    await page.reload();
    await expect(schedule).toHaveValue(value);
  }

  const { token, agent } = await app.createAgent('notify-agent');
  await app.createJob({ sourceMode: 'REMOTE_AGENT', remoteAgentId: agent.id, enabled: true });
  await app.setStub({ requests: [] });
  await app.report(token, { ip: `198.51.100.${test.info().project.name.startsWith('Mobile') ? 21 : 20}` });
  await expect
    .poll(
      async () =>
        (await app.stub()).requests
          .filter((r) => r.service === 'discord')
          .map((r) => r.body.embeds[0].title),
      { timeout: 20000 }
    )
    .toEqual(expect.arrayContaining(['🟢 Remote Agent Online', '✅ DNS Update Succeeded']));

  await page.reload();
  await expect(page.getByText('🟢 Remote Agent Online').filter({ visible: true }).first()).toBeVisible();
});

test('layout holds with live data, and every job action can be reached', async ({ page, app }) => {
  await app.createAgent();
  await app.createJob({ name: 'A job with a fairly long descriptive name for the home server' });
  await page.goto('/jobs');
  for (const name of ['Execution History', 'Edit Job', 'Resume Job', 'Delete Job']) {
    await page.getByRole('button', { name }).click({ trial: true });
  }
  await page.getByRole('button', { name: 'Create DDNS Job' }).click();
  await page.getByRole('button', { name: 'Create Job', exact: true }).click({ trial: true });
});
