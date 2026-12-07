import {
  BedrockRuntimeClient,
  ConverseCommand,
  type ConverseCommandOutput,
} from "@aws-sdk/client-bedrock-runtime";
import { AppError } from "@/lib/api/errors";
import { logSanitized } from "@/lib/api/logger";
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
  provider: string;
}

export interface AnalyzeDiffOptions {
  traceId?: string;
  fetchImpl?: typeof fetch;
  fallbackTimeoutMs?: number;
}

interface OpenAiChatCompletionsResponse {
  choices?: Array<{
    message?: {
      content?: string | Array<{ type?: string; text?: string }>;
    };
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
  };
}

function getSafeHost(baseUrl: string): string {
  try {
    return new URL(baseUrl).hostname || "openai-compatible";
  } catch {
    return "openai-compatible";
  }
}

async function finalizeValidatedResponse(
  rawText: string,
  inputTokens: number,
  outputTokens: number,
  modelId: string,
  input: PromptBuildInput,
  provider: string,
): Promise<{ ok: true; result: BedrockAnalysisResult } | { ok: false; failure: ClassifiedBedrockFailure }> {
  const parsedJson = extractJsonText(rawText);
  const validation = validateStructuredReport(
    parsedJson,
    input.analyzedPaths,
    input.schemaVersion,
  );

  if (validation.ok) {
    await publishMetric("BedrockInputTokens", inputTokens, "Count").catch(
      () => undefined,
    );
    await publishMetric("BedrockOutputTokens", outputTokens, "Count").catch(
      () => undefined,
    );
    return {
      ok: true,
      result: {
        payload: validation.data,
        modelId,
        inputTokens,
        outputTokens,
        provider,
      },
    };
  }

  return {
    ok: false,
    failure: {
      diagnosticCode: "BEDROCK_SCHEMA_INVALID",
      errorType: "SchemaValidationError",
      retrySameModel: true,
      tryFallback: true,
      detail: validation.reason,
    },
  };
}

