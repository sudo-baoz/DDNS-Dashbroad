import { expect, Page } from '@playwright/test';
import { URLS, visit } from './support';

const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true };

/** States that need a few clicks, shared by the documentation images and the visual baselines. */
export const INTERACTIONS: { name: string; file: string; use?: Record<string, unknown>; baseline?: boolean; run: (page: Page) => Promise<void> }[] = [
  {
    name: 'collapsed sidebar', file: 'interactions/sidebar_collapsed.png',
    run: async (page) => {
      await visit(page, '/');
      await page.getByRole('button', { name: 'Collapse sidebar' }).click();
      await page.mouse.move(700, 450);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
      await expect.poll(async () => (await page.getByRole('complementary').first().boundingBox())!.width).toBeLessThan(80);
    },
  },
  {
    name: 'mobile navigation', file: 'interactions/mobile_navigation.png', use: PHONE, baseline: true,
    run: async (page) => {
      await visit(page, '/');
      await page.getByRole('button', { name: /^More/ }).tap();
      await expect(page.getByRole('dialog', { name: 'More' })).toBeVisible();
    },
  },
  {
    name: 'command palette', file: 'interactions/command_palette.png',
    run: async (page) => {
      await visit(page, '/');
      await page.keyboard.press('Control+k');
      await page.getByRole('combobox', { name: /Search domains/ }).fill('home');
      await expect(page.getByRole('option', { name: /home\.example\.com/ }).first()).toBeVisible();
      await expect(page.getByRole('option', { name: /Home server/ }).first()).toBeVisible();
    },
  },
  {
    name: 'notification center', file: 'interactions/notification_center.png',
    run: async (page) => {
      await visit(page, '/');
      await page.getByRole('button', { name: /^Notifications,/ }).click();
      await expect(page.getByRole('dialog', { name: 'Notifications' })).toBeVisible();
    },
  },
  {
    name: 'create record', file: 'interactions/create_record.png', baseline: true,
    run: async (page) => {
      await visit(page, '/records?new=1');
      await page.getByLabel('Record name').fill('git');
      await page.getByRole('textbox', { name: 'IPv4 address' }).fill('198.51.100.20');
    },
  },
  {
    name: 'edit record', file: 'interactions/edit_record.png',
    run: async (page) => {
      await visit(page, '/records');
      await page.getByRole('button', { name: 'Edit vpn.example.com' }).click();
      await expect(page.getByRole('dialog', { name: 'Edit DNS record' })).toBeVisible();
    },
  },
  {
    name: 'create job', file: 'interactions/create_job.png',
    run: async (page) => {
      await visit(page, '/jobs?new=1&recordId=demo-record-10');
      await page.getByLabel('Job Name').fill('Mail server');
    },
  },
  {
    name: 'agent details', file: 'interactions/agent_details.png', baseline: true,
    run: (page) => visit(page, '/agents?agent=demo-agent-branch'),
  },
  {
    name: 'job history', file: 'interactions/job_history.png',
    run: (page) => visit(page, '/jobs?job=demo-job-1'),
  },
  {
    name: 'mobile filters', file: 'interactions/mobile_filters.png', use: PHONE,
    run: async (page) => {
      await visit(page, '/activity');
      await page.getByRole('button', { name: /^Filters/ }).tap();
      await expect(page.getByRole('dialog', { name: 'Filters' })).toBeVisible();
    },
  },
  {
    name: 'topology details', file: 'interactions/topology_details.png',
    run: async (page) => {
      await visit(page, '/');
      await page.getByRole('group', { name: 'Update path diagram' }).getByRole('button', { name: /^This server/ }).click();
      await expect(page.getByRole('dialog', { name: 'This server' })).toBeVisible();
    },
  },
  {
    name: 'Discord preview', file: 'interactions/discord_preview.png',
    run: async (page) => {
      await visit(page, '/notifications');
      await page.getByLabel('Event', { exact: true }).selectOption({ label: 'DNS update failed' });
      await expect(page.getByTestId('discord-preview')).toContainText('DNS Update Failed');
    },
  },
  {
    name: 'confirmation', file: 'interactions/confirm_dialog.png',
    run: async (page) => {
      await visit(page, '/jobs');
      await page.getByRole('article', { name: 'Media library' }).getByRole('button', { name: 'Delete Job' }).click();
      await expect(page.getByRole('dialog', { name: 'Delete this job?' })).toBeVisible();
    },
  },
  { name: 'empty dashboard', file: 'states/dashboard_empty.png', run: (page) => visit(page, URLS.empty) },
  { name: 'provider disconnected', file: 'states/provider_disconnected.png', run: (page) => visit(page, `${URLS.outage}/integrations`) },
  { name: 'outage dashboard', file: 'states/dashboard_outage.png', baseline: true, run: (page) => visit(page, URLS.outage) },
  { name: 'failed job', file: 'states/job_failed.png', run: (page) => visit(page, `${URLS.outage}/jobs?job=demo-job-1`) },
  {
    name: 'API error', file: 'states/api_error.png', use: { expectErrors: true },
    run: async (page) => {
      await page.route('**/api/jobs', (route) => route.fulfill({ status: 500, json: { error: 'The database is not available.' } }));
      await page.goto('/jobs');
      await expect(page.getByText('Could not load jobs')).toBeVisible({ timeout: 20_000 });
      await page.waitForLoadState('networkidle');
    },
  },
  {
    name: 'privacy mode', file: 'states/privacy_mode.png',
    run: async (page) => {
      await visit(page, '/');
      await page.getByRole('button', { name: 'Turn on privacy mode' }).click();
      await page.mouse.move(700, 110);
      await expect(page.getByRole('tooltip')).toHaveCount(0);
    },
  },
  { name: 'first setup', file: 'states/onboarding.png', run: (page) => visit(page, `${URLS.empty}/onboarding?step=connect`) },
];
