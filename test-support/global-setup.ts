import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/** Build one migrated SQLite database; setup-db.ts gives every test file its own copy. */
export default function setup() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsedns-vitest-'));
  const template = path.join(dir, 'template.db');
  execFileSync('node', ['scripts/migrate.js'], {
    env: { ...process.env, DATABASE_URL: `file:${template}` },
    stdio: 'pipe',
  });
  process.env.TEST_DB_DIR = dir;

  return () => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
