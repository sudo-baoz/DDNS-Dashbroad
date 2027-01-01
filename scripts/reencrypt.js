/**
 * Re-encrypts the stored Cloudflare token and Discord webhook with the current ENCRYPTION_KEY.
 * Reads OLD_ENCRYPTION_KEY, and always tries the published example keys too. Values already on the
 * current key are left alone, and all changes are made in one transaction, so it can be run again.
 */
const crypto = require('node:crypto');
const fs = require('node:fs');
const { PrismaClient } = require('@prisma/client');
const { PUBLIC_KEYS, deriveKey, requireEncryptionKey } = require('./encryption-key.cjs');
const { sqliteFile } = require('./datasource-url.cjs');

// Without Docker, read the same .env files as the server. Variables that are already set win.
require('@next/env').loadEnvConfig(process.cwd(), false, { info() {}, error: console.error });

const TABLES = [
  { model: 'providerIntegration', label: 'provider', text: 'encryptedCredentials', iv: 'iv', tag: 'tag' },
  { model: 'notificationSetting', label: 'Discord webhook', text: 'encryptedWebhookUrl', iv: 'webhookIv', tag: 'webhookTag' },
];

function decrypt(text, iv, tag, key) {
  try {
    const decipher = crypto.createDecipheriv('aes-256-gcm', deriveKey(key), Buffer.from(iv, 'hex'));
    decipher.setAuthTag(Buffer.from(tag, 'hex'));
    return decipher.update(text, 'hex', 'utf8') + decipher.final('utf8');
  } catch {
    return null; // wrong key: the authentication tag does not match
  }
}

async function reencrypt() {
  const newKey = requireEncryptionKey();
  const oldKeys = [process.env.OLD_ENCRYPTION_KEY, ...PUBLIC_KEYS].filter(Boolean);
  const file = sqliteFile(process.env.DATABASE_URL || 'file:./prisma/pulsedns.db');
  if (!fs.existsSync(file)) throw new Error(`Database not found: ${file}`);
  console.log(`>>> [PulseDNS Re-encrypt] Database: ${file}`);

  const prisma = new PrismaClient({ datasources: { db: { url: `file:${file}?connection_limit=1` } } });
  try {
    const counts = await prisma.$transaction(async (tx) => {
      let changed = 0;
      let current = 0;
      for (const { model, label, text, iv, tag } of TABLES) {
        for (const row of await tx[model].findMany()) {
          if (!row[text] || !row[iv] || !row[tag]) continue;
          const decryptWith = (key) => decrypt(row[text], row[iv], row[tag], key);
          if (decryptWith(newKey) !== null) {
            current++;
            continue;
          }
          const plain = oldKeys.map(decryptWith).find((value) => value !== null);
          if (plain === undefined) {
            throw new Error(
              `The ${label} "${row.id}" cannot be decrypted with OLD_ENCRYPTION_KEY or ENCRYPTION_KEY. Nothing was changed.`
            );
          }
          const nonce = crypto.randomBytes(16);
          const cipher = crypto.createCipheriv('aes-256-gcm', deriveKey(newKey), nonce);
          const encrypted = cipher.update(plain, 'utf8', 'hex') + cipher.final('hex');
          await tx[model].update({
            where: { id: row.id },
            data: { [text]: encrypted, [iv]: nonce.toString('hex'), [tag]: cipher.getAuthTag().toString('hex') },
          });
          changed++;
        }
      }
      return { changed, current };
    });
    console.log(`>>> [PulseDNS Re-encrypt] Done: ${counts.changed} re-encrypted, ${counts.current} already on the current key.`);
  } finally {
    await prisma.$disconnect();
  }
}

reencrypt().catch((err) => {
  console.error('>>> [PulseDNS Re-encrypt] Failed:', err.message);
  process.exitCode = 1;
});
