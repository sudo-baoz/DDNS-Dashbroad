import { expect, test, toast } from './support/instance';

test('@critical the dashboard opens without a login, and an agent is added, reports and is revoked', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (req) => requested.push(req.url()));

  await page.goto('/');
  await expect(page).toHaveURL('/');
  for (const old of ['/login', '/setup']) {
    await page.goto(old);
    await expect(page).toHaveURL('/');
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Overview' })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Key figures' })).toContainText('Managed domains');
  await expect(page.getByRole('heading', { name: 'Public address' })).toBeVisible();
  expect(requested.filter((url) => url.includes('/api/auth/me'))).toHaveLength(0);

  for (const [path, heading] of [
    ['/integrations', 'Integrations'],
    ['/domains', 'Domains'],
    ['/records', 'DNS records'],
    ['/jobs', 'DDNS jobs'],
    ['/settings', 'Settings'],
  ]) {
    await page.goto(path);
    await expect(page.getByRole('heading', { level: 1, name: heading })).toBeVisible();
  }

  // AG-08/09/10: the old address of the agents tab still leads to them
  await page.goto('/settings?tab=agents');
  await expect(page).toHaveURL('/agents');
  await expect(page.getByText('No agents yet')).toBeVisible();
  await page.getByRole('button', { name: 'Add agent', exact: true }).click();
  await page.getByLabel('Agent name').fill('Home Lab Server E2E');
  await page.getByRole('button', { name: 'Create token' }).click();
  const token = await page.getByLabel('Agent token').inputValue();
  expect(token).toContain('pulse_');
  await expect(page.getByRole('dialog')).toContainText('YOUR_AGENT_TOKEN'); // commands never contain the real one
  await page.getByRole('button', { name: 'Done' }).click();

  const report = (bearer: string) =>
    page.request.post('/api/agent/update', { headers: { Authorization: `Bearer ${bearer}` }, data: { ip: '198.51.100.88' } });
  expect((await report('pulse_invalid_fake_token_12345')).status()).toBe(401);
  const accepted = await report(token);
  expect(accepted.ok()).toBeTruthy();
  expect(await accepted.json()).toMatchObject({ success: true, reportedIp: '198.51.100.88' });

  // AG-04/07
  await page.reload();
  const card = page.getByRole('listitem', { name: 'Home Lab Server E2E' });
  await expect(card).toContainText('Online');
  await expect(card).toContainText('198.51.100.88');
  await page.goto('/activity');
  await expect(page.getByText(/reported new IP 198\.51\.100\.88/).filter({ visible: true }).first()).toBeVisible();
  await expect(page.getByText('Created remote agent token for "Home Lab Server E2E".').filter({ visible: true }).first()).toBeVisible();

  await page.goto('/agents');
  await card.getByRole('button', { name: 'Details of Home Lab Server E2E' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Revoke agent' }).click();
  await page.getByRole('dialog', { name: 'Revoke this agent?' }).getByRole('button', { name: 'Revoke' }).click();
  await expect(card).toHaveCount(0);
  expect((await report(token)).status()).toBe(401);
});

test('Settings: values are validated and saved, and unsaved edits are not lost silently', async ({ page, app }) => {
  await page.goto('/settings');
  const name = page.getByLabel('Dashboard name');
  await name.fill('Rack 7');
  // UX-10
  await page.getByRole('navigation', { name: 'Main' }).filter({ visible: true }).getByRole('link', { name: /Records|DNS records/ }).click();
  const guard = page.getByRole('dialog', { name: 'Leave without saving?' });
  await guard.getByRole('button', { name: /Stay|Keep|Cancel/ }).click();
  await expect(page).toHaveURL('/settings');
  await expect(name).toHaveValue('Rack 7');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page).toHaveTitle('Settings — Rack 7');
  await page.reload();
  await expect(name).toHaveValue('Rack 7');

  await page.goto('/settings?tab=ddns');
  const interval = page.getByLabel('Default check interval (seconds)');
  await interval.fill('5');
  await expect(interval).toHaveAttribute('aria-invalid', 'true');
  await expect(page.getByRole('button', { name: 'Save changes' })).toBeDisabled();
  await interval.fill('900');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect.poll(async () => (await app.json('get', '/api/settings')).settings.defaultInterval).toBe(900);

  // The security model and the diagnostics stay available
  await page.goto('/settings?tab=security');
  await expect(page.getByText(/AES-256-GCM/).first()).toBeVisible();
  await page.goto('/settings?tab=system');
  await expect(page.getByText('Running', { exact: true }).first()).toBeVisible();
});

test('Integrations: a connection is tested, its failure explained, and the account disconnected', async ({ page, app }) => {
  await page.goto('/integrations');
  const account = page.getByRole('region', { name: 'E2E' });
  await page.getByText('Not supported yet').click();
  await expect(page.getByText('DuckDNS')).toBeVisible();

  await app.setStub({ cloudflare: { status: 403, code: 1000, message: 'Invalid API Token' } });
  await account.getByRole('button', { name: 'Test connection' }).click();
  await expect(page.getByText(/Invalid API Token/).first()).toBeVisible();
  await app.setStub({ cloudflare: null });
  await account.getByRole('button', { name: 'Test connection' }).click();
  await expect(account).toContainText('Connected');

  await account.getByRole('button', { name: 'Disconnect' }).click();
  await page.getByRole('dialog', { name: 'Disconnect this account?' }).getByRole('button', { name: 'Disconnect' }).click();
  await expect(toast(page, /was disconnected/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Connect account' })).toBeVisible();
  expect((await app.stub()).records['cf-a']).toBeDefined(); // nothing is deleted at the provider
});
