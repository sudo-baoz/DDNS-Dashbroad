import crypto from 'node:crypto';
import { deriveKey, requireEncryptionKey } from '../../scripts/encryption-key.cjs';

const ALGORITHM = 'aes-256-gcm';

export interface EncryptedData {
  encrypted: string; // hex
  iv: string;        // hex
  tag: string;       // hex
}

/**
 * Encrypt a plaintext string using AES-256-GCM.
 */
export function encryptText(plainText: string): EncryptedData {
  const key = deriveKey(requireEncryptionKey());
  const iv = crypto.randomBytes(16);
  const cipher = crypto.createCipheriv(ALGORITHM, key, iv);

  let encrypted = cipher.update(plainText, 'utf8', 'hex');
  encrypted += cipher.final('hex');

  const tag = cipher.getAuthTag().toString('hex');

  return {
    encrypted,
    iv: iv.toString('hex'),
    tag,
  };
}

/**
 * Decrypt AES-256-GCM encrypted data.
 */
export function decryptText(encrypted: string, iv: string, tag: string): string {
  const key = deriveKey(requireEncryptionKey());
  const decipher = crypto.createDecipheriv(ALGORITHM, key, Buffer.from(iv, 'hex'));
  decipher.setAuthTag(Buffer.from(tag, 'hex'));

  let decrypted = decipher.update(encrypted, 'hex', 'utf8');
  decrypted += decipher.final('utf8');

  return decrypted;
}

/**
 * Hash a token using SHA-256 for secure storage (e.g. Remote Agent Tokens).
 */
export function hashToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

/**
 * Generate a cryptographically secure random token.
 */
export function generateRandomToken(bytes: number = 32): string {
  return crypto.randomBytes(bytes).toString('hex');
}
