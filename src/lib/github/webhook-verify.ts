import { createHmac, timingSafeEqual } from "node:crypto";
import { requireEnvVar } from "@/lib/env";

/**
 * Verifies GitHub X-Hub-Signature-256 HMAC-SHA256 over raw request bytes.
 * Uses constant-time comparison to prevent timing side channels.
 */
export function verifyGitHubWebhookSignature(
  rawBody: Buffer | string,
  signatureHeader: string | null,
  secretOverride?: string,
): boolean {
  if (!signatureHeader || !signatureHeader.startsWith("sha256=")) {
    return false;
  }

  const secret = secretOverride ?? requireEnvVar("GITHUB_WEBHOOK_SECRET");
  const expectedHex = createHmac("sha256", secret)
    .update(rawBody)
    .digest("hex");
  const expected = Buffer.from(`sha256=${expectedHex}`, "utf8");
  const provided = Buffer.from(signatureHeader.trim(), "utf8");

  if (expected.length !== provided.length) {
    return false;
  }

  return timingSafeEqual(expected, provided);
}
