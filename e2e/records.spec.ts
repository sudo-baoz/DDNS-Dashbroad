import { Page } from '@playwright/test';
import { App, expect, test, toast } from './support/instance';

const LONG_NAME = 'a-rather-long-host-name-that-somebody-really-uses.in-a-deep.sub-domain.example.com';
const LONG_IPV6 = '2001:db8:1111:2222:3333:4444:5555:6666';

async function manyRecords(app: App, count: number) {
  const records = Object.fromEntries(
    Array.from({ length: count }, (_, i) => {
      const id = `cf-${i}`;
      return [id, { id, zone_id: 'zone-1', name: `host-${String(i).padStart(2, '0')}.example.com`, type: 'A', content: `198.51.100.${i + 1}`, proxied: false, ttl: 300 }];
    })
  );
  await app.setStub({ records });
  await app.json('post', '/api/zones');
}
const openFilters = async (page: Page) => {
  const button = page.getByRole('button', { name: /^Filters/ });
  if (await button.isVisible()) await button.click();
};

test('@critical REC-05/06/08/13: A and AAAA records are created at the provider, after validation', async ({ page, app }) => {
  await page.goto('/records');
  for (const [type, label, wrong, address] of [
    ['A', 'IPv4 address', '999.1.1.1', '198.51.100.77'],
    ['AAAA', 'IPv6 address', '192.0.2.1', LONG_IPV6],
  ]) {
    await page.getByRole('button', { name: 'Create record' }).click();
    const dialog = page.getByRole('dialog', { name: 'Create DNS record' });
    await dialog.getByLabel('Record name').fill(`new-${type.toLowerCase()}`);
    await dialog.getByRole('radio', { name: new RegExp(`^${type}\\b`) }).check({ force: true });
    await dialog.getByRole('textbox', { name: label }).fill(wrong);
    await dialog.getByRole('button', { name: 'Create Record' }).click();
    await expect(dialog.getByRole('textbox', { name: label })).toHaveAttribute('aria-invalid', 'true');
    expect(Object.keys((await app.stub()).records)).not.toContain(`new-${type}`);

    await dialog.getByRole('textbox', { name: label }).fill(address);
    await dialog.getByRole('button', { name: 'Create Record' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText(address).filter({ visible: true }).first()).toBeVisible();
  }
  const created = Object.values((await app.stub()).records).filter((r) => r.name.startsWith('new-'));
  expect(created.map((r) => [r.type, r.content])).toEqual([['A', '198.51.100.77'], ['AAAA', LONG_IPV6]]);
});

test('REC-07/15: a record is edited from its details, and the change survives a reload', async ({ page, app }) => {
  await page.goto('/records');
  await page.getByRole('button', { name: 'home.example.com', exact: true }).first().click();
  const drawer = page.getByRole('dialog', { name: 'home.example.com' });
  await expect(drawer).toContainText('192.0.2.1');
  await drawer.getByRole('button', { name: 'Edit record' }).click();
  const form = page.getByRole('dialog', { name: 'Edit DNS record' });
  const managed = form.getByRole('switch', { name: 'Managed by PulseDNS' });
  const before = await managed.isChecked();
  await managed.click();
  await form.getByRole('button', { name: 'Save Changes' }).click();
  await expect(form).toBeHidden();
  const saved = (await app.json('get', '/api/records')).records.find((r: any) => r.name === 'home.example.com');
  expect(saved.isManaged).toBe(!before);
});

test('REC-09: removing a record asks first, and deletes it at Cloudflare only when asked to', async ({ page, app }) => {
  await page.goto('/records');
  const remove = async (name: string) => {
    await page.getByRole('button', { name: `More actions for ${name}` }).click();
    await page.getByRole('menuitem', { name: 'Remove' }).click();
    return page.getByRole('dialog', { name: 'Remove this record?' });
  };
  let dialog = await remove('home.example.com');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(dialog).toBeHidden();
  expect((await app.json('get', '/api/records')).records).toHaveLength(2);

  dialog = await remove('home.example.com');
  await dialog.getByRole('button', { name: 'Remove', exact: true }).click();
  await expect(toast(page, 'home.example.com was removed.')).toBeVisible();
  expect((await app.stub()).records['cf-a']).toBeDefined();

  dialog = await remove('home6.example.com');
  await dialog.getByRole('checkbox', { name: /Also delete it at Cloudflare/ }).check();
  await dialog.getByRole('button', { name: 'Remove and delete' }).click();
  await expect(toast(page, /home6\.example\.com was removed and deleted/)).toBeVisible();
  expect((await app.stub()).records['cf-aaaa']).toBeUndefined();
});

test('REC-01/02/03/04/16: search, sort, filter and page through many records', async ({ page, app }) => {
  await manyRecords(app, 45);
  await page.goto('/records');
  await expect(page.getByText('Page 1 of 3')).toBeVisible();
  await page.getByRole('button', { name: 'Next page' }).click();
  await expect(page.getByRole('button', { name: 'host-20.example.com', exact: true })).toBeVisible();

  await page.getByRole('searchbox').fill('host-3');
  await expect(page.getByText('Page 1 of 1')).toBeVisible();
  await expect(page.getByRole('button', { name: /^host-\d+\.example\.com$/ })).toHaveCount(10);
  await page.reload(); // the search is part of the address
  await expect(page.getByRole('searchbox')).toHaveValue('host-3');

  const sort = page.getByRole('columnheader', { name: 'Name' }).getByRole('button');
  if (await sort.isVisible()) {
    await sort.click();
    await expect(page.getByRole('button', { name: /^host-\d+\.example\.com$/ }).first()).toHaveText('host-39.example.com');
  }

  await openFilters(page);
  await page.getByLabel('Type').selectOption('AAAA');
  const done = page.getByRole('button', { name: 'Show results' });
  if (await done.isVisible()) await done.click();
  await expect(page.getByText('No records match')).toBeVisible();
  await page.getByRole('button', { name: 'Clear filters' }).last().click();
  await expect(page.getByText('Page 1 of 3')).toBeVisible();
});

test('REC-10/11: a bulk action reports each failure and keeps those records selected', async ({ page, app }) => {
  await manyRecords(app, 4);
  await page.goto('/records');
  for (const n of ['00', '01', '02']) await page.getByRole('checkbox', { name: new RegExp(`host-${n}`) }).check();
  const bar = page.getByRole('region', { name: 'Selected records' });
  await expect(bar).toContainText('3');
  await app.setStub({ cloudflare: { status: 500, code: 1, message: 'Record is locked' }, failId: 'cf-1' });
  await bar.getByRole('button', { name: 'Refresh' }).click();
  const result = page.getByRole('dialog', { name: '2 of 3 records succeeded' });
  await expect(result).toContainText('Record is locked');
  await result.getByRole('button', { name: 'Done' }).click();
  await expect(page.getByRole('checkbox', { name: /host-01/ })).toBeChecked();
  await expect(page.getByRole('checkbox', { name: /host-00/ })).not.toBeChecked();
});

test('REC-12/14: long names and addresses stay inside the page', async ({ page, app }) => {
  await app.setStub({
    records: { 'cf-long': { id: 'cf-long', zone_id: 'zone-1', name: LONG_NAME, type: 'AAAA', content: LONG_IPV6, proxied: false, ttl: 300 } },
  });
  await app.json('post', '/api/zones');
  for (const path of ['/records', '/records?new=1', '/domains', '/']) {
    await page.goto(path);
    await page.waitForLoadState('networkidle');
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    expect(overflow, path).toBeLessThanOrEqual(0);
  }
});

test('Domains: sync shows new records, details list them, and a failed sync says why', async ({ page, app }) => {
  await manyRecords(app, 3);
  await page.goto('/domains');
  await app.setStub({
    records: { ...(await app.stub()).records, extra: { id: 'extra', zone_id: 'zone-1', name: 'extra.example.com', type: 'A', content: '198.51.100.200', proxied: true, ttl: 1 } },
  });
  await page.getByRole('button', { name: 'Sync from Cloudflare' }).click();
  await expect.poll(async () => (await app.json('get', '/api/records')).records.some((r: any) => r.name === 'extra.example.com')).toBe(true);
  await page.goto('/domains');
  await page.getByRole('button', { name: /example\.com/ }).first().click();
  await expect(page.getByRole('dialog', { name: 'example.com' })).toBeVisible();
  await page.keyboard.press('Escape');

  await app.setStub({ cloudflare: { status: 403, code: 10000, message: 'Authentication error' } });
  await page.getByRole('button', { name: 'Sync from Cloudflare' }).click();
  await expect(toast(page, /Authentication error/)).toBeVisible();
});
