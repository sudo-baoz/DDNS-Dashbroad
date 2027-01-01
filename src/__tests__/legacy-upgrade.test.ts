import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { PrismaClient } from '@prisma/client';
import { createPrismaClient } from '../../scripts/prisma-client.cjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/** Upgrades a database that the previous release created with its own migrations. */

// The previous release ended before this migration; later ones are left out as well
const FIRST_NEW_MIGRATION = '20261225000000_agent_dual_stack_and_reconcile';
let dir: string;
let url: string;
let db: PrismaClient;
let before: Record<string, any[]>;

const TABLES = ['RemoteAgent', 'DdnsJob', 'DnsRecord', 'DdnsExecution', 'IpHistory', 'NotificationDelivery'];
const dump = async () =>
  Object.fromEntries(
    await Promise.all(
      TABLES.map(async (t) => [t, await db.$queryRawUnsafe(`SELECT * FROM "${t}" ORDER BY id`)] as const)
    )
  ) as Record<string, any[]>;
const migrate = () =>
  execFileSync('node', ['scripts/migrate.js'], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' });

const AGENTS: [string, string | null, string | null, string | null][] = [
  // legacy value, expected IPv4, expected IPv6
  ['v4', '192.0.2.10', '192.0.2.10', null],
  ['v6', '2001:db8::10', null, '2001:db8::10'],
  ['v6-full', '2001:DB8:0:0:0:0:0:10', null, '2001:DB8:0:0:0:0:0:10'],
  ['padded', ' 192.0.2.11 ', '192.0.2.11', null],
  ['null', null, null, null],
  ['empty', '', null, null],
  ['text', 'unknown', null, null],
  ['quoted', '1.2."3.4', null, null],
  ['octet', '999.1.1.1', null, null],
  ['five-parts', '1.2.3.4.5', null, null],
  ['empty-part', '1..2.3', null, null],
];

beforeAll(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pulsedns-upgrade-'));
  url = `file:${path.join(dir, 'app.db')}`;

  // Previous schema: the same migrations directory without the new entry
  const oldPrisma = path.join(dir, 'prisma');
  fs.cpSync('prisma/migrations', path.join(oldPrisma, 'migrations'), {
    recursive: true,
    filter: (src) => !(path.basename(src) >= FIRST_NEW_MIGRATION && /^\d{14}_/.test(path.basename(src))),
  });
  fs.copyFileSync('prisma/schema.prisma', path.join(oldPrisma, 'schema.prisma'));
  execFileSync(
    'node',
    ['node_modules/prisma/build/index.js', 'migrate', 'deploy', '--schema', path.join(oldPrisma, 'schema.prisma')],
    { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' }
  );

  db = createPrismaClient(url);
  const seen = 1750000000000;
  for (const [id, ip] of AGENTS) {
    await db.$executeRaw`INSERT INTO "RemoteAgent" (id, name, tokenHash, lastReportedIp, lastSeenAt, updatedAt)
      VALUES (${id}, ${id}, ${`hash-${id}`}, ${ip}, ${seen}, ${seen})`;
  }
  await db.$executeRawUnsafe(`INSERT INTO "ProviderIntegration" (id, provider, name, encryptedCredentials, iv, tag, updatedAt)
    VALUES ('p', 'cloudflare', 'CF', 'x', 'x', 'x', ${seen})`);
  await db.$executeRawUnsafe(`INSERT INTO "DnsZone" (id, providerId, zoneIdentifier, name, updatedAt)
    VALUES ('z', 'p', 'z', 'example.com', ${seen})`);
  for (const [id, type, agent, version] of [['r4', 'A', 'v4', 'IPv4'], ['r6', 'AAAA', 'v6', 'IPv6']]) {
    await db.$executeRaw`INSERT INTO "DnsRecord" (id, providerId, zoneId, recordIdentifier, name, type, content, isManaged, updatedAt)
      VALUES (${id}, 'p', 'z', ${id}, ${id}, ${type}, 'old', 1, ${seen})`;
    await db.$executeRaw`INSERT INTO "DdnsJob" (id, name, recordId, ipVersion, sourceMode, remoteAgentId, enabled, updatedAt)
      VALUES (${`job-${id}`}, ${id}, ${id}, ${version}, 'REMOTE_AGENT', ${agent}, 1, ${seen})`;
    await db.$executeRaw`INSERT INTO "DdnsExecution" (id, jobId, detectedIp, status) VALUES (${id}, ${`job-${id}`}, 'old', 'SUCCESS')`;
    await db.$executeRaw`INSERT INTO "IpHistory" (id, recordId, newIp, source) VALUES (${id}, ${id}, 'old', 'REMOTE_AGENT')`;
  }
  await db.$executeRawUnsafe(`INSERT INTO "NotificationDelivery" (id, eventType, title, description, payloadJson, status, updatedAt)
    VALUES ('n', 'SYSTEM_STARTUP', 't', 'd', '{}', 'PENDING', ${seen})`);
  before = await dump();
  await db.$disconnect();
  migrate();
  db = createPrismaClient(url); // the old connection cached the old columns
});

afterAll(async () => {
  await db.$disconnect();
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

describe('DB-14/18: upgrading an existing database', () => {
  it.each(AGENTS)('agent "%s" with legacy value %j maps to IPv4 %j and IPv6 %j', async (id, _ip, ipv4, ipv6) => {
    const agent = await db.remoteAgent.findUniqueOrThrow({ where: { id } });
    expect(agent).toMatchObject({ lastReportedIPv4: ipv4, lastReportedIPv6: ipv6 });
    expect(agent.lastReportedIPv4At).toEqual(ipv4 ? agent.lastSeenAt : null);
    expect(agent.lastReportedIPv6At).toEqual(ipv6 ? agent.lastSeenAt : null);
  });

  it('keeps every existing row and value, including the legacy address', async () => {
    const after = await dump();
    for (const table of TABLES) {
      expect(after[table]).toHaveLength(before[table].length);
      before[table].forEach((row, i) => expect(after[table][i]).toMatchObject(row));
    }
  });

  it('leaves foreign keys and indexes intact', async () => {
    expect(await db.$queryRawUnsafe('PRAGMA foreign_key_check')).toEqual([]);
    expect(await db.$queryRawUnsafe('PRAGMA integrity_check')).toEqual([{ integrity_check: 'ok' }]);
    const indexes: any[] = await db.$queryRawUnsafe(`SELECT name FROM sqlite_master WHERE type = 'index'`);
    expect(indexes.map((i) => i.name)).toEqual(
      expect.arrayContaining(['RemoteAgent_tokenHash_key', 'NotificationDelivery_idempotencyKey_key'])
    );
  });

  it('DB-16/17: running the migration again changes nothing', async () => {
    const once = await dump();
    migrate();
    expect(await dump()).toEqual(once);
  });

  it('DB-15: the migrations produce exactly the schema in schema.prisma', () => {
    const cli = (args: string[]) =>
      execFileSync('node', ['node_modules/prisma/build/index.js', ...args], { env: { ...process.env, DATABASE_URL: url }, stdio: 'pipe' }).toString();
    const diff = cli(['migrate', 'diff', '--from-config-datasource', '--to-schema', 'prisma/schema.prisma', '--script']);
    // Tables archived from the old login system are outside the schema
    expect(diff.replace(/^--.*$/gm, '').trim()).toBe('');
  });
});
