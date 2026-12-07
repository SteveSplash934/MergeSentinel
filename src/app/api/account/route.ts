import { createHash } from "node:crypto";
import { z } from "zod";
import {
  parseJsonBody,
  validateWithSchema,
  withApiHandler,
} from "@/lib/api/handler";
import { requireAuthSession, requireFreshSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getNumericEnv } from "@/lib/env";

const patchAccountSchema = z
  .object({
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export const deleteAccountSchema = z
  .object({
    confirmation: z.literal("DELETE MY ACCOUNT"),
  })
  .strict();

export const GET = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const pool = getPgPool();
  const installsRes = await pool.query<{
    id: string;
    github_installation_id: string;
    account_login: string;
    account_type: string;
    is_active: boolean;
    linked_at: string;
  }>(
    `SELECT
       gi.id,
       gi.github_installation_id::text,
       gi.account_login,
       gi.account_type,
       gi.is_active,
       ugi.linked_at
     FROM public.user_github_installations ugi
     JOIN public.github_installations gi ON gi.id = ugi.installation_id
     WHERE ugi.user_id = $1
     ORDER BY ugi.linked_at DESC`,
    [session.user.id],
  );

  return {
    message: "Account details fetched.",
    data: {
      user: session.user,
      installations: installsRes.rows.map((i) => ({
        id: i.id,
        githubInstallationId: Number(i.github_installation_id),
        accountLogin: i.account_login,
        accountType: i.account_type,
        isActive: i.is_active,
        linkedAt: i.linked_at,
      })),
    },
  };
});

export const PATCH = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const body = validateWithSchema(patchAccountSchema, await parseJsonBody(req));
  const pool = getPgPool();
  await pool.query(
    `UPDATE public."user" SET name = $1, "updatedAt" = now() WHERE id = $2`,
    [body.name, session.user.id],
  );

  return {
    message: "Account profile updated.",
    data: { name: body.name },
  };
});

export const DELETE = withApiHandler(async (req, ctx) => {
  // Fresh Better Auth re-authentication + typed confirmation phrase required (ADR-011)
  const session = await requireFreshSession(req, 15);
  ctx.ids.user_id = session.user.id;

  validateWithSchema(deleteAccountSchema, await parseJsonBody(req));

  const retentionDays = getNumericEnv("AUDIT_LOG_RETENTION_DAYS", 365);
  const userIdHash = createHash("sha256").update(session.user.id).digest("hex");

  const pool = getPgPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    // 1. Identify repos where this user had an active subscription
    const affectedRepos = await client.query<{ canonical_repo_id: string }>(
      `SELECT canonical_repo_id
       FROM public.user_repo_subscriptions
       WHERE user_id = $1 AND enabled = true AND status = 'active'`,
      [session.user.id],
    );

    // 2. Delete user-owned rows; CASCADE removes subscriptions, recipient links, sessions, accounts, and user_report_access
    await client.query(`DELETE FROM public."user" WHERE id = $1`, [
      session.user.id,
    ]);

    // 3. Recalculate active_subscriber_count and flag orphaned webhooks (ADR-011)
    for (const row of affectedRepos.rows) {
      await client.query(
        `UPDATE public.github_repositories
         SET active_subscriber_count = (
           SELECT count(*)::int FROM public.user_repo_subscriptions
           WHERE canonical_repo_id = $1 AND enabled = true AND status = 'active'
         ),
         webhook_registered = (
           SELECT count(*) > 0 FROM public.user_repo_subscriptions
           WHERE canonical_repo_id = $1 AND enabled = true AND status = 'active'
         ),
         updated_at = now()
         WHERE id = $1`,
        [row.canonical_repo_id],
      );
    }

    // 4. Hard-delete unshared canonical PRs that now have zero access links AND zero active subscribers
    await client.query(
      `DELETE FROM public.canonical_prs cp
       WHERE cp.lifecycle_state <> 'purged'
         AND NOT EXISTS (
           SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id
         )
         AND NOT EXISTS (
           SELECT 1 FROM public.user_repo_subscriptions urs
           WHERE urs.canonical_repo_id = cp.canonical_repo_id
             AND urs.enabled = true AND urs.status = 'active'
         )`,
    );

    // 5. Retain anonymized deletion tombstone (ADR-025)
    await client.query(
      `INSERT INTO public.deletion_tombstones (user_id_hash, purge_after)
       VALUES ($1, now() + ($2 || ' days')::interval)`,
      [userIdHash, retentionDays],
    );

    await client.query("COMMIT");

    return {
      status: 200,
      message: "Account permanently deleted and anonymized tombstone recorded.",
    };
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
});
