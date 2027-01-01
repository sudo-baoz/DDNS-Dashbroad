import { PrismaClient } from '@prisma/client';
import { sqliteFile } from '../../scripts/datasource-url.cjs';

/** DATABASE_URL with an absolute path and one connection, whatever the installation's .env says. */
export function getDatasourceUrl(): string | undefined {
  const url = process.env.DATABASE_URL;
  if (!url || !url.startsWith('file:')) return url;

  const params = new URLSearchParams(url.split('?')[1]);
  // SQLite has one writer. With more connections, transactions waiting for its lock can occupy every
  // engine thread, so the one holding the lock never finishes and all of them time out.
  params.set('connection_limit', '1');
  return `file:${sqliteFile(url)}?${params}`;
}

const globalForPrisma = global as unknown as { prisma: PrismaClient };

const datasourceUrl = getDatasourceUrl();

export const prisma =
  globalForPrisma.prisma ||
  new PrismaClient({
    datasources: datasourceUrl ? { db: { url: datasourceUrl } } : undefined,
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
