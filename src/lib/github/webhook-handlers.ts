import { z } from "zod";
import { enqueueAnalysisJob } from "@/lib/aws/sqs";
import { publishMetric } from "@/lib/aws/metrics";
import { Errors } from "@/lib/api/errors";
import { getPgPool } from "@/lib/db/client";

export const HANDLED_WEBHOOK_EVENTS = new Set([
  "pull_request",
  "installation",
  "installation_repositories",
  "member",
  "team",
  "repository",
]);

const pullRequestPayloadSchema = z.object({
  action: z.string(),
  installation: z.object({ id: z.number().int().positive() }).optional(),
  repository: z.object({
    id: z.number().int().positive(),
    name: z.string(),
    full_name: z.string(),
    owner: z.object({ login: z.string() }),
  }),
  pull_request: z.object({
    number: z.number().int().positive(),
    title: z.string(),
    html_url: z.string().url(),
    merged: z.boolean().nullable().optional(),
    merged_at: z.string().nullable().optional(),
    merged_by: z.object({ login: z.string() }).nullable().optional(),
    user: z.object({ login: z.string() }).nullable().optional(),
    base: z.object({ ref: z.string() }),
    head: z.object({ ref: z.string(), sha: z.string().min(7) }),
  }),
});

export function shouldAnalyzePullRequest(payload: unknown): {
  analyze: boolean;
  parsed?: z.infer<typeof pullRequestPayloadSchema>;
} {
  const parsed = pullRequestPayloadSchema.safeParse(payload);
  if (!parsed.success) {
    return { analyze: false };
  }
  if (
    parsed.data.action === "closed" &&
    parsed.data.pull_request.merged === true
  ) {
    return { analyze: true, parsed: parsed.data };
  }
  return { analyze: false };
}

export interface WebhookProcessResult {
  status: 200 | 202;
  message: string;
  outcome:
    | "queued"
    | "duplicate"
    | "ignored_noop"
    | "tombstone_noop"
    | "lifecycle_processed";
}

