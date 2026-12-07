import { SendMessageCommand, SQSClient } from "@aws-sdk/client-sqs";
import { Errors } from "@/lib/api/errors";
import { requireEnvVar } from "@/lib/env";

let sqsClient: SQSClient | null = null;

function getSqsClient(): SQSClient {
  if (sqsClient) return sqsClient;
  sqsClient = new SQSClient({
    region: requireEnvVar("AWS_REGION"),
    requestHandler: { requestTimeout: 5000 } as never,
  });
  return sqsClient;
}

export interface AnalysisJobMessage {
  jobType: "analyze_pr";
  reportId: string;
  canonicalPrId: string;
  canonicalRepoId: string;
  githubInstallationId: number;
  owner: string;
  repo: string;
  prNumber: number;
  headSha: string;
  version: number;
  traceId: string;
}

export interface EmailJobMessage {
  jobType: "send_report_emails";
  reportId: string;
  canonicalPrId: string;
  canonicalRepoId: string;
  traceId: string;
}

export async function enqueueAnalysisJob(
  msg: AnalysisJobMessage,
  delaySeconds = 0,
): Promise<string> {
  const queueUrl = requireEnvVar("AWS_SQS_ANALYSIS_QUEUE_URL");
  try {
    const res = await getSqsClient().send(
      new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify(msg),
        DelaySeconds: Math.min(900, Math.max(0, delaySeconds)),
        MessageAttributes: {
          traceId: { DataType: "String", StringValue: msg.traceId },
        },
      }),
    );
    if (!res.MessageId) {
      throw new Error("SQS returned empty MessageId");
    }
    return res.MessageId;
  } catch {
    throw Errors.serviceUnavailable(
      "Unable to enqueue PR analysis job to processing queue.",
    );
  }
}

export async function enqueueEmailDeliveryJob(
  msg: EmailJobMessage,
  delaySeconds = 0,
): Promise<string> {
  const queueUrl = requireEnvVar("AWS_SQS_EMAIL_QUEUE_URL");
  try {
    const res = await getSqsClient().send(
      new SendMessageCommand({
        QueueUrl: queueUrl,
        MessageBody: JSON.stringify(msg),
        DelaySeconds: Math.min(900, Math.max(0, delaySeconds)),
        MessageAttributes: {
          traceId: { DataType: "String", StringValue: msg.traceId },
        },
      }),
    );
    if (!res.MessageId) {
      throw new Error("SQS returned empty MessageId");
    }
    return res.MessageId;
  } catch {
    throw Errors.serviceUnavailable(
      "Unable to enqueue email delivery job to email queue.",
    );
  }
}
