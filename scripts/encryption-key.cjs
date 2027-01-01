// Shared by the server (src/lib/crypto.ts) and scripts/reencrypt.js, which the Docker image runs without src/
const crypto = require('node:crypto');

// Keys that were published in the source code or the documentation
const PUBLIC_KEYS = [
  'default-fallback-pulsedns-secret-key-32b',
  'replace-with-64-char-hex-key-generate-via-openssl-rand-hex-32',
  'your-generated-64-character-hex-encryption-key',
];

/** @param {string} key */
function deriveKey(key) {
  // If hex 64 chars (32 bytes), parse hex; otherwise derive 32-byte key with SHA-256
  if (/^[0-9a-fA-F]{64}$/.test(key)) return Buffer.from(key, 'hex');
  return crypto.createHash('sha256').update(key).digest();
}

/** Return ENCRYPTION_KEY, or throw when it does not protect anything. */
function requireEncryptionKey() {
  const key = process.env.ENCRYPTION_KEY || '';
  // `docker run --env-file` keeps the quotes around a value
  const bare = key.trim().replace(/^(["'])(.*)\1$/, '$2').trim();
  const problem = !bare
    ? 'is not set'
    : PUBLIC_KEYS.includes(bare)
      ? 'is a published example value'
      : bare.length < 32
        ? 'is shorter than 32 characters'
        : null;
  if (problem) {
    throw new Error(
      `ENCRYPTION_KEY ${problem}. Generate one with "openssl rand -hex 32". ` +
        'If this installation already stores credentials, follow "Replace the encryption key" in docs/DATABASE-UPGRADE.md.'
    );
  }
  return key;
}

module.exports = { PUBLIC_KEYS, deriveKey, requireEncryptionKey };
