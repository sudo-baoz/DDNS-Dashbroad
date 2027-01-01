import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../scripts/prisma-client.cjs';

const globalForPrisma = global as unknown as { prisma: PrismaClient };

export const prisma =
  globalForPrisma.prisma ||
  createPrismaClient(process.env.DATABASE_URL || 'file:./prisma/pulsedns.db', {
    log: process.env.NODE_ENV === 'development' ? ['warn', 'error'] : ['error'],
  });

// Also in production: Next.js bundles the scheduler and the API routes separately, and each would
// otherwise open its own connection
globalForPrisma.prisma = prisma;

/** Let other processes, such as a backup, read while the server writes. The mode is stored in the file. */
export async function enableWal() {
  try {
    const [row] = await prisma.$queryRawUnsafe<{ journal_mode: string }[]>('PRAGMA journal_mode = WAL');
    if (row?.journal_mode !== 'wal') throw new Error(`journal mode is still ${row?.journal_mode}`);
  } catch (err) {
    console.warn('[PulseDNS] Could not switch SQLite to WAL; continuing without it:', err);
  }
}

export default prisma;
