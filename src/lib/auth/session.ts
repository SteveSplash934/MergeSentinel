import { headers } from "next/headers";
import { Errors } from "@/lib/api/errors";
import { getPgPool } from "@/lib/db/client";
import { getAuth } from "./better-auth";

export interface AuthenticatedSession {
  user: {
    id: string;
    email: string;
    name: string;
    image?: string | null;
  };
  session: {
    id: string;
    createdAt: Date;
    expiresAt: Date;
  };
}

export async function getOptionalSession(
  req?: Request,
): Promise<AuthenticatedSession | null> {
  const hdrs = req ? req.headers : await headers();
  const result = await getAuth().api.getSession({ headers: hdrs });
  if (!result || !result.user || !result.session) {
    return null;
  }
  return {
    user: {
      id: result.user.id,
      email: result.user.email,
      name: result.user.name,
      image: result.user.image,
    },
    session: {
      id: result.session.id,
      createdAt: new Date(result.session.createdAt),
      expiresAt: new Date(result.session.expiresAt),
    },
  };
}

export async function requireAuthSession(
  req?: Request,
): Promise<AuthenticatedSession> {
  const session = await getOptionalSession(req);
  if (!session) {
    throw Errors.unauthorized("Sign in to access this resource.");
  }
  return session;
}

/**
 * Enforces recent authentication for destructive operations such as account deletion (ADR-011).
 */
export async function requireFreshSession(
  req: Request,
  maxAgeMinutes = 15,
): Promise<AuthenticatedSession> {
  const authSession = await requireAuthSession(req);
  const ageMs = Date.now() - authSession.session.createdAt.getTime();
  if (ageMs > maxAgeMinutes * 60_000) {
    throw Errors.forbidden(
      "Fresh authentication is required. Please sign out and sign back in before deleting your account.",
    );
  }
  return authSession;
}

/**
 * Retrieves the authenticated user's GitHub OAuth access token for ownership verification.
 */
export async function getUserGitHubAccessToken(
  userId: string,
): Promise<string | null> {
  const pool = getPgPool();
  const { rows } = await pool.query<{ accessToken: string | null }>(
    `SELECT "accessToken"
     FROM public."account"
     WHERE "userId" = $1
       AND "providerId" = 'github'
     ORDER BY "updatedAt" DESC
     LIMIT 1`,
    [userId],
  );
  return rows[0]?.accessToken ?? null;
}
