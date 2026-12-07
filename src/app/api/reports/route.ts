import { z } from "zod";
import { validateWithSchema, withApiHandler } from "@/lib/api/handler";
import { decodeCursor, encodeCursor, paginationQuerySchema } from "@/lib/api/http";
import { requireAuthSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";

const reportsFilterSchema = paginationQuerySchema.extend({
  repoId: z.string().uuid().optional(),
  risk: z.enum(["Low", "Medium", "High", "Critical"]).optional(),
  status: z
    .enum(["queued", "analyzing", "delayed", "completed", "partial", "failed"])
    .optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  q: z.string().trim().max(150).optional(),
});

export const GET = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const url = new URL(req.url);
  const filters = validateWithSchema(reportsFilterSchema, {
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    repoId: url.searchParams.get("repoId") ?? undefined,
    risk: url.searchParams.get("risk") ?? undefined,
    status: url.searchParams.get("status") ?? undefined,
    from: url.searchParams.get("from") ?? undefined,
    to: url.searchParams.get("to") ?? undefined,
    q: url.searchParams.get("q") ?? undefined,
  });

  const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;
  const params: unknown[] = [session.user.id];
  const clauses: string[] = [
    `cp.lifecycle_state <> 'purged'`,
    `(
      EXISTS (
        SELECT 1 FROM public.user_repo_subscriptions urs
        WHERE urs.canonical_repo_id = cp.canonical_repo_id
          AND urs.user_id = $1
          AND urs.enabled = true
          AND urs.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.user_report_access ura
        WHERE ura.canonical_pr_id = cp.id
          AND ura.user_id = $1
      )
    )`,
  ];

  const addParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (filters.repoId) {
    clauses.push(`cp.canonical_repo_id = ${addParam(filters.repoId)}`);
  }
  if (filters.risk) {
    clauses.push(`pr.overall_risk = ${addParam(filters.risk)}`);
  }
  if (filters.status) {
    clauses.push(`pr.status = ${addParam(filters.status)}`);
  }
  if (filters.from) {
    clauses.push(`pr.created_at >= ${addParam(filters.from)}::timestamptz`);
  }
  if (filters.to) {
    clauses.push(`pr.created_at <= ${addParam(filters.to)}::timestamptz`);
  }
  if (filters.q) {
    const p = addParam(`%${filters.q}%`);
    clauses.push(`(cp.title ILIKE ${p} OR cp.pr_number::text ILIKE ${p})`);
  }
  if (cursor) {
    const pTs = addParam(cursor.created_at);
    const pId = addParam(cursor.id);
    clauses.push(`(pr.created_at, pr.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
  }

  const limitParam = addParam(filters.limit + 1);
  const pool = getPgPool();

  const { rows } = await pool.query<{
    report_id: string;
    canonical_pr_id: string;
    canonical_repo_id: string;
    repo_full_name: string;
    pr_number: number;
    title: string;
    html_url: string;
    head_sha: string;
    base_branch: string;
    head_branch: string;
    author_github_login: string;
    merged_at: string;
    lifecycle_state: string;
    version: number;
    is_latest: boolean;
    status: string;
    overall_risk: string | null;
    plain_english_summary: string | null;
    partial_metadata: unknown;
    error_code: string | null;
    created_at: string;
  }>(
    `SELECT
       pr.id AS report_id,
       cp.id AS canonical_pr_id,
       cp.canonical_repo_id,
       gr.full_name AS repo_full_name,
       cp.pr_number,
       cp.title,
       cp.html_url,
       cp.head_sha,
       cp.base_branch,
       cp.head_branch,
       cp.author_github_login,
       cp.merged_at,
       cp.lifecycle_state,
       pr.version,
       pr.is_latest,
       pr.status,
       pr.overall_risk,
       pr.report_payload ->> 'plain_english_summary' AS plain_english_summary,
       pr.partial_metadata,
       pr.error_code,
       pr.created_at
     FROM public.pr_reports pr
     JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
     JOIN public.github_repositories gr ON gr.id = cp.canonical_repo_id
     WHERE ${clauses.join(" AND ")}
       AND pr.is_latest = true
     ORDER BY pr.created_at DESC, pr.id DESC
     LIMIT ${limitParam}`,
    params,
  );

  const hasMore = rows.length > filters.limit;
  const pageRows = hasMore ? rows.slice(0, filters.limit) : rows;
  const last = pageRows[pageRows.length - 1];
  const nextCursor =
    hasMore && last
      ? encodeCursor({
          created_at: new Date(last.created_at).toISOString(),
          id: last.report_id,
        })
      : null;

  return {
    message: "Reports fetched.",
    data: {
      reports: pageRows.map((r) => ({
        reportId: r.report_id,
        canonicalPrId: r.canonical_pr_id,
        repoId: r.canonical_repo_id,
        repoFullName: r.repo_full_name,
        prNumber: r.pr_number,
        title: r.title,
        htmlUrl: r.html_url,
        headSha: r.head_sha,
        baseBranch: r.base_branch,
        headBranch: r.head_branch,
        authorLogin: r.author_github_login,
        mergedAt: r.merged_at,
        lifecycleState: r.lifecycle_state,
        version: r.version,
        isLatest: r.is_latest,
        status: r.status,
        overallRisk: r.overall_risk,
        summary: r.plain_english_summary,
        partialMetadata: r.partial_metadata,
        errorCode: r.error_code,
        createdAt: r.created_at,
      })),
      nextCursor,
    },
  };
});
