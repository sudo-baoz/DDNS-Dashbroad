import { expect, test, toast, WEBHOOK, ORIGIN } from './support/instance';

test('@critical NT-04/05/12: the webhook is checked, saved encrypted, and previewed', async ({ page, app }) => {
  await page.goto('/notifications');
  const preview = page.getByTestId('discord-preview');
  for (const [event, title] of [
    ['Public IP changed', '🌐 Public IP Changed'],
    ['DNS update succeeded', '✅ DNS Update Succeeded'],
    ['DNS update failed', '❌ DNS Update Failed'],
    ['Provider connection lost', '⚠️ Cloudflare Connection Lost'],
    ['Provider connection recovered', '🔄 Cloudflare Connection Recovered'],
    ['Digest', '📊 PulseDNS Status Digest'],
  ]) {
    await page.getByLabel('Event', { exact: true }).selectOption({ label: event });
    await expect(preview).toContainText(title);
  }

  await page.getByLabel('Display name').fill('Homelab Monitor');
  await expect(preview).toContainText('Homelab Monitor');

  // Only Discord may receive requests from the server
  const url = page.getByLabel('Webhook URL');
  await url.fill('https://evil.example/webhook');
  await expect(page.getByRole('alert').filter({ hasText: 'Not an authorized Discord endpoint.' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Send test message' })).toBeDisabled();
  const direct = await app.request.post('/api/notifications/test', { headers: ORIGIN, data: { webhookUrl: 'https://evil.example/webhook' } });
  expect(direct.status()).toBe(400);
  expect((await app.stub()).requests.filter((r) => r.service === 'discord')).toHaveLength(0);

  await url.fill(WEBHOOK);
  await page.getByRole('switch', { name: 'Discord notifications' }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(toast(page, 'Discord notification settings saved.')).toBeVisible();

  await page.reload();
  await expect(url).toHaveValue(/••••/);
  await expect(url).not.toHaveValue(/abcdefghij/);
  await expect(page.getByLabel('Display name')).toHaveValue('Homelab Monitor');

  await page.getByRole('button', { name: 'Send test message' }).click();
  await expect.poll(async () => (await app.stub()).requests.filter((r) => r.service === 'discord').length).toBe(1);
});

test('NT-08/09/10/11: a refused message is shown with its reason and can be sent again', async ({ page, app }) => {
  await app.json('patch', '/api/notifications/settings', { enabled: true, webhookUrl: WEBHOOK, cooldownSeconds: 0 });
  await app.setStub({ discord: { status: 401, body: { message: 'Invalid Webhook Token' } } });
  const job = await app.createJob();
  await app.json('post', `/api/jobs/${job.id}/run`);
  const failed = async () => (await app.json('get', '/api/notifications/history?status=FAILED')).total;
  await expect.poll(failed, { timeout: 20_000 }).toBeGreaterThan(0);

  await page.goto('/notifications?status=FAILED');
  await expect(page.getByText(/authentication failed/).filter({ visible: true }).first()).toBeVisible();

  await app.setStub({ discord: null });
  // Discord disables a webhook it rejected; saving it again is what the page asks for
  await app.json('patch', '/api/notifications/settings', { enabled: true, webhookUrl: WEBHOOK });
  const before = await failed();
  await page.reload();
  await page.getByRole('button', { name: /^Retry / }).filter({ visible: true }).first().click();
  await expect.poll(failed, { timeout: 20_000 }).toBeLessThan(before);
});

test('NT-01/02/03: unread events are counted per browser and can be marked as read', async ({ page, app }) => {
  const job = await app.createJob();
  await app.json('post', `/api/jobs/${job.id}/run`);
  await page.goto('/');
  const bell = page.getByRole('button', { name: /^Notifications, \d+ unread$/ });
  const count = async () => Number((await bell.getAttribute('aria-label'))!.match(/\d+/)![0]);
  const before = await count();
  await bell.click();
  await page.getByRole('button', { name: 'Mark as read' }).first().click();
  await expect.poll(count).toBe(before - 1);
  await page.getByRole('button', { name: 'Mark all as read' }).click();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Notifications', exact: true })).toBeVisible();
});