export async function processVerifiedWebhook(params: {
  deliveryId: string;
  eventType: string;
  payload: Record<string, unknown>;
  traceId: string;
}): Promise<WebhookProcessResult> {
  const { deliveryId, eventType, payload, traceId } = params;

  if (!HANDLED_WEBHOOK_EVENTS.has(eventType)) {
    return {
      status: 200,
      message: "Verified event acknowledged as no-op.",
      outcome: "ignored_noop",
    };
  }

  let pool;
  try {
    pool = getPgPool();
  } catch {
    throw Errors.serviceUnavailable("Database connection unavailable.");
  }

  let client;
  try {
    client = await pool.connect();
  } catch {
    throw Errors.serviceUnavailable("Database pool unavailable.");
  }

  try {
    await client.query("BEGIN");

    // Check duplicate X-GitHub-Delivery
    const existingDelivery = await client.query<{ id: string }>(
      `SELECT id FROM public.webhook_deliveries WHERE github_delivery_id = $1 LIMIT 1`,
      [deliveryId],
    );
    if (existingDelivery.rows.length > 0) {
      await client.query("ROLLBACK");
      return {
        status: 200,
        message: "Duplicate webhook delivery acknowledged.",
        outcome: "duplicate",
      };
    }

    if (eventType === "pull_request") {
      const check = shouldAnalyzePullRequest(payload);
      if (!check.analyze || !check.parsed) {
        await client.query(
          `INSERT INTO public.webhook_deliveries (github_delivery_id, event_type, action, outcome)
           VALUES ($1, $2, $3, 'ignored_noop')`,
          [deliveryId, eventType, String(payload.action ?? "")],
        );
        await client.query("COMMIT");
        return {
          status: 200,
          message: "Non-merged pull request event acknowledged as no-op.",
          outcome: "ignored_noop",
        };
      }

      const prData = check.parsed;
      const repoRes = await client.query<{
        id: string;
        active_subscriber_count: number;
        installation_github_id: number;
      }>(
        `SELECT r.id, r.active_subscriber_count, gi.github_installation_id AS installation_github_id
         FROM public.github_repositories r
         JOIN public.github_installations gi ON gi.id = r.installation_id
         WHERE r.github_repo_id = $1 AND r.is_active = true AND gi.is_active = true
         LIMIT 1`,
        [prData.repository.id],
      );

      if (repoRes.rows.length === 0 || repoRes.rows[0].active_subscriber_count <= 0) {
        await client.query(
          `INSERT INTO public.webhook_deliveries (github_delivery_id, event_type, action, outcome)
           VALUES ($1, $2, $3, 'ignored_noop')`,
          [deliveryId, eventType, prData.action],
        );
        await client.query("COMMIT");
        return {
          status: 200,
          message: "Repository has no active subscribers; acknowledged as no-op.",
          outcome: "ignored_noop",
        };
      }

      const repoRow = repoRes.rows[0];

      // Check existing canonical PR or purged tombstone (ADR-026)
      const existingPr = await client.query<{
        id: string;
        lifecycle_state: string;
      }>(
        `SELECT id, lifecycle_state FROM public.canonical_prs
         WHERE canonical_repo_id = $1 AND pr_number = $2 AND head_sha = $3
         LIMIT 1`,
        [repoRow.id, prData.pull_request.number, prData.pull_request.head.sha],
      );

      if (existingPr.rows.length > 0) {
        const outcome =
          existingPr.rows[0].lifecycle_state === "purged"
            ? "tombstone_noop"
            : "duplicate";
        await client.query(
          `INSERT INTO public.webhook_deliveries (
             github_delivery_id, event_type, action, canonical_repo_id, canonical_pr_id, outcome
           ) VALUES ($1, $2, $3, $4, $5, $6)`,
          [
            deliveryId,
            eventType,
            prData.action,
            repoRow.id,
            existingPr.rows[0].id,
            outcome,
          ],
        );
        await client.query("COMMIT");
        return {
          status: 200,
          message: "Canonical PR already processed or purged; no-op.",
          outcome,
        };
      }

      const insertedPr = await client.query<{ id: string }>(
        `INSERT INTO public.canonical_prs (
           canonical_repo_id, pr_number, title, html_url, base_branch, head_branch,
           head_sha, author_github_login, merged_by_github_login, merged_at
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, COALESCE($10::timestamptz, now()))
         RETURNING id`,
        [
          repoRow.id,
          prData.pull_request.number,
          prData.pull_request.title.slice(0, 500),
          prData.pull_request.html_url,
          prData.pull_request.base.ref,
          prData.pull_request.head.ref,
          prData.pull_request.head.sha,
          prData.pull_request.user?.login ?? "unknown",
          prData.pull_request.merged_by?.login ?? null,
          prData.pull_request.merged_at ?? null,
        ],
      );

      const canonicalPrId = insertedPr.rows[0].id;

      const insertedReport = await client.query<{ id: string }>(
        `INSERT INTO public.pr_reports (
           canonical_pr_id, version, is_latest, supersedes_report_id, status
         )
         VALUES ($1, 1, true, NULL, 'queued')
         RETURNING id`,
        [canonicalPrId],
      );
      const reportId = insertedReport.rows[0].id;

      // Grant canonical PR access links to all currently active subscribers
      await client.query(
        `INSERT INTO public.user_report_access (user_id, canonical_pr_id, last_accessed_at)
         SELECT user_id, $1, now()
         FROM public.user_repo_subscriptions
         WHERE canonical_repo_id = $2 AND enabled = true AND status = 'active'
         ON CONFLICT (user_id, canonical_pr_id) DO NOTHING`,
        [canonicalPrId, repoRow.id],
      );

      await client.query(
        `INSERT INTO public.webhook_deliveries (
           github_delivery_id, event_type, action, canonical_repo_id, canonical_pr_id, outcome
         ) VALUES ($1, $2, $3, $4, $5, 'queued')`,
        [deliveryId, eventType, prData.action, repoRow.id, canonicalPrId],
      );

      // Enqueue SQS BEFORE COMMIT so SQS unavailability rolls back and triggers 503 retry (ADR-020)
      await enqueueAnalysisJob({
        jobType: "analyze_pr",
        reportId,
        canonicalPrId,
        canonicalRepoId: repoRow.id,
        githubInstallationId:
          prData.installation?.id ?? repoRow.installation_github_id,
        owner: prData.repository.owner.login,
        repo: prData.repository.name,
        prNumber: prData.pull_request.number,
        headSha: prData.pull_request.head.sha,
        version: 1,
        traceId,
      });

      await client.query("COMMIT");
      return {
        status: 202,
        message: "Merged pull request queued for analysis.",
        outcome: "queued",
      };
    }

    // Handle lifecycle events: installation, installation_repositories, member, team, repository
    await handleLifecycleEvent(client, eventType, payload);
    await client.query(
      `INSERT INTO public.webhook_deliveries (github_delivery_id, event_type, action, outcome)
       VALUES ($1, $2, $3, 'lifecycle_processed')`,
      [deliveryId, eventType, String(payload.action ?? "")],
    );
    await client.query("COMMIT");
    return {
      status: 200,
      message: "Lifecycle webhook processed.",
      outcome: "lifecycle_processed",
    };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => undefined);
    if (err instanceof Error && err.name === "AppError") {
      throw err;
    }
    throw Errors.serviceUnavailable(
      "Webhook persistence or queue dispatch failed.",
    );
  } finally {
    client.release();
  }
}