async function invokeOpenAiCompatibleFallback(
  input: PromptBuildInput,
  options?: AnalyzeDiffOptions,
): Promise<BedrockAnalysisResult> {
  const apiKey = process.env.LLM_FALLBACK_API_KEY?.trim();
  const baseUrl = process.env.LLM_FALLBACK_BASE_URL?.trim();
  const model = process.env.LLM_FALLBACK_MODEL?.trim();

  if (!apiKey || !baseUrl || !model) {
    throw new Error("LLM_FALLBACK_NOT_CONFIGURED");
  }

  const normalizedBase = baseUrl.replace(/\/+$/, "");
  const providerHost = getSafeHost(normalizedBase);
  const fetchFn = options?.fetchImpl ?? fetch;
  const timeoutMs = options?.fallbackTimeoutMs ?? 45_000;
  const traceId = options?.traceId ?? "worker";

  logSanitized("info", "llm_fallback_attempted", {
    trace_id: traceId,
    llm_provider: providerHost,
    model_id: model,
  });

  try {
    const res = await fetchFn(`${normalizedBase}/chat/completions`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        max_tokens: 4096,
        messages: [
          { role: "system", content: buildSystemPrompt(input.schemaVersion) },
          { role: "user", content: buildUserPrompt(input) },
        ],
      }),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      logSanitized("warn", "llm_fallback_failed", {
        trace_id: traceId,
        llm_provider: providerHost,
        model_id: model,
        status: res.status,
        error_code: "BEDROCK_ANALYSIS_FAILED",
        error_type: "FallbackHttpError",
      });
      throw new BedrockAnalysisError(
        "BEDROCK_ANALYSIS_FAILED",
        "FallbackHttpError",
        model,
        res.status,
      );
    }

    const data = (await res.json()) as OpenAiChatCompletionsResponse;
    const rawContent = data.choices?.[0]?.message?.content;
    const text =
      typeof rawContent === "string"
        ? rawContent
        : Array.isArray(rawContent)
          ? rawContent.map((part) => (typeof part?.text === "string" ? part.text : "")).join("")
          : "";

    const finalized = await finalizeValidatedResponse(
      text,
      data.usage?.prompt_tokens ?? 0,
      data.usage?.completion_tokens ?? 0,
      model,
      input,
      providerHost,
    );

    if (!finalized.ok) {
      logSanitized("warn", "llm_fallback_failed", {
        trace_id: traceId,
        llm_provider: providerHost,
        model_id: model,
        error_code: finalized.failure.diagnosticCode,
        error_type: finalized.failure.errorType,
      });
      throw new BedrockAnalysisError(
        finalized.failure.diagnosticCode,
        finalized.failure.errorType,
        model,
        undefined,
        finalized.failure.detail,
      );
    }

    logSanitized("info", "llm_fallback_succeeded", {
      trace_id: traceId,
      llm_provider: providerHost,
      model_id: model,
      token_count:
        finalized.result.inputTokens + finalized.result.outputTokens,
    });
    return finalized.result;
  } catch (err) {
    if (err instanceof BedrockAnalysisError) {
      throw err;
    }
    const classified =
      err instanceof SyntaxError
        ? {
            diagnosticCode: "BEDROCK_SCHEMA_INVALID" as const,
            errorType: "JsonParseError",
            httpStatusCode: undefined,
            detail: "Model response was not valid JSON.",
          }
        : {
            diagnosticCode: "BEDROCK_ANALYSIS_FAILED" as const,
            errorType:
              err instanceof Error &&
              (err.name === "TimeoutError" || err.name === "AbortError")
                ? "FallbackTimeoutError"
                : "FallbackNetworkError",
            httpStatusCode: undefined,
            detail: undefined,
          };

    logSanitized("warn", "llm_fallback_failed", {
      trace_id: traceId,
      llm_provider: providerHost,
      model_id: model,
      error_code: classified.diagnosticCode,
      error_type: classified.errorType,
    });

    throw new BedrockAnalysisError(
      classified.diagnosticCode,
      classified.errorType,
      model,
      classified.httpStatusCode,
      classified.detail,
    );
  }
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

function hasOpenAiCompatibleFallback(): boolean {
  return Boolean(
    process.env.LLM_FALLBACK_API_KEY?.trim() &&
      process.env.LLM_FALLBACK_BASE_URL?.trim() &&
      process.env.LLM_FALLBACK_MODEL?.trim(),
  );
}

/**
 * Runs Bedrock structured analysis with DynamoDB circuit breaker,
 * runtime Zod schema validation, bounded retries on transient failures,
 * Bedrock fallback model, and optional OpenAI-compatible LLM fallback (ADR-017, ADR-028).
 */
export async function analyzeDiffWithBedrock(
  input: PromptBuildInput,
  breaker = new CircuitBreaker(),
  client?: BedrockSender,
  options?: AnalyzeDiffOptions,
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

        const finalized = await finalizeValidatedResponse(
          response.text,
          response.inputTokens,
          response.outputTokens,
          step.modelId,
          input,
          "bedrock",
        );

        if (finalized.ok) {
          return finalized.result;
        }

        lastFailure = finalized.failure;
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

  if (
    (lastFailure.diagnosticCode === "BEDROCK_NOT_AUTHORIZED" ||
      lastFailure.diagnosticCode === "BEDROCK_MODEL_UNAVAILABLE" ||
      lastFailure.diagnosticCode === "BEDROCK_RATE_LIMITED") &&
    hasOpenAiCompatibleFallback()
  ) {
    return invokeOpenAiCompatibleFallback(input, options);
  }

  throw new BedrockAnalysisError(
    lastFailure.diagnosticCode,
    lastFailure.errorType,
    lastModelId,
    lastFailure.httpStatusCode,
    lastFailure.detail,
  );
}
