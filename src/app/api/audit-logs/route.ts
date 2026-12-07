import { z } from "zod";
import { validateWithSchema, withApiHandler } from "@/lib/api/handler";
import { decodeCursor, encodeCursor, paginationQuerySchema } from "@/lib/api/http";
import { requireAuthSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";

const auditQuerySchema = paginationQuerySchema.extend({
  action: z.string().trim().max(100).optional(),
  resourceType: z.string().trim().max(100).optional(),
});

export const GET = withApiHandler(async (req, ctx) => {
  const session = await requireAuthSession(req);
  ctx.ids.user_id = session.user.id;

  const url = new URL(req.url);
  const filters = validateWithSchema(auditQuerySchema, {
    cursor: url.searchParams.get("cursor") ?? undefined,
    limit: url.searchParams.get("limit") ?? undefined,
    action: url.searchParams.get("action") ?? undefined,
    resourceType: url.searchParams.get("resourceType") ?? undefined,
  });

  const cursor = filters.cursor ? decodeCursor(filters.cursor) : null;
  const params: unknown[] = [session.user.id];
  const clauses: string[] = [
    `(
      al.actor_user_id = $1
      OR (
        al.canonical_repo_id IS NOT NULL
        AND (
          EXISTS (
            SELECT 1 FROM public.user_repo_subscriptions urs
            WHERE urs.canonical_repo_id = al.canonical_repo_id
              AND urs.user_id = $1
              AND urs.enabled = true
              AND urs.status = 'active'
          )
          OR EXISTS (
            SELECT 1 FROM public.user_repo_permissions urp
            WHERE urp.canonical_repo_id = al.canonical_repo_id
              AND urp.user_id = $1
              AND urp.has_admin_access = true
          )
        )
      )
    )`,
  ];

  const addParam = (val: unknown) => {
    params.push(val);
    return `$${params.length}`;
  };

  if (filters.action) {
    clauses.push(`al.action = ${addParam(filters.action)}`);
  }
  if (filters.resourceType) {
    clauses.push(`al.resource_type = ${addParam(filters.resourceType)}`);
  }
  if (cursor) {
    const pTs = addParam(cursor.created_at);
    const pId = addParam(cursor.id);
    clauses.push(`(al.created_at, al.id) < (${pTs}::timestamptz, ${pId}::uuid)`);
  }

  const limitParam = addParam(filters.limit + 1);
  const pool = getPgPool();

  const { rows } = await pool.query<{
    id: string;
    actor_user_id: string | null;
    canonical_repo_id: string | null;
    repo_full_name: string | null;
    action: string;
    resource_type: string;
    resource_id: string;
    metadata: Record<string, unknown>;
    created_at: string;
  }>(
    `SELECT
       al.id,
       al.actor_user_id,
       al.canonical_repo_id,
       gr.full_name AS repo_full_name,
       al.action,
       al.resource_type,
       al.resource_id,
       al.metadata,
       al.created_at
     FROM public.audit_logs al
     LEFT JOIN public.github_repositories gr ON gr.id = al.canonical_repo_id
     WHERE ${clauses.join(" AND ")}
     ORDER BY al.created_at DESC, al.id DESC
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
          id: last.id,
        })
      : null;

  return {
    message: "Audit logs fetched.",
    data: {
      logs: pageRows.map((l) => ({
        id: l.id,
        actorUserId: l.actor_user_id,
        repoId: l.canonical_repo_id,
        repoFullName: l.repo_full_name,
        action: l.action,
        resourceType: l.resource_type,
        resourceId: l.resource_id,
        metadata: l.metadata,
        createdAt: l.created_at,
      })),
      nextCursor,
    },
  };
});
