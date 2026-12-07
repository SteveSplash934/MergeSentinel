import type { ReportPayloadV1 } from "@/lib/analysis/schema";
import { logSanitized } from "@/lib/api/logger";
import { publishMetric } from "@/lib/aws/metrics";
import type { EmailJobMessage } from "@/lib/aws/sqs";
import { getPgPool } from "@/lib/db/client";
import type { RiskLevel } from "@/lib/db/types";
import { sendEmailViaResend } from "@/lib/email/resend-client";
import {
  buildReleaseBriefEmail,
  shouldDeliverEmail,
} from "@/lib/email/template";
import { requireEnvVar } from "@/lib/env";

interface SqsRecord {
  messageId: string;
  body: string;
}

const MAX_EMAIL_ATTEMPTS = 3;

export async function processEmailJob(msg: EmailJobMessage): Promise<void> {
  const pool = getPgPool();
  const appUrl = requireEnvVar("NEXT_PUBLIC_APP_URL").replace(/\/$/, "");

  const reportRes = await pool.query<{
    status: string;
    overall_risk: RiskLevel | null;
    report_payload: ReportPayloadV1 | null;
    repo_full_name: string;
    pr_number: number;
    title: string;
    html_url: string;
  }>(
    `SELECT
       pr.status,
       pr.overall_risk,
       pr.report_payload,
       gr.full_name AS repo_full_name,
       cp.pr_number,
       cp.title,
       cp.html_url
     FROM public.pr_reports pr
     JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
     JOIN public.github_repositories gr ON gr.id = cp.canonical_repo_id
     WHERE pr.id = $1
       AND cp.lifecycle_state <> 'purged'
     LIMIT 1`,
    [msg.reportId],
  );

  const report = reportRes.rows[0];
  if (!report || !report.report_payload || !report.overall_risk) {
    return;
  }

  // Fetch active merge-time subscribers & their registered user recipients (ADR-009, ADR-015)
  const subsRes = await pool.query<{
    email_enabled: boolean;
    min_risk_level: RiskLevel;
    recipient_user_id: string;
    recipient_email: string;
  }>(
    `SELECT DISTINCT
       urs.email_enabled,
       urs.min_risk_level,
       u.id AS recipient_user_id,
       u.email AS recipient_email
     FROM public.user_repo_subscriptions urs
     JOIN public.subscription_recipients sr ON sr.subscription_id = urs.id
     JOIN public."user" u ON u.id = sr.user_id
     WHERE urs.canonical_repo_id = $1
       AND urs.enabled = true
       AND urs.status = 'active'`,
    [msg.canonicalRepoId],
  );

  const eligibleRecipients = new Map<string, string>();
  for (const row of subsRes.rows) {
    if (
      shouldDeliverEmail({
        emailEnabled: row.email_enabled,
        reportRisk: report.overall_risk,
        minRiskLevel: row.min_risk_level,
      })
    ) {
      eligibleRecipients.set(row.recipient_user_id, row.recipient_email);
    }
  }

  if (eligibleRecipients.size === 0) {
    return;
  }

  const emailContent = buildReleaseBriefEmail({
    repoFullName: report.repo_full_name,
    prNumber: report.pr_number,
    prTitle: report.title,
    prUrl: report.html_url,
    dashboardUrl: `${appUrl}/reports/${msg.reportId}`,
    reportStatus: report.status,
    payload: report.report_payload,
  });

  let anyRetryableFailure = false;

  for (const [recipientUserId, recipientEmail] of eligibleRecipients.entries()) {
    // Upsert delivery intent
    const delivRes = await pool.query<{
      id: string;
      status: string;
      attempt_count: number;
    }>(
      `INSERT INTO public.report_deliveries (report_id, recipient_user_id, status, attempt_count)
       VALUES ($1, $2, 'pending', 0)
       ON CONFLICT (report_id, recipient_user_id) DO UPDATE SET
         updated_at = now()
       RETURNING id, status, attempt_count`,
      [msg.reportId, recipientUserId],
    );

    const delivery = delivRes.rows[0];
    if (delivery.status === "sent" || delivery.attempt_count >= MAX_EMAIL_ATTEMPTS) {
      continue;
    }

    try {
      await sendEmailViaResend({
        to: recipientEmail,
        subject: emailContent.subject,
        html: emailContent.html,
        text: emailContent.text,
      });

      await pool.query(
        `UPDATE public.report_deliveries
         SET status = 'sent', attempt_count = attempt_count + 1, last_error_code = NULL, sent_at = now(), updated_at = now()
         WHERE id = $1`,
        [delivery.id],
      );

      logSanitized("info", "email_delivery_sent", {
        trace_id: msg.traceId,
        report_id: msg.reportId,
        delivery_id: delivery.id,
        pipeline_status: "sent",
      });
    } catch (err) {
      const nextAttempts = delivery.attempt_count + 1;
      const errorCode =
        err instanceof Error ? err.message.slice(0, 80) : "RESEND_ERROR";

      await pool.query(
        `UPDATE public.report_deliveries
         SET status = 'failed', attempt_count = $2, last_error_code = $3, updated_at = now()
         WHERE id = $1`,
        [delivery.id, nextAttempts, errorCode],
      );

      await publishMetric("WorkerErrors", 1, "Count", {
        Worker: "email",
      }).catch(() => undefined);

      logSanitized("error", "email_delivery_failed", {
        trace_id: msg.traceId,
        report_id: msg.reportId,
        delivery_id: delivery.id,
        pipeline_status: "failed",
        error_code: errorCode,
      });

      if (nextAttempts < MAX_EMAIL_ATTEMPTS) {
        anyRetryableFailure = true;
      }
    }
  }

  if (anyRetryableFailure) {
    throw new Error("EMAIL_DELIVERY_RETRY_NEEDED");
  }
}

export async function handler(event: { Records: SqsRecord[] }) {
  const batchItemFailures: Array<{ itemIdentifier: string }> = [];

  for (const record of event.Records) {
    try {
      const msg = JSON.parse(record.body) as EmailJobMessage;
      await processEmailJob(msg);
    } catch {
      batchItemFailures.push({ itemIdentifier: record.messageId });
    }
  }

  return { batchItemFailures };
}
