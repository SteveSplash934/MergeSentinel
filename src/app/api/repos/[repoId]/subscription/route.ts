import { z } from "zod";
import { Errors } from "@/lib/api/errors";
import {
  parseJsonBody,
  validateWithSchema,
  withApiHandler,
} from "@/lib/api/handler";
import { requireAuthSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";

const paramsSchema = z.object({
  repoId: z.string().uuid(),
});

export const subscriptionPatchSchema = z
  .object({
    enabled: z.boolean().optional(),
    emailEnabled: z.boolean().optional(),
    minRiskLevel: z.enum(["Low", "Medium", "High", "Critical"]).optional(),
    recipientEmails: z.array(z.string().email()).max(25).optional(),
  })
  .strict();

export const PATCH = withApiHandler<{ repoId: string }>(
  async (req, ctx, routeContext) => {
    const session = await requireAuthSession(req);
    ctx.ids.user_id = session.user.id;

    const { repoId } = validateWithSchema(paramsSchema, await routeContext.params);
    ctx.ids.repo_id = repoId;

    const body = validateWithSchema(
      subscriptionPatchSchema,
      await parseJsonBody(req),
    );

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      // Verify caller has admin/maintainer access on repository
      const permRes = await client.query<{ has_admin_access: boolean }>(
        `SELECT urp.has_admin_access
         FROM public.user_repo_permissions urp
         JOIN public.github_repositories gr ON gr.id = urp.canonical_repo_id
         WHERE urp.user_id = $1 AND urp.canonical_repo_id = $2 AND gr.is_active = true
         LIMIT 1`,
        [session.user.id, repoId],
      );

      if (permRes.rows.length === 0) {
        throw Errors.repositoryNotFound();
      }
      if (!permRes.rows[0].has_admin_access) {
        throw Errors.githubPermissionRequired();
      }

      // Resolve and validate registered MergeSentinel user recipients (ADR-015)
      let resolvedRecipientIds: string[] | null = null;
      if (body.recipientEmails !== undefined) {
        const normalizedEmails = [...new Set(body.recipientEmails.map((e) => e.toLowerCase()))];
        if (normalizedEmails.length > 0) {
          const usersRes = await client.query<{ id: string; email: string }>(
            `SELECT id, lower(email) AS email FROM public."user" WHERE lower(email) = ANY($1::text[])`,
            [normalizedEmails],
          );
          const foundMap = new Map(usersRes.rows.map((u) => [u.email, u.id]));
          const invalid = normalizedEmails.filter((e) => !foundMap.has(e));
          if (invalid.length > 0) {
            throw Errors.validation(
              [
                {
                  field: "recipientEmails",
                  message: `Recipients must be active registered MergeSentinel users (${invalid.join(", ")} not found).`,
                },
              ],
              "External non-account email recipients are not allowed.",
            );
          }
          resolvedRecipientIds = normalizedEmails.map((e) => foundMap.get(e)!);
        } else {
          resolvedRecipientIds = [];
        }
      }

      const existingSub = await client.query<{
        id: string;
        enabled: boolean;
        email_enabled: boolean;
        min_risk_level: string;
      }>(
        `SELECT id, enabled, email_enabled, min_risk_level
         FROM public.user_repo_subscriptions
         WHERE user_id = $1 AND canonical_repo_id = $2
         LIMIT 1`,
        [session.user.id, repoId],
      );

      const nextEnabled = body.enabled ?? existingSub.rows[0]?.enabled ?? false;
      const nextStatus = nextEnabled ? "active" : "inactive";
      const nextEmailEnabled =
        body.emailEnabled ?? existingSub.rows[0]?.email_enabled ?? true;
      const nextMinRisk =
        body.minRiskLevel ?? existingSub.rows[0]?.min_risk_level ?? "Low";

      const subRes = await client.query<{ id: string }>(
        `INSERT INTO public.user_repo_subscriptions (
           user_id, canonical_repo_id, enabled, status, email_enabled, min_risk_level, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, now())
         ON CONFLICT (user_id, canonical_repo_id) DO UPDATE SET
           enabled = EXCLUDED.enabled,
           status = EXCLUDED.status,
           email_enabled = EXCLUDED.email_enabled,
           min_risk_level = EXCLUDED.min_risk_level,
           updated_at = now()
         RETURNING id`,
        [session.user.id, repoId, nextEnabled, nextStatus, nextEmailEnabled, nextMinRisk],
      );

      const subscriptionId = subRes.rows[0].id;

      if (resolvedRecipientIds !== null) {
        await client.query(
          `DELETE FROM public.subscription_recipients WHERE subscription_id = $1`,
          [subscriptionId],
        );
        for (const uid of resolvedRecipientIds) {
          await client.query(
            `INSERT INTO public.subscription_recipients (subscription_id, user_id)
             VALUES ($1, $2) ON CONFLICT DO NOTHING`,
            [subscriptionId, uid],
          );
        }
      } else if (existingSub.rows.length === 0 && nextEnabled) {
        // Default recipient list to account email on initial activation (ADR-009)
        await client.query(
          `INSERT INTO public.subscription_recipients (subscription_id, user_id)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [subscriptionId, session.user.id],
        );
      }

      // Recalculate active subscriber count & webhook state
      const countRes = await client.query<{ cnt: string }>(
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
         WHERE id = $1
         RETURNING active_subscriber_count::text AS cnt`,
        [repoId],
      );

      const actionName =
        body.enabled !== undefined
          ? nextEnabled
            ? "monitoring.enabled"
            : "monitoring.disabled"
          : "subscription.updated";

      await client.query(
        `INSERT INTO public.audit_logs (
           actor_user_id, canonical_repo_id, action, resource_type, resource_id, metadata
         )
         VALUES ($1, $2::uuid, $3, 'repository', $2::text, $4::jsonb)`,
        [
          session.user.id,
          repoId,
          actionName,
          JSON.stringify({
            enabled: nextEnabled,
            email_enabled: nextEmailEnabled,
            min_risk_level: nextMinRisk,
          }),
        ],
      );

      await client.query("COMMIT");

      return {
        message: "Repository monitoring settings updated.",
        data: {
          subscriptionId,
          repoId,
          enabled: nextEnabled,
          status: nextStatus,
          emailEnabled: nextEmailEnabled,
          minRiskLevel: nextMinRisk,
          activeSubscriberCount: Number(countRes.rows[0]?.cnt ?? "0"),
        },
      };
    } catch (err) {
      await client.query("ROLLBACK");
      throw err;
    } finally {
      client.release();
    }
  },
);
