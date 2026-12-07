import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { CircuitBreaker } from "@/lib/aws/circuit-breaker";
import { publishMetric } from "@/lib/aws/metrics";
import { requireEnvVar } from "@/lib/env";
import { buildSystemPrompt, buildUserPrompt, type PromptBuildInput } from "./prompt";
import { validateStructuredReport, type ReportPayloadV1 } from "./schema";

let bedrockClient: BedrockRuntimeClient | null = null;

function getBedrockClient(): BedrockRuntimeClient {
  if (bedrockClient) return bedrockClient;
  bedrockClient = new BedrockRuntimeClient({
    region: requireEnvVar("AWS_REGION"),
  });
  return bedrockClient;
}

function extractJsonText(raw: string): unknown {
  const trimmed = raw.trim();
  const stripped = trimmed
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();
  return JSON.parse(stripped);
}

export interface BedrockAnalysisResult {
  payload: ReportPayloadV1;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
}

async function invokeModelOnce(
  modelId: string,
  input: PromptBuildInput,
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const client = getBedrockClient();
  const res = await client.send(
    new ConverseCommand({
      modelId,
      system: [{ text: buildSystemPrompt(input.schemaVersion) }],
      messages: [
        {
          role: "user",
          content: [{ text: buildUserPrompt(input) }],
        },
      ],
      inferenceConfig: {
        maxTokens: 4096,
        temperature: 0.1,
      },
    }),
  );

  const text =
    res.output?.message?.content
      ?.map((b) => ("text" in b && b.text ? b.text : ""))
      .join("") ?? "";

  return {
    text,
    inputTokens: res.usage?.inputTokens ?? 0,
    outputTokens: res.usage?.outputTokens ?? 0,
  };
}

/**
 * Runs Bedrock structured analysis with DynamoDB circuit breaker,
 * runtime Zod schema validation, bounded retries, and fallback model support (ADR-017, ADR-028).
 */
export async function analyzeDiffWithBedrock(
  input: PromptBuildInput,
  breaker = new CircuitBreaker(),
): Promise<BedrockAnalysisResult> {
  const primaryModel = requireEnvVar("BEDROCK_MODEL_ID");
  const fallbackModel = process.env.BEDROCK_FALLBACK_MODEL_ID?.trim();
  const models = fallbackModel && fallbackModel !== primaryModel
    ? [primaryModel, primaryModel, fallbackModel]
    : [primaryModel, primaryModel];

  let lastReason = "Model returned invalid structured JSON.";

  for (const modelId of models) {
    try {
      const response = await breaker.execute("bedrock", () =>
        invokeModelOnce(modelId, input),
      );

      const parsedJson = extractJsonText(response.text);
      const validation = validateStructuredReport(
        parsedJson,
        input.analyzedPaths,
        input.schemaVersion,
      );

      if (validation.ok) {
        await publishMetric("BedrockInputTokens", response.inputTokens, "Count").catch(
          () => undefined,
        );
        await publishMetric("BedrockOutputTokens", response.outputTokens, "Count").catch(
          () => undefined,
        );
        return {
          payload: validation.data,
          modelId,
          inputTokens: response.inputTokens,
          outputTokens: response.outputTokens,
        };
      }

      lastReason = validation.reason;
    } catch (err) {
      lastReason = err instanceof Error ? err.name : "BedrockError";
    }
  }

  throw new Error(`BEDROCK_ANALYSIS_FAILED:${lastReason}`);
}
