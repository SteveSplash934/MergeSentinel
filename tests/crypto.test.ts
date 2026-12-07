import { describe, expect, it } from "bun:test";
import { randomBytes } from "node:crypto";
import { decryptSecret, encryptSecret } from "../src/lib/crypto/aes";
import { ConfigurationError } from "../src/lib/env";

describe("AES-256-GCM encryption & fail-fast configuration", () => {
  it("encrypts and decrypts OAuth tokens round-trip", () => {
    const key = randomBytes(32).toString("hex");
    const secret = "gho_testToken1234567890";
    const encrypted = encryptSecret(secret, key);
    expect(encrypted.startsWith("v1:")).toBe(true);
    expect(encrypted).not.toContain(secret);
    expect(decryptSecret(encrypted, key)).toBe(secret);
  });

  it("rejects tampered ciphertext", () => {
    const key = randomBytes(32).toString("hex");
    const encrypted = encryptSecret("sensitive-token", key);
    const parts = encrypted.split(":");
    parts[3] = Buffer.from("tampered").toString("base64url");
    expect(() => decryptSecret(parts.join(":"), key)).toThrow();
  });

  it("fails fast on invalid ENCRYPTION_KEY length without silent fallback", () => {
    expect(() => encryptSecret("abc", "short-key")).toThrow(ConfigurationError);
  });
});
