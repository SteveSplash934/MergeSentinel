import { ChangeMessageVisibilityCommand, SQSClient } from "@aws-sdk/client-sqs";
import {
  BedrockAnalysisError,
  analyzeDiffWithBedrock,
} from "@/lib/analysis/bedrock-client";
import { filterAndBudgetDiff } from "@/lib/analysis/diff-filter";
import { logSanitized } from "@/lib/api/logger";
import { CircuitBreaker } from "@/lib/aws/circuit-breaker";
import { publishMetric } from "@/lib/aws/metrics";
import {
  enqueueEmailDeliveryJob,
  type AnalysisJobMessage,
} from "@/lib/aws/sqs";
import { getPgPool } from "@/lib/db/client";
import { getNumericEnv, requireEnvVar } from "@/lib/env";
import { mintInstallationToken } from "@/lib/github/app-auth";
import { fetchPullRequestDiff } from "@/lib/github/client";

interface SqsEventRecord {
  messageId: string;
  receiptHandle: string;
  body: string;
}

interface SqsEvent {
  Records: SqsEventRecord[];
}

const sqs = new SQSClient({ region: process.env.AWS_REGION || "us-east-2" });

export async function processAnalysisMessage(
  msg: AnalysisJobMessage,
  receiptHandle?: string,
): Promise<void> {
  const startedAt = Date.now();
  const pool = getPgPool();
  const breaker = new CircuitBreaker();

  const maxDiffBytes = getNumericEnv("MAX_DIFF_BYTES", 524288);
  const maxInputTokens = getNumericEnv("MAX_INPUT_TOKENS_PER_PR", 60000);
  const maxRepoDaily = getNumericEnv("MAX_ANALYSES_PER_REPO_DAY", 25);
  const schemaVersion = requireEnvVar("PROMPT_SCHEMA_VERSION");

  // 1. Check daily repository cap (ADR-029)
  const capRes = await pool.query<{ cnt: string }>(
    `SELECT count(*)::text AS cnt
     FROM public.pr_reports pr
     JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
     WHERE cp.canonical_repo_id = $1
       AND pr.created_at >= now() - interval '24 hours'
       AND pr.status IN ('analyzing', 'completed', 'partial')`,
    [msg.canonicalRepoId],
  );

  if (Number(capRes.rows[0]?.cnt ?? "0") >= maxRepoDaily) {
    await pool.query(
      `UPDATE public.pr_reports SET status = 'delayed', error_code = 'DAILY_REPO_CAP_REACHED' WHERE id = $1`,
      [msg.reportId],
    );
    if (receiptHandle) {
      await sqs
        .send(
          new ChangeMessageVisibilityCommand({
            QueueUrl: requireEnvVar("AWS_SQS_ANALYSIS_QUEUE_URL"),
            ReceiptHandle: receiptHandle,
            VisibilityTimeout: 600,
          }),
        )
        .catch(() => undefined);
    }
    throw new Error("DAILY_REPO_CAP_REACHED");
  }

  // 2. Mark analyzing
  const metaRes = await pool.query<{
    title: string;
    base_branch: string;
    head_branch: string;
    full_name: string;
  }>(
    `UPDATE public.pr_reports
     SET status = 'analyzing', started_at = COALESCE(started_at, now())
     WHERE id = $1
     RETURNING (SELECT title FROM public.canonical_prs WHERE id = $2) AS title,
               (SELECT base_branch FROM public.canonical_prs WHERE id = $2) AS base_branch,
               (SELECT head_branch FROM public.canonical_prs WHERE id = $2) AS head_branch,
               (SELECT full_name FROM public.github_repositories WHERE id = $3) AS full_name`,
    [msg.reportId, msg.canonicalPrId, msg.canonicalRepoId],
  );

  const meta = metaRes.rows[0];
  if (!meta) {
    throw new Error("REPORT_OR_PR_NOT_FOUND");
  }

  try {
    // 3. Mint short-lived installation token and fetch diff transiently in memory (ADR-010)
    const instToken = await breaker.execute("github", () =>
      mintInstallationToken(msg.githubInstallationId),
    );
    const rawDiff = await breaker.execute("github", () =>
      fetchPullRequestDiff(instToken, msg.owner, msg.repo, msg.prNumber),
    );

    const filtered = filterAndBudgetDiff(rawDiff, maxDiffBytes, maxInputTokens);

    // 4. Analyze via Bedrock with structured schema validation and optional LLM fallback
    const result = await analyzeDiffWithBedrock(
      {
        schemaVersion,
        repoFullName: meta.full_name,
        prNumber: msg.prNumber,
        title: meta.title,
        baseBranch: meta.base_branch,
        headBranch: meta.head_branch,
        analyzedPaths: filtered.analyzedPaths,
        diffText: filtered.diffText,
        isPartial: filtered.isPartial,
      },
      breaker,
      undefined,
      { traceId: msg.traceId },
    );

    const finalStatus = filtered.isPartial ? "partial" : "completed";

    // 5. Commit report monotonically (ADR-024)
    await pool.query(
      `SELECT public.commit_report_completion($1, $2, $3, $4::jsonb, $5::jsonb, $6, $7, $8, $9, NULL)`,
      [
        msg.reportId,
        finalStatus,
        result.payload.overall_risk,
        JSON.stringify(result.payload),
        filtered.partialMetadata ? JSON.stringify(filtered.partialMetadata) : null,
        result.modelId,
        schemaVersion,
        result.inputTokens,
        result.outputTokens,
      ],
    );

    // 6. Enqueue decoupled email fan-out ONLY after canonical report commit (ADR-005)
    await enqueueEmailDeliveryJob({
      jobType: "send_report_emails",
      reportId: msg.reportId,
      canonicalPrId: msg.canonicalPrId,
      canonicalRepoId: msg.canonicalRepoId,
      traceId: msg.traceId,
    });

    await publishMetric(
      "AnalysisCompletionLatencyMs",
      Date.now() - startedAt,
      "Milliseconds",
    ).catch(() => undefined);

    logSanitized("info", "analysis_completed", {
      trace_id: msg.traceId,
      report_id: msg.reportId,
      repo_id: msg.canonicalRepoId,
      pipeline_status: finalStatus,
      token_count: result.inputTokens + result.outputTokens,
      latency_ms: Date.now() - startedAt,
      llm_provider: result.provider,
      model_id: result.modelId,
    });
  } catch (err) {
    const errorCode =
      err instanceof BedrockAnalysisError
        ? err.diagnosticCode
        : err instanceof Error && err.message.startsWith("BEDROCK_")
          ? "BEDROCK_ANALYSIS_FAILED"
          : "ANALYSIS_WORKER_ERROR";
    const errorType =
      err instanceof BedrockAnalysisError
        ? err.errorType
        : err instanceof Error
          ? err.name
          : "UnknownError";

    await pool
      .query(
        `SELECT public.commit_report_completion($1, 'failed', NULL, NULL, NULL, NULL, $2, NULL, NULL, $3)`,
        [msg.reportId, schemaVersion, errorCode],
      )
      .catch(() => undefined);

    await publishMetric("WorkerErrors", 1, "Count", {
      Worker: "analysis",
    }).catch(() => undefined);

    logSanitized("error", "analysis_failed", {
      trace_id: msg.traceId,
      report_id: msg.reportId,
      repo_id: msg.canonicalRepoId,
      pipeline_status: "failed",
      error_code: errorCode,
      error_type: errorType,
    });

    throw err;
  }
}

export async function handler(event: SqsEvent) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];

  for (const record of event.Records) {
    try {
      const msg = JSON.parse(record.body) as AnalysisJobMessage;
      await processAnalysisMessage(msg, record.receiptHandle);
    } catch {
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
