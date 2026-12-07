import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { ConfigurationError, requireEnvVar } from "@/lib/env";

const ALGORITHM = "aes-256-gcm";
const IV_LENGTH = 12;
const AUTH_TAG_LENGTH = 16;

export function parseEncryptionKey(rawKey?: string): Buffer {
  const keyText = (rawKey ?? requireEnvVar("ENCRYPTION_KEY")).trim();

  if (/^[0-9a-fA-F]{64}$/.test(keyText)) {
    return Buffer.from(keyText, "hex");
  }

  const base64Buf = Buffer.from(keyText, "base64");
  if (base64Buf.length === 32) {
    return base64Buf;
  }

  throw new ConfigurationError(
    "ENCRYPTION_KEY must be a 32-byte key encoded as 64 hex characters or base64.",
  );
}

/**
 * Encrypts sensitive OAuth tokens at rest using AES-256-GCM (ADR-010).
 * Output format: `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`
 */
export function encryptSecret(plaintext: string, rawKey?: string): string {
  const key = parseEncryptionKey(rawKey);
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  const encrypted = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `v1:${iv.toString("base64url")}:${authTag.toString("base64url")}:${encrypted.toString("base64url")}`;
}

export function decryptSecret(payload: string, rawKey?: string): string {
  const parts = payload.split(":");
  if (parts.length !== 4 || parts[0] !== "v1") {
    throw new Error("Invalid encrypted secret envelope.");
  }
  const key = parseEncryptionKey(rawKey);
  const iv = Buffer.from(parts[1], "base64url");
  const authTag = Buffer.from(parts[2], "base64url");
  const ciphertext = Buffer.from(parts[3], "base64url");

  const decipher = createDecipheriv(ALGORITHM, key, iv, {
    authTagLength: AUTH_TAG_LENGTH,
  });
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}
