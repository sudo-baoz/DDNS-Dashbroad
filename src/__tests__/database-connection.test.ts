import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { createPrismaClient } from '../../scripts/prisma-client.cjs';
import prisma, { enableWal } from '../lib/prisma';

describe('SQLite connection', () => {
  it('opens the same file when the URL still has parameters of an older release', async () => {
    const again = createPrismaClient(`${process.env.DATABASE_URL}?connection_limit=1&socket_timeout=7`);
    await prisma.auditLog.create({ data: { action: 'x', description: 'same file' } });
    expect(await again.auditLog.count({ where: { description: 'same file' } })).toBe(1);
    await again.$disconnect();
  });

  it('a write of another request survives the rollback of an open transaction', async () => {
    let write: Promise<unknown> = Promise.resolve();
    const failing = prisma.$transaction(async (tx) => {
      await tx.auditLog.create({ data: { action: 'x', description: 'rolled back' } });
      write = prisma.auditLog.create({ data: { action: 'x', description: 'other request' } });
      write.catch(() => {});
      await new Promise((r) => setTimeout(r, 50));
      throw new Error('undo');
    });
    await expect(failing).rejects.toThrow('undo');
    await write;
    const saved = await prisma.auditLog.findMany({ where: { description: { in: ['rolled back', 'other request'] } } });
    expect(saved.map((l) => l.description)).toEqual(['other request']);
  });

  it('many transactions and single writes at once all succeed', async () => {
    const entry = (i: number) => ({ data: { action: 'parallel', description: String(i) } });
    await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        i % 2 ? prisma.auditLog.create(entry(i)) : prisma.$transaction(async (tx) => void (await tx.auditLog.create(entry(i))))
      )
    );
    expect(await prisma.auditLog.count({ where: { action: 'parallel' } })).toBe(60);
  });

  it('stores dates as milliseconds, like every earlier release', async () => {
    const createdAt = new Date('2026-01-02T03:04:05.678Z');
    const { id } = await prisma.auditLog.create({ data: { action: 'x', description: 'date', createdAt } });
    const [row] = await prisma.$queryRawUnsafe<any[]>(`SELECT typeof("createdAt") AS type, CAST("createdAt" AS TEXT) AS value FROM "AuditLog" WHERE id = '${id}'`);
    expect(row).toEqual({ type: 'integer', value: String(createdAt.getTime()) });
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
