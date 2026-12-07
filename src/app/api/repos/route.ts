import { z } from "zod";
import { validateWithSchema, withApiHandler } from "@/lib/api/handler";
import { requireAuthSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";

const reposQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
});

export const GET = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const url = new URL(req.url);
  const query = validateWithSchema(reposQuerySchema, {
    q: url.searchParams.get("q") ?? undefined,
  });

  const pool = getPgPool();
  const params: unknown[] = [session.user.id];
  let searchSql = "";
  if (query.q && query.q.length > 0) {
    params.push(`%${query.q}%`);
    searchSql = `AND gr.full_name ILIKE $2`;
  }

  const { rows } = await pool.query<{
    id: string;
    github_repo_id: string;
    owner: string;
    name: string;
    full_name: string;
    visibility: string;
    default_branch: string;
    is_active: boolean;
    webhook_registered: boolean;
    active_subscriber_count: number;
    last_synced_at: string;
    role: string;
    subscription_id: string | null;
    enabled: boolean | null;
    subscription_status: string | null;
    email_enabled: boolean | null;
    min_risk_level: string | null;
    recipients: Array<{ userId: string; email: string; name: string }> | null;
  }>(
    `SELECT
       gr.id,
       gr.github_repo_id::text,
       gr.owner,
       gr.name,
       gr.full_name,
       gr.visibility,
       gr.default_branch,
       gr.is_active,
       gr.webhook_registered,
       gr.active_subscriber_count,
       gr.last_synced_at,
       urp.role,
       urs.id AS subscription_id,
       urs.enabled,
       urs.status AS subscription_status,
       urs.email_enabled,
       urs.min_risk_level,
       COALESCE(
         (
           SELECT json_agg(json_build_object('userId', u.id, 'email', u.email, 'name', u.name))
           FROM public.subscription_recipients sr
           JOIN public."user" u ON u.id = sr.user_id
           WHERE sr.subscription_id = urs.id
         ),
         '[]'::json
       ) AS recipients
     FROM public.github_repositories gr
     JOIN public.user_repo_permissions urp
       ON urp.canonical_repo_id = gr.id
      AND urp.user_id = $1
      AND urp.has_admin_access = true
     LEFT JOIN public.user_repo_subscriptions urs
       ON urs.canonical_repo_id = gr.id
      AND urs.user_id = $1
     WHERE gr.is_active = true
     ${searchSql}
     ORDER BY gr.full_name ASC`,
    params,
  );

  return {
    message: "Eligible repositories fetched.",
    data: {
      repositories: rows.map((r) => ({
        id: r.id,
        githubRepoId: Number(r.github_repo_id),
        owner: r.owner,
        name: r.name,
        fullName: r.full_name,
        visibility: r.visibility,
        defaultBranch: r.default_branch,
        webhookRegistered: r.webhook_registered,
        activeSubscriberCount: r.active_subscriber_count,
        lastSyncedAt: r.last_synced_at,
        role: r.role,
        subscription: {
          enabled: r.enabled ?? false,
          status: r.subscription_status ?? "inactive",
          emailEnabled: r.email_enabled ?? true,
          minRiskLevel: r.min_risk_level ?? "Low",
          recipients: r.recipients ?? [],
        },
      })),
    },
  };
});
