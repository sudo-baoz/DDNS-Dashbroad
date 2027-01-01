import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { register } from '../instrumentation';
import { decryptText, encryptText } from '../lib/crypto';
import prisma from '../lib/prisma';

const DEFAULT_KEY = 'default-fallback-pulsedns-secret-key-32b';
const SAMPLE_KEY = 'replace-with-64-char-hex-key-generate-via-openssl-rand-hex-32';
const NEW_KEY = process.env.ENCRYPTION_KEY as string;
const SECRET = JSON.stringify({ apiToken: 'cf-test-token' });
const WEBHOOK = 'https://discord.com/api/webhooks/1/test';

afterEach(() => vi.unstubAllEnvs());

describe('ENCRYPTION_KEY validation', () => {
  it.each([
    ['missing', undefined],
    ['empty', ''],
    ['blank', ' '.repeat(40)],
    ['31 characters', 'k'.repeat(31)],
    ['the old built-in key', DEFAULT_KEY],
    ['the .env.example value', SAMPLE_KEY],
    ['the .env.example value with the quotes docker --env-file keeps', `"${SAMPLE_KEY}"`],
    ['the value from the old README', 'your-generated-64-character-hex-encryption-key'],
  ])('refuses a key that is %s', (_label, key) => {
    vi.stubEnv('ENCRYPTION_KEY', key);
    expect(() => encryptText('x')).toThrow(/ENCRYPTION_KEY/);
  });

  it('refuses the value that .env.example really contains', () => {
    const value = fs.readFileSync('.env.example', 'utf8').match(/^ENCRYPTION_KEY="(.*)"/m)?.[1];
    vi.stubEnv('ENCRYPTION_KEY', value);
    expect(() => encryptText('x')).toThrow(/ENCRYPTION_KEY/);
  });

  it('accepts hex and passphrase keys of at least 32 characters', () => {
    for (const key of [NEW_KEY, 'k'.repeat(32)]) {
      vi.stubEnv('ENCRYPTION_KEY', key);
      const { encrypted, iv, tag } = encryptText('x');
      expect(decryptText(encrypted, iv, tag)).toBe('x');
    }
  });
});

describe('server startup', () => {
  async function exitCode(key: string, password = 'correct horse battery') {
    vi.stubEnv('NEXT_RUNTIME', 'nodejs');
    vi.stubEnv('ENCRYPTION_KEY', key);
    vi.stubEnv('ADMIN_PASSWORD', password);
    const exit = vi.spyOn(process, 'exit').mockImplementation((code) => {
      throw new Error(`exit ${code}`);
    });
    const log = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      return await register().then(() => 'started', (err) => err.message);
    } finally {
      exit.mockRestore();
      log.mockRestore();
    }
  }

  it('stops the process for an unsafe key and starts with a good one', async () => {
    expect(await exitCode('')).toBe('exit 1');
    expect(await exitCode(DEFAULT_KEY)).toBe('exit 1');
    expect(await exitCode(NEW_KEY)).toBe('started');
  });

  it.each(['', ' '.repeat(20), 'elevenchars'])('stops the process for the admin password "%s"', async (password) => {
    expect(await exitCode(NEW_KEY, password)).toBe('exit 1');
  });
});

describe('scripts/reencrypt.js', () => {
  // The previous release's encryption, which accepted any key
  function oldEncrypt(text: string, key: string) {
    const bytes = /^[0-9a-f]{64}$/i.test(key) ? Buffer.from(key, 'hex') : crypto.createHash('sha256').update(key).digest();
    const iv = crypto.randomBytes(16);
    const cipher = crypto.createCipheriv('aes-256-gcm', bytes, iv);
    const encrypted = cipher.update(text, 'utf8', 'hex') + cipher.final('hex');
    return { encrypted, iv: iv.toString('hex'), tag: cipher.getAuthTag().toString('hex') };
  }
  async function seed(providerKey: string, webhookKey = providerKey) {
    const p = oldEncrypt(SECRET, providerKey);
    const w = oldEncrypt(WEBHOOK, webhookKey);
    await prisma.providerIntegration.create({
      data: { id: 'p', provider: 'cloudflare', name: 'CF', encryptedCredentials: p.encrypted, iv: p.iv, tag: p.tag },
    });
    await prisma.notificationSetting.create({
      data: { id: 'default', encryptedWebhookUrl: w.encrypted, webhookIv: w.iv, webhookTag: w.tag },
    });
  }
  const stored = async () => ({
    p: await prisma.providerIntegration.findUniqueOrThrow({ where: { id: 'p' } }),
    w: await prisma.notificationSetting.findUniqueOrThrow({ where: { id: 'default' } }),
  });
  async function expectReadable() {
    const { p, w } = await stored();
    expect(decryptText(p.encryptedCredentials, p.iv, p.tag)).toBe(SECRET);
    expect(decryptText(w.encryptedWebhookUrl!, w.webhookIv!, w.webhookTag!)).toBe(WEBHOOK);
  }
  function run(env: Record<string, string> = {}) {
    const { status, stdout, stderr } = spawnSync('node', ['scripts/reencrypt.js'], {
      env: { ...process.env, OLD_ENCRYPTION_KEY: '', ...env } as NodeJS.ProcessEnv,
      encoding: 'utf8',
    });
    const output = stdout + stderr;
    for (const secret of ['cf-test-token', WEBHOOK, NEW_KEY, env.OLD_ENCRYPTION_KEY]) {
      if (secret) expect(output).not.toContain(secret);
    }
    return { status, output };
  }

  beforeEach(async () => {
    await prisma.providerIntegration.deleteMany();
    await prisma.notificationSetting.deleteMany();
  });

  it.each([
    ['the built-in key, found without being named', DEFAULT_KEY, ''],
    ['the sample key, found without being named', SAMPLE_KEY, ''],
    ['the built-in key', DEFAULT_KEY, DEFAULT_KEY],
    ['a short key', 'short-old-key', 'short-old-key'],
    ['a hex key', 'ab'.repeat(32), 'ab'.repeat(32)],
  ])('moves data from %s, and a second run changes nothing', async (_label, key, named) => {
    await seed(key);
    expect(run({ OLD_ENCRYPTION_KEY: named }).status).toBe(0);
    await expectReadable();
    const once = await stored();
    expect(run({ OLD_ENCRYPTION_KEY: named }).status).toBe(0);
    expect(await stored()).toEqual(once);
  });

  it('finishes a database that is already partly on the new key', async () => {
    await seed('short-old-key', NEW_KEY);
    expect(run({ OLD_ENCRYPTION_KEY: 'short-old-key' }).status).toBe(0);
    await expectReadable();
  });

  it('writes nothing and fails when one value cannot be decrypted', async () => {
    await seed('short-old-key', 'another key');
    const before = await stored();
    expect(run({ OLD_ENCRYPTION_KEY: 'short-old-key' }).status).toBe(1);
    expect(await stored()).toEqual(before);
  });

  it('refuses an unsafe new key', async () => {
    await seed('short-old-key');
    const before = await stored();
    expect(run({ OLD_ENCRYPTION_KEY: 'short-old-key', ENCRYPTION_KEY: 'k' }).status).toBe(1);
    expect(await stored()).toEqual(before);
  });

  it('works without a webhook or any provider, and fails on a missing database', () => {
    expect(run().status).toBe(0);
    const missing = path.join(process.env.TEST_DB_DIR as string, 'missing.db');
    expect(run({ DATABASE_URL: `file:${missing}` }).status).toBe(1);
    expect(fs.existsSync(missing)).toBe(false);
  });
});
