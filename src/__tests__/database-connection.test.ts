import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import prisma, { enableWal, getDatasourceUrl } from '../lib/prisma';

afterEach(() => vi.unstubAllEnvs());

describe('SQLite connection', () => {
  it.each([
    ['file:/app/data/pulsedns.db', '?connection_limit=1'],
    ['file:/app/data/pulsedns.db?connection_limit=9&socket_timeout=7', '?connection_limit=1&socket_timeout=7'],
    ['file:./nowhere/app.db?socket_timeout=7', '?socket_timeout=7&connection_limit=1'],
  ])('%s always uses one connection', (url, query) => {
    vi.stubEnv('DATABASE_URL', url);
    const result = getDatasourceUrl() as string;
    expect(result.slice(result.indexOf('?'))).toBe(query);
    expect(result.split('?')[0]).toMatch(/(pulsedns|app)\.db$/);
  });

  it('switches an existing database to WAL', async () => {
    await enableWal();
    expect(await prisma.$queryRawUnsafe('PRAGMA journal_mode')).toEqual([{ journal_mode: 'wal' }]);
  });

  it('recognises an existing database when the migrated URL has connection parameters', () => {
    const file = path.join(process.env.TEST_DB_DIR as string, 'with-params.db');
    fs.copyFileSync(path.join(process.env.TEST_DB_DIR as string, 'template.db'), file);
    const output = execFileSync('node', ['scripts/migrate.js'], {
      env: { ...process.env, DATABASE_URL: `file:${file}?connection_limit=1` },
      encoding: 'utf8',
    });
    expect(output).toContain(`Checking existing database file: ${file}\n`);
  });
});
