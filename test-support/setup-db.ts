import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { afterAll } from 'vitest';

const dir = process.env.TEST_DB_DIR as string;
const file = path.join(dir, `${randomUUID()}.db`);
fs.copyFileSync(path.join(dir, 'template.db'), file);

// Always override: tests must never touch a developer's database or key
process.env.DATABASE_URL = `file:${file}`;
process.env.ENCRYPTION_KEY = '0123456789abcdef'.repeat(4);
process.env.ADMIN_PASSWORD = 'correct horse battery';
process.env.ENABLE_WORKER = 'false';
// Like a small home server. With a thread per core, big machines hide SQLite lock contention
process.env.TOKIO_WORKER_THREADS = '2';

afterAll(async () => {
  const { default: prisma } = await import('../src/lib/prisma');
  await prisma.$disconnect();
});
