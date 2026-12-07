import { z } from "zod";
import { Errors } from "@/lib/api/errors";
import { validateWithSchema, withApiHandler } from "@/lib/api/handler";
import { requireAuthSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";

const paramsSchema = z.object({
  reportId: z.string().uuid(),
});

export const GET = withApiHandler<{ reportId: string }>(
  async (req, ctx, routeContext) => {
    const session = await requireAuthSession(req);
    ctx.ids.user_id = session.user.id;

    const { reportId } = validateWithSchema(
      paramsSchema,
      await routeContext.params,
    );
    ctx.ids.report_id = reportId;

    const pool = getPgPool();
    const client = await pool.connect();

    try {
      await client.query("BEGIN");

      const reportRes = await client.query<{
        id: string;
        canonical_pr_id: string;
        canonical_repo_id: string;
        repo_full_name: string;
        pr_number: number;
        title: string;
        html_url: string;
        base_branch: string;
        head_branch: string;
        head_sha: string;
        author_github_login: string;
        merged_by_github_login: string | null;
        merged_at: string;
        lifecycle_state: string;
        version: number;
        is_latest: boolean;
        supersedes_report_id: string | null;
        status: string;
        overall_risk: string | null;
        report_payload: unknown;
        partial_metadata: unknown;
        model_id: string | null;
        prompt_version: string | null;
        input_tokens: number | null;
        output_tokens: number | null;
        error_code: string | null;
        started_at: string | null;
        completed_at: string | null;
        created_at: string;
        has_admin_access: boolean;
      }>(
        `SELECT
           pr.*,
           cp.canonical_repo_id,
           gr.full_name AS repo_full_name,
           cp.pr_number,
           cp.title,
           cp.html_url,
           cp.base_branch,
           cp.head_branch,
           cp.head_sha,
           cp.author_github_login,
           cp.merged_by_github_login,
           cp.merged_at,
           cp.lifecycle_state,
           COALESCE(urp.has_admin_access, false) AS has_admin_access
         FROM public.pr_reports pr
         JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
         JOIN public.github_repositories gr ON gr.id = cp.canonical_repo_id
         LEFT JOIN public.user_repo_permissions urp
           ON urp.canonical_repo_id = cp.canonical_repo_id
          AND urp.user_id = $2
         WHERE pr.id = $1
           AND cp.lifecycle_state <> 'purged'
           AND (
             EXISTS (
               SELECT 1 FROM public.user_repo_subscriptions urs
               WHERE urs.canonical_repo_id = cp.canonical_repo_id
                 AND urs.user_id = $2
                 AND urs.enabled = true
                 AND urs.status = 'active'
             )
             OR EXISTS (
               SELECT 1 FROM public.user_report_access ura
               WHERE ura.canonical_pr_id = cp.id
                 AND ura.user_id = $2
             )
           )
         LIMIT 1`,
        [reportId, session.user.id],
      );

      if (reportRes.rows.length === 0) {
        throw Errors.reportNotFound();
      }

      const report = reportRes.rows[0];
      ctx.ids.repo_id = report.canonical_repo_id;

      // Update canonical PR access timestamp transactionally (ADR-023)
      await client.query(`SELECT public.touch_report_access($1, $2)`, [
        session.user.id,
        report.canonical_pr_id,
      ]);

      const versionsRes = await client.query<{
        id: string;
        version: number;
        is_latest: boolean;
        status: string;
        overall_risk: string | null;
        created_at: string;
      }>(
        `SELECT id, version, is_latest, status, overall_risk, created_at
         FROM public.pr_reports
         WHERE canonical_pr_id = $1
         ORDER BY version DESC`,
        [report.canonical_pr_id],
      );

      const deliveriesRes = await client.query<{
        id: string;
        recipient_email: string;
        status: string;
        attempt_count: number;
        last_error_code: string | null;
        sent_at: string | null;
      }>(
        `SELECT
           rd.id,
           u.email AS recipient_email,
           rd.status,
           rd.attempt_count,
           rd.last_error_code,
           rd.sent_at
         FROM public.report_deliveries rd
         JOIN public."user" u ON u.id = rd.recipient_user_id
         WHERE rd.report_id = $1
         ORDER BY rd.created_at ASC`,
        [reportId],
      );

      await client.query("COMMIT");

      return {
        message: "Report details fetched.",
        data: {
          report: {
            id: report.id,
            canonicalPrId: report.canonical_pr_id,
            repoId: report.canonical_repo_id,
            repoFullName: report.repo_full_name,
            prNumber: report.pr_number,
            title: report.title,
            htmlUrl: report.html_url,
            baseBranch: report.base_branch,
            headBranch: report.head_branch,
            headSha: report.head_sha,
            authorLogin: report.author_github_login,
            mergedByLogin: report.merged_by_github_login,
            mergedAt: report.merged_at,
            lifecycleState: report.lifecycle_state,
            version: report.version,
            isLatest: report.is_latest,
            supersedesReportId: report.supersedes_report_id,
            status: report.status,
            overallRisk: report.overall_risk,
            payload: report.report_payload,
            partialMetadata: report.partial_metadata,
            modelId: report.model_id,
            promptVersion: report.prompt_version,
            inputTokens: report.input_tokens,
            outputTokens: report.output_tokens,
            errorCode: report.error_code,
            startedAt: report.started_at,
            completedAt: report.completed_at,
            createdAt: report.created_at,
          },
          canRerun: report.has_admin_access,
          versions: versionsRes.rows.map((v) => ({
            id: v.id,
            version: v.version,
            isLatest: v.is_latest,
            status: v.status,
            overallRisk: v.overall_risk,
            createdAt: v.created_at,
          })),
          deliveries: deliveriesRes.rows.map((d) => ({
            id: d.id,
            recipientEmail: d.recipient_email,
            status: d.status,
            attemptCount: d.attempt_count,
            lastErrorCode: d.last_error_code,
            sentAt: d.sent_at,
          })),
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
