import { logSanitized } from "@/lib/api/logger";
import { publishMetric } from "@/lib/aws/metrics";
import { getPgPool } from "@/lib/db/client";
import { getNumericEnv } from "@/lib/env";

export function evaluateCanonicalPrLifecycle(params: {
  createdAtMs: number;
  maxLastAccessedAtMs: number | null;
  nowMs: number;
  activeDays: number;
  purgeInactiveDays: number;
}): "active" | "archived" | "purge" {
  const dayMs = 24 * 60 * 60 * 1000;
  const lastActivityMs = params.maxLastAccessedAtMs ?? params.createdAtMs;

  if (params.nowMs - lastActivityMs > params.purgeInactiveDays * dayMs) {
    return "purge";
  }
  if (params.nowMs - params.createdAtMs > params.activeDays * dayMs) {
    return "archived";
  }
  return "active";
}

export async function runRetentionCleanup(): Promise<{
  archivedCount: number;
  purgedPrCount: number;
  purgedAuditCount: number;
}> {
  const pool = getPgPool();
  const activeDays = getNumericEnv("REPORT_ACTIVE_DAYS", 30);
  const purgeInactiveDays = getNumericEnv("REPORT_PURGE_INACTIVE_DAYS", 90);
  const auditDays = getNumericEnv("AUDIT_LOG_RETENTION_DAYS", 365);

  try {
    // 1. Archive active canonical PRs past REPORT_ACTIVE_DAYS
    const archiveRes = await pool.query(
      `UPDATE public.canonical_prs
       SET lifecycle_state = 'archived'
       WHERE lifecycle_state = 'active'
         AND created_at < now() - ($1 || ' days')::interval`,
      [activeDays],
    );

    // 2. Purge canonical PRs whose MAX(last_accessed_at) across all linked users exceeds REPORT_PURGE_INACTIVE_DAYS (ADR-014)
    const purgeCandidates = await pool.query<{ id: string }>(
      `SELECT cp.id
       FROM public.canonical_prs cp
       WHERE cp.lifecycle_state <> 'purged'
         AND COALESCE(
           (SELECT max(ura.last_accessed_at)
            FROM public.user_report_access ura
            WHERE ura.canonical_pr_id = cp.id),
           cp.created_at
         ) < now() - ($1 || ' days')::interval`,
      [purgeInactiveDays],
    );

    for (const row of purgeCandidates.rows) {
      await pool.query(`SELECT public.purge_canonical_pr($1)`, [row.id]);
    }

    // 3. Purge audit logs past AUDIT_LOG_RETENTION_DAYS and expired deletion tombstones (ADR-025)
    const auditRes = await pool.query(
      `DELETE FROM public.audit_logs
       WHERE created_at < now() - ($1 || ' days')::interval`,
      [auditDays],
    );
    await pool.query(
      `DELETE FROM public.deletion_tombstones WHERE purge_after < now()`,
    );

    return {
      archivedCount: archiveRes.rowCount ?? 0,
      purgedPrCount: purgeCandidates.rows.length,
      purgedAuditCount: auditRes.rowCount ?? 0,
    };
  } catch (err) {
    await publishMetric("ScheduledJobErrors", 1, "Count", {
      Job: "retention-cleanup",
    }).catch(() => undefined);
    logSanitized("error", "retention_cleanup_failed", {
      trace_id: "scheduled-retention-cleanup",
      error_type: err instanceof Error ? err.name : "UnknownError",
    });
    throw err;
  }
}

export async function handler() {
  return runRetentionCleanup();
}
