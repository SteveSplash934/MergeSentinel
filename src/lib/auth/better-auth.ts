import { betterAuth } from "better-auth";
import { nextCookies } from "better-auth/next-js";
import { getPgPool } from "@/lib/db/client";
import { requireEnvVar } from "@/lib/env";

function createAuth() {
  const secret = requireEnvVar("BETTER_AUTH_SECRET");
  const baseURL = requireEnvVar("BETTER_AUTH_URL");
  const appUrl = requireEnvVar("NEXT_PUBLIC_APP_URL");
  const githubClientId = requireEnvVar("GITHUB_CLIENT_ID");
  const githubClientSecret = requireEnvVar("GITHUB_CLIENT_SECRET");

  const trustedOrigins = new Set<string>([baseURL, appUrl]);
  if (process.env.VERCEL_URL) {
    trustedOrigins.add(`https://${process.env.VERCEL_URL}`);
  }
  if (process.env.VERCEL_PROJECT_PRODUCTION_URL) {
    trustedOrigins.add(`https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}`);
  }

  return betterAuth({
    database: getPgPool(),
    secret,
    baseURL,
    trustedOrigins: [...trustedOrigins],
    socialProviders: {
      github: {
        clientId: githubClientId,
        clientSecret: githubClientSecret,
        scope: ["read:user", "user:email"],
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    plugins: [nextCookies()],
  });
}

let authInstance: ReturnType<typeof createAuth> | null = null;

/**
 * Initializes Better Auth with fail-fast environment checks.
 * Never falls back to placeholder client IDs or secrets.
 */
export function getAuth() {
  if (!authInstance) {
    authInstance = createAuth();
  }
  return authInstance;
}
