import { notFound, redirect } from "next/navigation";
import { z } from "zod";
import { getOptionalSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { ReportDetailClient } from "@/components/reports/report-detail-client";
import type { ReportPayloadV1 } from "@/lib/analysis/schema";

export const dynamic = "force-dynamic";

export default async function ReportDetailPage({
  params,
}: {
  params: Promise<{ reportId: string }>;
}) {
  const session = await getOptionalSession();
  const { reportId } = await params;

  if (!session) {
    redirect(`/sign-in?next=/reports/${reportId}`);
  }

  if (!z.string().uuid().safeParse(reportId).success) {
    notFound();
  }

  const [data, connectionState] = await Promise.all([
    loadReportDetail(reportId, session.user.id),
    getUserConnectionState(session.user.id),
  ]);
  if (!data) {
    notFound();
  }

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <ReportDetailClient
        report={data.report}
        canRerun={data.canRerun}
        versions={data.versions}
        deliveries={data.deliveries}
      />
    </AppShell>
  );
}

async function loadReportDetail(reportId: string, userId: string) {
  const pool = getPgPool();
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const reportRes = await client.query<{
      id: string;
      canonical_pr_id: string;
      repo_full_name: string;
      pr_number: number;
      title: string;
      html_url: string;
      base_branch: string;
      head_branch: string;
      head_sha: string;
      author_github_login: string;
      merged_at: string;
      version: number;
      is_latest: boolean;
      status: string;
      overall_risk: string | null;
      report_payload: ReportPayloadV1 | null;
      partial_metadata: {
        analyzedCount: number;
        skippedCount: number;
        skippedPaths: string[];
      } | null;
      error_code: string | null;
      created_at: string;
      has_admin_access: boolean;
    }>(
      `SELECT
         pr.id,
         pr.canonical_pr_id,
         gr.full_name AS repo_full_name,
         cp.pr_number,
         cp.title,
         cp.html_url,
         cp.base_branch,
         cp.head_branch,
         cp.head_sha,
         cp.author_github_login,
         cp.merged_at,
         pr.version,
         pr.is_latest,
         pr.status,
         pr.overall_risk,
         pr.report_payload,
         pr.partial_metadata,
         pr.error_code,
         pr.created_at,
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
           EXISTS (SELECT 1 FROM public.user_repo_subscriptions urs WHERE urs.canonical_repo_id = cp.canonical_repo_id AND urs.user_id = $2 AND urs.enabled = true AND urs.status = 'active')
           OR EXISTS (SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id AND ura.user_id = $2)
         )
       LIMIT 1`,
      [reportId, userId],
    );

    if (reportRes.rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }

    const row = reportRes.rows[0];
    await client.query(`SELECT public.touch_report_access($1, $2)`, [
      userId,
      row.canonical_pr_id,
    ]);

    const [versionsRes, deliveriesRes] = await Promise.all([
      client.query<{
        id: string;
        version: number;
        is_latest: boolean;
        status: string;
        overall_risk: string | null;
      }>(
        `SELECT id, version, is_latest, status, overall_risk
         FROM public.pr_reports
         WHERE canonical_pr_id = $1
         ORDER BY version DESC`,
        [row.canonical_pr_id],
      ),
      client.query<{
        id: string;
        recipient_email: string;
        status: string;
        attempt_count: number;
        last_error_code: string | null;
        sent_at: string | null;
      }>(
        `SELECT rd.id, u.email AS recipient_email, rd.status, rd.attempt_count, rd.last_error_code, rd.sent_at
         FROM public.report_deliveries rd
         JOIN public."user" u ON u.id = rd.recipient_user_id
         WHERE rd.report_id = $1
         ORDER BY rd.created_at ASC`,
        [reportId],
      ),
    ]);

    await client.query("COMMIT");

    return {
      report: {
        id: row.id,
        repoFullName: row.repo_full_name,
        prNumber: row.pr_number,
        title: row.title,
        htmlUrl: row.html_url,
        baseBranch: row.base_branch,
        headBranch: row.head_branch,
        headSha: row.head_sha,
        authorLogin: row.author_github_login,
        mergedAt: row.merged_at,
        version: row.version,
        isLatest: row.is_latest,
        status: row.status,
        overallRisk: row.overall_risk,
        payload: row.report_payload,
        partialMetadata: row.partial_metadata,
        errorCode: row.error_code,
        createdAt: row.created_at,
      },
      canRerun: row.has_admin_access,
      versions: versionsRes.rows.map((v) => ({
        id: v.id,
        version: v.version,
        isLatest: v.is_latest,
        status: v.status,
        overallRisk: v.overall_risk,
      })),
      deliveries: deliveriesRes.rows.map((d) => ({
        id: d.id,
        recipientEmail: d.recipient_email,
        status: d.status,
        attemptCount: d.attempt_count,
        lastErrorCode: d.last_error_code,
        sentAt: d.sent_at,
      })),
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
