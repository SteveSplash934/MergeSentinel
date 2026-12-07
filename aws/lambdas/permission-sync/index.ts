import { fetchWithTimeout } from "@/lib/api/http";
import { logSanitized } from "@/lib/api/logger";
import { publishMetric } from "@/lib/aws/metrics";
import { getPgPool } from "@/lib/db/client";
import { sendEmailViaResend } from "@/lib/email/resend-client";
import { buildPermissionDeactivatedEmail } from "@/lib/email/template";
import { getNumericEnv, requireEnvVar } from "@/lib/env";
import { createGitHubAppJwt } from "@/lib/github/app-auth";
import { checkUserRepoAdminAccess } from "@/lib/github/client";

export async function runPermissionSync(): Promise<{
  checkedInstallations: number;
  deactivatedSubscriptions: number;
}> {
  const pool = getPgPool();
  const appUrl = requireEnvVar("NEXT_PUBLIC_APP_URL").replace(/\/$/, "");
  const syncHours = getNumericEnv("PERMISSION_SYNC_INTERVAL_HOURS", 6);
  const jwt = createGitHubAppJwt();

  let checkedInstallations = 0;
  let deactivatedSubscriptions = 0;

  try {
    // 1. Verify active GitHub App installations still exist and are not suspended
    const insts = await pool.query<{
      id: string;
      github_installation_id: string;
    }>(
      `SELECT id, github_installation_id::text
       FROM public.github_installations
       WHERE is_active = true`,
    );

    for (const inst of insts.rows) {
      checkedInstallations += 1;
      const res = await fetchWithTimeout(
        `https://api.github.com/app/installations/${inst.github_installation_id}`,
        {
          headers: {
            Authorization: `Bearer ${jwt}`,
            Accept: "application/vnd.github+json",
            "User-Agent": "MergeSentinel",
          },
        },
        10_000,
      );

      if (res.status === 404) {
        await pool.query(
          `UPDATE public.github_installations SET is_active = false, updated_at = now() WHERE id = $1`,
          [inst.id],
        );
        const deact = await pool.query<{ id: string }>(
          `UPDATE public.user_repo_subscriptions urs
           SET enabled = false, status = 'installation_removed', updated_at = now()
           FROM public.github_repositories gr
           WHERE urs.canonical_repo_id = gr.id
             AND gr.installation_id = $1
             AND urs.enabled = true
           RETURNING urs.id`,
          [inst.id],
        );
        deactivatedSubscriptions += deact.rowCount ?? 0;
      }
    }

    // 2. Re-verify stale user repository permissions for active subscriptions
    const subs = await pool.query<{
      sub_id: string;
      user_id: string;
      user_email: string;
      canonical_repo_id: string;
      owner: string;
      name: string;
      full_name: string;
      access_token: string | null;
    }>(
      `SELECT
         urs.id AS sub_id,
         urs.user_id,
         u.email AS user_email,
         urs.canonical_repo_id,
         gr.owner,
         gr.name,
         gr.full_name,
         (
           SELECT "accessToken" FROM public."account" a
           WHERE a."userId" = urs.user_id AND a."providerId" = 'github'
           ORDER BY a."updatedAt" DESC LIMIT 1
         ) AS access_token
       FROM public.user_repo_subscriptions urs
       JOIN public."user" u ON u.id = urs.user_id
       JOIN public.github_repositories gr ON gr.id = urs.canonical_repo_id
       LEFT JOIN public.user_repo_permissions urp
         ON urp.user_id = urs.user_id AND urp.canonical_repo_id = urs.canonical_repo_id
       WHERE urs.enabled = true
         AND urs.status = 'active'
         AND (urp.verified_at IS NULL OR urp.verified_at < now() - ($1 || ' hours')::interval)`,
      [syncHours],
    );

    for (const sub of subs.rows) {
      if (!sub.access_token) continue;
      const perm = await checkUserRepoAdminAccess(
        sub.access_token,
        sub.owner,
        sub.name,
      );

      await pool.query(
        `INSERT INTO public.user_repo_permissions (
           user_id, canonical_repo_id, role, has_admin_access, verified_at
         ) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (user_id, canonical_repo_id) DO UPDATE SET
           role = EXCLUDED.role,
           has_admin_access = EXCLUDED.has_admin_access,
           verified_at = now()`,
        [sub.user_id, sub.canonical_repo_id, perm.role, perm.hasAdminAccess],
      );

      if (!perm.hasAdminAccess) {
        await pool.query(
          `UPDATE public.user_repo_subscriptions
           SET enabled = false, status = 'permission_lost', updated_at = now()
           WHERE id = $1`,
          [sub.sub_id],
        );
        await pool.query(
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
          [sub.canonical_repo_id],
        );
        await pool.query(
          `INSERT INTO public.audit_logs (
             actor_user_id, canonical_repo_id, action, resource_type, resource_id, metadata
           ) VALUES ($1, $2::uuid, 'subscription.permission_lost', 'repository', $2::text, '{"source":"scheduled_sync"}'::jsonb)`,
          [sub.user_id, sub.canonical_repo_id],
        );

        const mail = buildPermissionDeactivatedEmail({
          repoFullName: sub.full_name,
          reason: "GitHub admin or maintainer permission is no longer present",
          dashboardUrl: `${appUrl}/repositories`,
        });
        await sendEmailViaResend({
          to: sub.user_email,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
        }).catch(() => undefined);

        deactivatedSubscriptions += 1;
      }
    }

    return { checkedInstallations, deactivatedSubscriptions };
  } catch (err) {
    await publishMetric("ScheduledJobErrors", 1, "Count", {
      Job: "permission-sync",
    }).catch(() => undefined);
    logSanitized("error", "permission_sync_failed", {
      trace_id: "scheduled-permission-sync",
      error_type: err instanceof Error ? err.name : "UnknownError",
    });
    throw err;
  }
}

export async function handler() {
  return runPermissionSync();
}
