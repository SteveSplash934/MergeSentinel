import { createSign } from "node:crypto";
import { fetchWithTimeout } from "@/lib/api/http";
import { Errors } from "@/lib/api/errors";
import { requireEnvVar } from "@/lib/env";

function normalizePrivateKey(raw: string): string {
  return raw.replace(/\\n/g, "\n").trim();
}

function base64UrlEncode(input: string | Buffer): string {
  return Buffer.from(input).toString("base64url");
}

/**
 * Mints a short-lived RS256 JWT for GitHub App authentication (max 10 min).
 */
export function createGitHubAppJwt(
  appIdOverride?: string,
  privateKeyOverride?: string,
): string {
  const appId = appIdOverride ?? requireEnvVar("GITHUB_APP_ID");
  const privateKey = normalizePrivateKey(
    privateKeyOverride ?? requireEnvVar("GITHUB_APP_PRIVATE_KEY"),
  );

  const now = Math.floor(Date.now() / 1000);
  const header = base64UrlEncode(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const payload = base64UrlEncode(
    JSON.stringify({
      iat: now - 60,
      exp: now + 9 * 60,
      iss: appId,
    }),
  );

  const unsigned = `${header}.${payload}`;
  const signer = createSign("RSA-SHA256");
  signer.update(unsigned);
  signer.end();
  const signature = signer.sign(privateKey).toString("base64url");
  return `${unsigned}.${signature}`;
}

/**
 * Mints an ephemeral GitHub App installation access token on demand (ADR-010).
 * Never persists installation tokens to the database.
 */
export async function mintInstallationToken(
  githubInstallationId: number,
): Promise<string> {
  const jwt = createGitHubAppJwt();
  const res = await fetchWithTimeout(
    `https://api.github.com/app/installations/${githubInstallationId}/access_tokens`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${jwt}`,
        Accept: "application/vnd.github+json",
        "X-GitHub-Api-Version": "2022-11-28",
        "User-Agent": "MergeSentinel",
      },
    },
    10_000,
  );

  if (!res.ok) {
    throw Errors.serviceUnavailable(
      "Unable to mint GitHub installation access token.",
    );
  }

  const data = (await res.json()) as { token?: string };
  if (!data.token) {
    throw Errors.serviceUnavailable(
      "GitHub did not return an installation access token.",
    );
  }
  return data.token;
}