async function handleLifecycleEvent(
  client: import("pg").PoolClient,
  eventType: string,
  payload: Record<string, unknown>,
): Promise<void> {
  const action = String(payload.action ?? "");
  const installation = payload.installation as { id?: number } | undefined;
  const repo = payload.repository as { id?: number } | undefined;

  if (eventType === "installation" && installation?.id) {
    if (action === "deleted" || action === "suspend") {
      await client.query(
        `UPDATE public.github_installations
         SET is_active = false,
             suspended_at = CASE WHEN $2 = 'suspend' THEN now() ELSE suspended_at END,
             updated_at = now()
         WHERE github_installation_id = $1`,
        [installation.id, action],
      );
      await client.query(
        `UPDATE public.user_repo_subscriptions urs
         SET enabled = false, status = 'installation_removed', updated_at = now()
         FROM public.github_repositories gr
         JOIN public.github_installations gi ON gi.id = gr.installation_id
         WHERE urs.canonical_repo_id = gr.id
           AND gi.github_installation_id = $1
           AND urs.enabled = true`,
        [installation.id],
      );
    } else if (action === "unsuspend") {
      await client.query(
        `UPDATE public.github_installations
         SET is_active = true, suspended_at = NULL, updated_at = now()
         WHERE github_installation_id = $1`,
        [installation.id],
      );
    }
  }

  if (eventType === "installation_repositories" && installation?.id) {
    const removed = (payload.repositories_removed as Array<{ id?: number }>) ?? [];
    const removedIds = removed.map((r) => r.id).filter((id): id is number => typeof id === "number");
    if (removedIds.length > 0) {
      await client.query(
        `UPDATE public.github_repositories
         SET is_active = false, active_subscriber_count = 0, updated_at = now()
         WHERE github_repo_id = ANY($1::bigint[])`,
        [removedIds],
      );
      await client.query(
        `UPDATE public.user_repo_subscriptions urs
         SET enabled = false, status = 'installation_removed', updated_at = now()
         FROM public.github_repositories gr
         WHERE urs.canonical_repo_id = gr.id
           AND gr.github_repo_id = ANY($1::bigint[])
           AND urs.enabled = true`,
        [removedIds],
      );
    }
  }

  if (
    eventType === "repository" &&
    repo?.id &&
    (action === "deleted" || action === "archived")
  ) {
    await client.query(
      `UPDATE public.github_repositories
       SET is_active = false, active_subscriber_count = 0, updated_at = now()
       WHERE github_repo_id = $1`,
      [repo.id],
    );
    await client.query(
      `UPDATE public.user_repo_subscriptions urs
       SET enabled = false, status = 'installation_removed', updated_at = now()
       FROM public.github_repositories gr
       WHERE urs.canonical_repo_id = gr.id
         AND gr.github_repo_id = $1
         AND urs.enabled = true`,
      [repo.id],
    );
  }

  if ((eventType === "member" || eventType === "team") && repo?.id) {
    // Mark permissions stale so next reactive check / sync refreshes exact roles
    await client.query(
      `UPDATE public.github_repositories
       SET last_synced_at = now() - interval '7 hours', updated_at = now()
       WHERE github_repo_id = $1`,
      [repo.id],
    );
  }
}

export async function emitWebhookLatencyMetric(latencyMs: number): Promise<void> {
  await publishMetric("WebhookAckLatencyMs", latencyMs, "Milliseconds").catch(
    () => undefined,
  );
}
