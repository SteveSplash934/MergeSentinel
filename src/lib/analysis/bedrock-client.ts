import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { AppError } from "@/lib/api/errors";
import { CircuitBreaker } from "@/lib/aws/circuit-breaker";
import { publishMetric } from "@/lib/aws/metrics";
import { requireEnvVar } from "@/lib/env";
import { buildSystemPrompt, buildUserPrompt, type PromptBuildInput } from "./prompt";
import { validateStructuredReport, type ReportPayloadV1 } from "./schema";

export type BedrockDiagnosticCode =
  | "BEDROCK_NOT_AUTHORIZED"
  | "BEDROCK_MODEL_UNAVAILABLE"
  | "BEDROCK_RATE_LIMITED"
  | "BEDROCK_CIRCUIT_OPEN"
  | "BEDROCK_SCHEMA_INVALID"
  | "BEDROCK_ANALYSIS_FAILED";

const NON_RETRYABLE_AWS_ERRORS = new Set([
  "AccessDeniedException",
  "ValidationException",
  "ResourceNotFoundException",
]);

export interface BedrockSender {
  send(command: ConverseCommand): Promise<ConverseCommandOutput>;
}

/**
 * Typed Bedrock failure that preserves sanitized AWS exception names and
 * operator diagnostic codes without exposing prompts, diffs, or ARNs (ADR-018).
 */
export class BedrockAnalysisError extends Error {
  constructor(
    public readonly diagnosticCode: BedrockDiagnosticCode,
    public readonly errorType: string,
    public readonly modelId: string,
    public readonly httpStatusCode?: number,
    detail?: string,
  ) {
    super(
      detail
        ? `${diagnosticCode}:${errorType}:${detail}`
        : `${diagnosticCode}:${errorType}`,
    );
    this.name = "BedrockAnalysisError";
  }
}

interface ClassifiedBedrockFailure {
  diagnosticCode: BedrockDiagnosticCode;
  errorType: string;
  httpStatusCode?: number;
  retrySameModel: boolean;
  tryFallback: boolean;
  detail?: string;
}

function classifyBedrockFailure(err: unknown): ClassifiedBedrockFailure {
  if (err instanceof AppError && err.code === "SERVICE_UNAVAILABLE") {
    return {
      diagnosticCode: "BEDROCK_CIRCUIT_OPEN",
      errorType: "CircuitOpenError",
      httpStatusCode: err.status,
      retrySameModel: false,
      tryFallback: false,
      detail: err.message,
    };
  }

  if (err instanceof SyntaxError) {
    return {
      diagnosticCode: "BEDROCK_SCHEMA_INVALID",
      errorType: "JsonParseError",
      retrySameModel: true,
      tryFallback: true,
      detail: "Model response was not valid JSON.",
    };
  }

  const errorType = err instanceof Error && err.name ? err.name : "BedrockError";
  const httpStatusCode =
    typeof err === "object" &&
    err !== null &&
    "$metadata" in err &&
    typeof (err as { $metadata?: { httpStatusCode?: unknown } }).$metadata
      ?.httpStatusCode === "number"
      ? (err as { $metadata: { httpStatusCode: number } }).$metadata.httpStatusCode
      : undefined;

  if (errorType === "AccessDeniedException" || errorType === "ValidationException") {
    return {
      diagnosticCode: "BEDROCK_NOT_AUTHORIZED",
      errorType,
      httpStatusCode,
      retrySameModel: false,
      tryFallback: true,
    };
  }

  if (errorType === "ResourceNotFoundException") {
    return {
      diagnosticCode: "BEDROCK_MODEL_UNAVAILABLE",
      errorType,
      httpStatusCode,
      retrySameModel: false,
      tryFallback: true,
    };
  }

  if (errorType === "ThrottlingException") {
    return {
      diagnosticCode: "BEDROCK_RATE_LIMITED",
      errorType,
      httpStatusCode,
      retrySameModel: true,
      tryFallback: true,
    };
  }

  return {
    diagnosticCode: "BEDROCK_ANALYSIS_FAILED",
    errorType,
    httpStatusCode,
    retrySameModel: !NON_RETRYABLE_AWS_ERRORS.has(errorType),
    tryFallback: true,
  };
}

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
  client: BedrockSender,
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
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
 * runtime Zod schema validation, bounded retries on transient failures,
 * and fallback model support (ADR-017, ADR-028).
 */
export async function analyzeDiffWithBedrock(
  input: PromptBuildInput,
  breaker = new CircuitBreaker(),
  client?: BedrockSender,
): Promise<BedrockAnalysisResult> {
  const sender = client ?? getBedrockClient();
  const primaryModel = requireEnvVar("BEDROCK_MODEL_ID");
  const fallbackModel = process.env.BEDROCK_FALLBACK_MODEL_ID?.trim();
  const modelPlan: Array<{ modelId: string; maxAttempts: number }> = [
    { modelId: primaryModel, maxAttempts: 2 },
  ];
  if (fallbackModel && fallbackModel !== primaryModel) {
    modelPlan.push({ modelId: fallbackModel, maxAttempts: 1 });
  }

  let lastFailure: ClassifiedBedrockFailure = {
    diagnosticCode: "BEDROCK_SCHEMA_INVALID",
    errorType: "SchemaValidationError",
    retrySameModel: true,
    tryFallback: true,
    detail: "Model returned invalid structured JSON.",
  };
  let lastModelId = primaryModel;

  for (const step of modelPlan) {
    for (let attempt = 1; attempt <= step.maxAttempts; attempt += 1) {
      lastModelId = step.modelId;
      try {
        const response = await breaker.execute("bedrock", () =>
          invokeModelOnce(step.modelId, input, sender),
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
            modelId: step.modelId,
            inputTokens: response.inputTokens,
            outputTokens: response.outputTokens,
          };
        }

        lastFailure = {
          diagnosticCode: "BEDROCK_SCHEMA_INVALID",
          errorType: "SchemaValidationError",
          retrySameModel: true,
          tryFallback: true,
          detail: validation.reason,
        };
      } catch (err) {
        lastFailure = classifyBedrockFailure(err);
        if (!lastFailure.tryFallback) {
          throw new BedrockAnalysisError(
            lastFailure.diagnosticCode,
            lastFailure.errorType,
            lastModelId,
            lastFailure.httpStatusCode,
            lastFailure.detail,
          );
        }
        if (!lastFailure.retrySameModel) {
          break;
        }
      }
    }
  }

  throw new BedrockAnalysisError(
    lastFailure.diagnosticCode,
    lastFailure.errorType,
    lastModelId,
    lastFailure.httpStatusCode,
    lastFailure.detail,
  );
}
