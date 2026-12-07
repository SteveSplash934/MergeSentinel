import { Errors } from "@/lib/api/errors";
import { withApiHandler } from "@/lib/api/handler";
import { verifyGitHubWebhookSignature } from "@/lib/github/webhook-verify";
import {
  emitWebhookLatencyMetric,
  processVerifiedWebhook,
} from "@/lib/github/webhook-handlers";

export const POST = withApiHandler(async (req, ctx) => {
  const startedAt = Date.now();
  const rawBuffer = Buffer.from(await req.arrayBuffer());
  const signature = req.headers.get("x-hub-signature-256");

  // Verify HMAC-SHA256 BEFORE parsing or trusting payload contents (ADR-027)
  if (!verifyGitHubWebhookSignature(rawBuffer, signature)) {
    throw Errors.unauthorized("Invalid or missing GitHub webhook signature.");
  }

  const deliveryId = req.headers.get("x-github-delivery")?.trim();
  const eventType = req.headers.get("x-github-event")?.trim();
  if (!deliveryId || !eventType) {
    throw Errors.validation([
      { field: "headers", message: "Missing X-GitHub-Delivery or X-GitHub-Event." },
    ]);
  }

  let payload: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawBuffer.toString("utf8"));
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      throw new Error("not object");
    }
    payload = parsed as Record<string, unknown>;
  } catch {
    throw Errors.malformedJson("Webhook body must be a JSON object.");
  }

  const result = await processVerifiedWebhook({
    deliveryId,
    eventType,
    payload,
    traceId: ctx.traceId,
  });

  await emitWebhookLatencyMetric(Date.now() - startedAt);

  return {
    status: result.status,
    message: result.message,
    data: { outcome: result.outcome },
  };
});
