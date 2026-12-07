import { describe, expect, it } from "bun:test";
import { createHmac, generateKeyPairSync } from "node:crypto";
import { createGitHubAppJwt } from "../src/lib/github/app-auth";
import { verifyGitHubWebhookSignature } from "../src/lib/github/webhook-verify";

describe("GitHub App JWT & HMAC-SHA256 webhook verification", () => {
  it("validates authentic X-Hub-Signature-256 and rejects invalid signatures", () => {
    const secret = "super-secret-webhook-key";
    const body = JSON.stringify({ action: "closed", pull_request: { merged: true } });
    const validSig =
      "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

    expect(verifyGitHubWebhookSignature(body, validSig, secret)).toBe(true);
    expect(verifyGitHubWebhookSignature(body + " ", validSig, secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, "sha256=deadbeef", secret)).toBe(false);
    expect(verifyGitHubWebhookSignature(body, null, secret)).toBe(false);
  });

  it("mints RS256 GitHub App JWT with expected claims", () => {
    const { privateKey } = generateKeyPairSync("rsa", {
      modulusLength: 2048,
      privateKeyEncoding: { type: "pkcs8", format: "pem" },
      publicKeyEncoding: { type: "spki", format: "pem" },
    });
    const jwt = createGitHubAppJwt("12345", privateKey);
    const parts = jwt.split(".");
    expect(parts.length).toBe(3);
    const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
    const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
    expect(header.alg).toBe("RS256");
    expect(payload.iss).toBe("12345");
    expect(payload.exp - payload.iat).toBe(600);
  });
});
