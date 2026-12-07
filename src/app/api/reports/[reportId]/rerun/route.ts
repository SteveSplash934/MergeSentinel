import { z } from "zod";
import { Errors } from "@/lib/api/errors";
import {
  parseOptionalJsonBody,
  validateWithSchema,
  withApiHandler,
} from "@/lib/api/handler";
import { getUserGitHubAccessToken, requireAuthSession } from "@/lib/auth/session";
import { enqueueAnalysisJob } from "@/lib/aws/sqs";
import { getPgPool } from "@/lib/db/client";
import { getNumericEnv } from "@/lib/env";
import { checkUserRepoAdminAccess } from "@/lib/github/client";

const paramsSchema = z.object({
  reportId: z.string().uuid(),
});

const emptyOrReasonSchema = z
  .object({
    reason: z.string().trim().max(300).optional(),
  })
  .strict();

export const POST = withApiHandler<{ reportId: string }>(
  async (req, ctx, routeContext) => {
    const session = await requireAuthSession(req);
    ctx.ids.user_id = session.user.id;

    const { reportId } = validateWithSchema(
      paramsSchema,
      await routeContext.params,
    );
    ctx.ids.report_id = reportId;

    validateWithSchema(emptyOrReasonSchema, await parseOptionalJsonBody(req));

    const maxRerunsPerPr = getNumericEnv("MAX_RERUNS_PER_PR", 2);
    const cooldownMinutes = getNumericEnv("RERUN_COOLDOWN_MINUTES", 15);
    const maxRerunsUserDay = getNumericEnv("MAX_RERUNS_PER_USER_DAY", 5);

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const baseRes = await client.query<{
        canonical_pr_id: string;
        canonical_repo_id: string;
        owner: string;
        name: string;
        pr_number: number;
        head_sha: string;
        github_installation_id: number;
      }>(
        `SELECT
           cp.id AS canonical_pr_id,
           cp.canonical_repo_id,
           gr.owner,
           gr.name,
           cp.pr_number,
           cp.head_sha,
           gi.github_installation_id
         FROM public.pr_reports pr
         JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
         JOIN public.github_repositories gr ON gr.id = cp.canonical_repo_id
         JOIN public.github_installations gi ON gi.id = gr.installation_id
         WHERE pr.id = $1
           AND cp.lifecycle_state <> 'purged'
         FOR UPDATE OF cp`,
        [reportId],
      );

      if (baseRes.rows.length === 0) {
        throw Errors.reportNotFound();
      }

      const target = baseRes.rows[0];
      ctx.ids.repo_id = target.canonical_repo_id;

      // Live GitHub admin/maintainer permission check (ADR-016)
      const userToken = await getUserGitHubAccessToken(session.user.id);
      if (!userToken) {
        throw Errors.unauthorized("GitHub OAuth token missing. Sign in again.");
      }

      const livePerm = await checkUserRepoAdminAccess(
        userToken,
        target.owner,
        target.name,
      );

      await client.query(
        `INSERT INTO public.user_repo_permissions (
           user_id, canonical_repo_id, role, has_admin_access, verified_at
         ) VALUES ($1, $2, $3, $4, now())
         ON CONFLICT (user_id, canonical_repo_id) DO UPDATE SET
           role = EXCLUDED.role,
           has_admin_access = EXCLUDED.has_admin_access,
           verified_at = now()`,
        [session.user.id, target.canonical_repo_id, livePerm.role, livePerm.hasAdminAccess],
      );

      if (!livePerm.hasAdminAccess) {
        throw Errors.githubPermissionRequired();
      }

      // Check in-flight runs on canonical PR
      const versionsRes = await client.query<{
        id: string;
        version: number;
        status: string;
        created_at: string;
        triggered_by_user_id: string | null;
      }>(
        `SELECT id, version, status, created_at, triggered_by_user_id
         FROM public.pr_reports
         WHERE canonical_pr_id = $1
         ORDER BY version DESC`,
        [target.canonical_pr_id],
      );

      const latest = versionsRes.rows[0];
      const hasInFlight = versionsRes.rows.some((v) =>
        ["queued", "analyzing", "delayed"].includes(v.status),
      );
      if (hasInFlight) {
        throw Errors.rerunInProgress();
      }

      // Check per-PR rerun limit (version 1 is initial run)
      const manualRerunsOnPr = versionsRes.rows.filter(
        (v) => v.triggered_by_user_id !== null,
      ).length;
      if (manualRerunsOnPr >= maxRerunsPerPr) {
        throw Errors.rerunLimitExceeded(
          `Maximum of ${maxRerunsPerPr} manual reruns reached for this PR.`,
        );
      }

      // Check cooldown window
      if (latest) {
        const elapsedMs = Date.now() - new Date(latest.created_at).getTime();
        if (elapsedMs < cooldownMinutes * 60_000) {
          throw Errors.rerunCooldownActive(
            `Please wait ${cooldownMinutes} minutes between reruns for the same PR.`,
          );
        }
      }

      // Check rolling 24h per-user quota
      const userQuotaRes = await client.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM public.pr_reports
         WHERE triggered_by_user_id = $1
           AND created_at >= now() - interval '24 hours'`,
        [session.user.id],
      );
      if (Number(userQuotaRes.rows[0]?.cnt ?? "0") >= maxRerunsUserDay) {
        throw Errors.rerunLimitExceeded(
          `Daily per-user rerun limit (${maxRerunsUserDay}) exceeded.`,
        );
      }

      const nextVersion = (latest?.version ?? 0) + 1;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO public.pr_reports (
           canonical_pr_id, version, is_latest, supersedes_report_id, triggered_by_user_id, status
         )
         VALUES ($1, $2, false, $3, $4, 'queued')
         RETURNING id`,
        [target.canonical_pr_id, nextVersion, latest?.id ?? null, session.user.id],
      );
      const newReportId = inserted.rows[0].id;

      await client.query(
        `INSERT INTO public.audit_logs (
           actor_user_id, canonical_repo_id, action, resource_type, resource_id, metadata
         )
         VALUES ($1, $2, 'report.rerun_requested', 'report', $3, $4::jsonb)`,
        [
          session.user.id,
          target.canonical_repo_id,
          newReportId,
          JSON.stringify({
            canonical_pr_id: target.canonical_pr_id,
            version: nextVersion,
            supersedes_report_id: latest?.id ?? null,
          }),
        ],
      );

      await enqueueAnalysisJob({
        jobType: "analyze_pr",
        reportId: newReportId,
        canonicalPrId: target.canonical_pr_id,
        canonicalRepoId: target.canonical_repo_id,
        githubInstallationId: Number(target.github_installation_id),
        owner: target.owner,
        repo: target.name,
        prNumber: target.pr_number,
        headSha: target.head_sha,
        version: nextVersion,
        traceId: ctx.traceId,
      });

      await client.query("COMMIT");

      return {
        status: 202,
        message: `Report rerun v${nextVersion} queued.`,
        data: {
          reportId: newReportId,
          version: nextVersion,
          supersedesReportId: latest?.id ?? null,
          status: "queued",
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
