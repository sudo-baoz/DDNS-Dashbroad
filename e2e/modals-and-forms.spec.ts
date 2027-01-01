import { expect, test, toast } from './support/instance';

test.describe('Without a provider', () => {
  test.use({ isConnected: false });

  test('a rejected token shows the reason from Cloudflare, and dialogs open and close', async ({ page }) => {
    await page.goto('/integrations');
    await page.getByRole('button', { name: 'Connect account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect Cloudflare' });
    await expect(dialog).toContainText('encrypted');
    await dialog.getByLabel('Cloudflare API token').fill('invalid_token_test');
    await dialog.getByRole('button', { name: 'Verify and connect' }).click();
    await expect(dialog.getByRole('alert')).toContainText('Invalid request headers');
    await expect(dialog.getByLabel('Cloudflare API token')).toHaveValue('invalid_token_test');

    // A valid token then works from the same dialog
    await dialog.getByLabel('Cloudflare API token').fill('cf-test-token');
    await dialog.getByRole('button', { name: 'Verify and connect' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('heading', { name: /Cloudflare DNS/ })).toContainText('Connected');
  });

  test('a second token replaces the first only after it is confirmed', async ({ page, app }) => {
    await page.goto('/integrations');
    await page.getByRole('button', { name: 'Connect account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Connect Cloudflare' });
    await dialog.getByLabel('Cloudflare API token').fill('cf-test-token-2');
    await app.connect(); // another tab is faster
    const connect = dialog.getByRole('button', { name: 'Verify and connect' });
    await connect.click();
    await expect(dialog.getByRole('alert')).toContainText('"E2E" is already connected');

    await connect.click(); // the browser asks for the checkbox
    await expect(dialog).toBeVisible();
    await dialog.getByRole('checkbox', { name: /Replace the saved token/ }).check();
    await connect.click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('My Cloudflare Account')).toBeVisible();
  });

  test('UX-18: setup can be completed from start to finish', async ({ page, app }) => {
    test.setTimeout(60_000);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Setup required' })).toBeVisible();
    await page.getByRole('link', { name: 'Start setup' }).click();
    await page.getByRole('button', { name: 'Start setup' }).click();
    await page.getByLabel('Cloudflare API token').fill('cf-test-token');
    await page.getByRole('button', { name: 'Verify and connect' }).click();

    await expect(page.getByRole('heading', { name: 'Sync your domains' })).toBeVisible();
    await expect(page.getByText('example.com', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Next' }).click();

    const record = page.getByRole('checkbox', { name: /home\.example\.com/ });
    await expect(record).toBeVisible();
    if (!(await record.isChecked())) await record.check();
    const save = page.getByRole('button', { name: 'Save selection' });
    await ((await save.isVisible()) ? save : page.getByRole('button', { name: 'Next' })).click();

    await expect(page.getByRole('heading', { name: 'Create a job' })).toBeVisible();
    await page.getByLabel('Target DNS Record').selectOption({ label: 'home.example.com (A), now 192.0.2.1' });
    await page.getByLabel('Job Name').fill('First job');
    await page.getByRole('button', { name: 'Create Job', exact: true }).click();
    await expect.poll(async () => (await app.json('get', '/api/jobs')).jobs.map((j: any) => j.name)).toEqual(['First job']);

    // Progress comes from what exists, so leaving and coming back continues
    await page.goto('/onboarding?step=test');
    await page.getByRole('button', { name: /Run/ }).first().click();
    await expect.poll(() => app.providerContent('cf-a')).toBe('192.0.2.10');
    await page.goto('/onboarding?step=finish');
    await expect(page.getByText('Test an update: done')).toBeVisible();
  });
});

test('UX-07/08/10: Escape asks before unsaved input is lost, and focus returns to the opener', async ({ page }) => {
  await page.goto('/jobs');
  const open = page.getByRole('button', { name: 'Create DDNS Job' });
  await open.click();
  const dialog = page.getByRole('dialog', { name: 'Create DDNS job' });
  await dialog.getByLabel('Job Name').fill('Interactive test job');
  await dialog.getByText('Remote agent', { exact: true }).click();
  await dialog.getByText('This server', { exact: true }).click();

  await page.keyboard.press('Escape');
  await expect(dialog.getByText('Discard your changes?')).toBeVisible();
  await dialog.getByRole('button', { name: 'Keep editing' }).click();
  await expect(dialog.getByLabel('Job Name')).toHaveValue('Interactive test job');

  await dialog.getByRole('button', { name: 'Close' }).click();
  await dialog.getByRole('button', { name: 'Discard' }).click();
  await expect(dialog).toBeHidden();
  await expect(open).toBeFocused();
});

test('JOB-12 UX-12: a slow request cannot be submitted twice', async ({ page, app }) => {
  await page.goto('/jobs');
  await page.route('**/api/jobs', async (route) => {
    if (route.request().method() === 'POST') await new Promise((r) => setTimeout(r, 700));
    await route.continue();
  });
  await page.getByRole('button', { name: 'Create DDNS Job' }).click();
  await page.getByLabel('Job Name').fill('Only once');
  const submit = page.getByRole('button', { name: 'Create Job', exact: true });
  await submit.dblclick();
  await expect(submit).toBeDisabled();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect((await app.json('get', '/api/jobs')).jobs).toHaveLength(1);
});

test('JOB-03/08: a job can use an agent, and its history shows each run', async ({ page, app }) => {
  const { agent } = await app.createAgent('branch');
  await page.goto('/jobs?new=1');
  const dialog = page.getByRole('dialog');
  await dialog.getByText('Remote agent', { exact: true }).click();
  await dialog.getByLabel('Agent', { exact: true }).selectOption(agent.id);
  await dialog.getByLabel('Job Name').fill('Branch job');
  await expect(dialog.getByTestId('job-review')).toContainText('branch');
  await dialog.getByRole('button', { name: 'Create Job', exact: true }).click();
  await expect(dialog).toBeHidden();
  const [job] = (await app.json('get', '/api/jobs')).jobs;
  expect(job).toMatchObject({ sourceMode: 'REMOTE_AGENT', remoteAgentId: agent.id });

  // Without a report the job waits; it must not write anything
  await page.getByRole('button', { name: 'Run now' }).click();
  await expect(page.getByRole('article', { name: 'Branch job' })).toContainText('Waiting for IP');

  const local = await app.createJob({ name: 'Local job', type: 'AAAA' });
  await app.json('post', `/api/jobs/${local.id}/run`);
  await page.reload();
  await page.getByRole('article', { name: 'Local job' }).getByRole('button', { name: 'Execution History' }).click();
  const drawer = page.getByRole('dialog', { name: 'Local job' });
  await expect(drawer).toContainText('2001:db8::10');
  await expect(drawer.getByText('Updated', { exact: true })).toBeVisible();
  await page.goBack();
  await expect(drawer).toBeHidden();
});

test('UX-11: a message can be dismissed', async ({ page, app }) => {
  await app.createJob();
  await page.goto('/jobs');
  await page.getByRole('button', { name: 'Resume Job' }).click();
  await expect(toast(page, 'Seeded job was resumed.')).toBeVisible();
  await page.getByRole('button', { name: 'Dismiss' }).first().click();
  await expect(page.getByTestId('toasts').getByText('Seeded job was resumed.')).toHaveCount(0);
});
