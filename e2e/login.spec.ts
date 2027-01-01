import { expect, test } from './support/instance';
import { SERVER_SECRETS } from '../test-support/session';

test('@critical a visitor signs in, lands on the page they wanted, and signs out', async ({ page, context }) => {
  await context.clearCookies();
  await page.goto('/records?q=home');
  await expect(page.getByRole('heading', { name: 'Sign in to PulseDNS' })).toBeVisible();

  await page.getByLabel('Password').fill('not the password');
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'Wrong password.' })).toBeVisible();

  await page.getByLabel('Password').fill(SERVER_SECRETS.ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/records?q=home');
  await expect(page.getByRole('heading', { level: 1, name: 'DNS records' })).toBeVisible();

  await page.goto('/settings?tab=security');
  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page).toHaveURL('/login');
  await page.goto('/');
  await expect(page).toHaveURL('/login');
});

test('an open page asks for the password when the session ends, and never forwards to another website', async ({ page, context }) => {
  await page.goto('/jobs');
  await expect(page.getByRole('heading', { level: 1, name: 'DDNS jobs' })).toBeVisible();
  await context.clearCookies();
  await expect(page).toHaveURL('/login?next=%2Fjobs', { timeout: 25_000 }); // found by the next automatic refresh

  await page.goto('/login?next=//evil.example/');
  await page.getByLabel('Password').fill(SERVER_SECRETS.ADMIN_PASSWORD);
  await page.getByRole('button', { name: 'Sign in' }).click();
  await expect(page).toHaveURL('/');
});
