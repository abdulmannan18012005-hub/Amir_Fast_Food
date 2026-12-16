#!/usr/bin/env node
/**
 * Amir Fast Food — Authenticated AES-256-GCM Backup Encryption / Decryption Tool
 *
 * Uses ONLY Node.js built-in `node:crypto` (zero npm dependencies, identical on
 * Ubuntu 24.04 x86-64 and Windows 11 x64):
 *   - Key derivation: scryptSync(passphrase, 16-byte random salt, 32 bytes, N=32768, r=8, p=1)
 *   - Cipher:         AES-256-GCM (authenticated encryption with 12-byte random IV & 16-byte auth tag)
 *   - Binary format:  [MAGIC 8B "AFFGCM01"][SALT 16B][IV 12B][AUTH_TAG 16B][CIPHERTEXT ...]
 *
 * Passphrase is read strictly from environment variable `BACKUP_ENCRYPTION_PASSPHRASE`
 * (NEVER passed on the command line / process argv).
 *
 * Usage:
 *   node backup-crypto.mjs encrypt <inputFile> <outputFile.gcm>
 *   node backup-crypto.mjs decrypt <inputFile.gcm> <outputFile>
 */
import crypto from 'node:crypto';
import fs from 'node:fs';

const MAGIC = Buffer.from('AFFGCM01', 'ascii');
const SALT_LEN = 16;
const IV_LEN = 12;
const TAG_LEN = 16;
const HEADER_LEN = MAGIC.length + SALT_LEN + IV_LEN + TAG_LEN;
const SCRYPT_OPTS = { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 };

const [mode, inputPath, outputPath] = process.argv.slice(2);
if (!['encrypt', 'decrypt'].includes(mode) || !inputPath || !outputPath) {
  console.error('Usage: node backup-crypto.mjs <encrypt|decrypt> <inputFile> <outputFile>');
  process.exit(1);
}

const passphrase = String(process.env.BACKUP_ENCRYPTION_PASSPHRASE || '').trim();
if (passphrase.length < 12) {
  console.error('ERROR: BACKUP_ENCRYPTION_PASSPHRASE env var must be set and at least 12 characters long.');
  process.exit(1);
}

if (mode === 'encrypt') {
  const plaintext = fs.readFileSync(inputPath);
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_OPTS);

  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.concat([MAGIC, salt, iv]));
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();

  const out = Buffer.concat([MAGIC, salt, iv, authTag, ciphertext]);
  fs.writeFileSync(outputPath, out, { mode: 0o600 });
  console.log(`Encrypted ${inputPath} -> ${outputPath} (${out.length} bytes, AES-256-GCM authenticated)`);
} else {
  const data = fs.readFileSync(inputPath);
  if (data.length < HEADER_LEN) {
    console.error('ERROR: Encrypted file is truncated or invalid.');
    process.exit(1);
  }
  const magic = data.subarray(0, MAGIC.length);
  if (!magic.equals(MAGIC)) {
    console.error('ERROR: Invalid file header (not an AFFGCM01 AES-256-GCM archive).');
    process.exit(1);
  }
  let offset = MAGIC.length;
  const salt = data.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;
  const iv = data.subarray(offset, offset + IV_LEN);
  offset += IV_LEN;
  const authTag = data.subarray(offset, offset + TAG_LEN);
  offset += TAG_LEN;
  const ciphertext = data.subarray(offset);

  const key = crypto.scryptSync(passphrase, salt, 32, SCRYPT_OPTS);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAAD(Buffer.concat([MAGIC, salt, iv]));
  decipher.setAuthTag(authTag);

  let plaintext;
  try {
    plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()]);
  } catch {
    console.error('ERROR: AES-256-GCM authentication FAILED (wrong passphrase or corrupted/tampered archive).');
    process.exit(1);
  }

  fs.writeFileSync(outputPath, plaintext, { mode: 0o600 });
  console.log(`Decrypted & verified ${inputPath} -> ${outputPath} (${plaintext.length} bytes, GCM auth tag valid)`);
}
