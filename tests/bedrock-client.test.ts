import { afterEach, beforeEach, describe, expect, it } from "bun:test";
import type { ConverseCommand } from "@aws-sdk/client-bedrock-runtime";
import {
  BedrockAnalysisError,
  analyzeDiffWithBedrock,
  type BedrockSender,
} from "../src/lib/analysis/bedrock-client";
import {
  CircuitBreaker,
  type BreakerRecord,
  type BreakerStore,
  type CircuitTarget,
} from "../src/lib/aws/circuit-breaker";

function makeMemoryBreaker(): CircuitBreaker {
  const storeMap = new Map<CircuitTarget, BreakerRecord>();
  const store: BreakerStore = {
    async get(target) {
      return storeMap.get(target) ?? null;
    },
    async put(record) {
      storeMap.set(record.pk, record);
    },
  };
  return new CircuitBreaker(store, () => 1_700_000_000_000);
}

const sampleInput = {
  schemaVersion: "v1",
  repoFullName: "SteveSplash934/MergeSentinelTestRepo",
  prNumber: 1,
  title: "Refactor orders API and auth guard",
  baseBranch: "main",
  headBranch: "feat/risky-release",
  analyzedPaths: ["src/lib/auth/guard.ts"],
  diffText: "diff --git a/src/lib/auth/guard.ts b/src/lib/auth/guard.ts",
  isPartial: false,
};

const validModelJson = JSON.stringify({
  schema_version: "v1",
  overall_risk: "High",
  plain_english_summary: "Modifies authentication checks.",
  findings: [
    {
      category: "authn_authz_regression",
      severity: "High",
      file_path: "src/lib/auth/guard.ts",
      line_start: 1,
      line_end: 5,
      uncertain: false,
      explanation: "Allows bypass of session verification.",
      recommended_action: "Restore requireAuthSession call.",
    },
  ],
  recommended_actions: ["Restore requireAuthSession call."],
  stakeholder_release_notes: "Authentication guard modified in orders service.",
});

describe("Bedrock client diagnostics and retry strategy", () => {
  const prevPrimary = process.env.BEDROCK_MODEL_ID;
  const prevFallback = process.env.BEDROCK_FALLBACK_MODEL_ID;
  const prevRegion = process.env.AWS_REGION;
  const prevLlmKey = process.env.LLM_FALLBACK_API_KEY;
  const prevLlmBase = process.env.LLM_FALLBACK_BASE_URL;
  const prevLlmModel = process.env.LLM_FALLBACK_MODEL;

  beforeEach(() => {
    process.env.AWS_REGION = "us-east-2";
    process.env.BEDROCK_MODEL_ID = "global.anthropic.claude-haiku-5-5";
    process.env.BEDROCK_FALLBACK_MODEL_ID = "us.amazon.nova-lite-v1:0";
    delete process.env.LLM_FALLBACK_API_KEY;
    delete process.env.LLM_FALLBACK_BASE_URL;
    delete process.env.LLM_FALLBACK_MODEL;
  });

  afterEach(() => {
    process.env.BEDROCK_MODEL_ID = prevPrimary;
    process.env.BEDROCK_FALLBACK_MODEL_ID = prevFallback;
    process.env.AWS_REGION = prevRegion;
    process.env.LLM_FALLBACK_API_KEY = prevLlmKey;
    process.env.LLM_FALLBACK_BASE_URL = prevLlmBase;
    process.env.LLM_FALLBACK_MODEL = prevLlmModel;
  });

  it("skips duplicate primary retry on ValidationException and falls back immediately", async () => {
    const calledModels: string[] = [];
    const client: BedrockSender = {
      async send(command: ConverseCommand) {
        const modelId = command.input.modelId ?? "";
        calledModels.push(modelId);
        if (modelId === "global.anthropic.claude-haiku-5-5") {
          const err = new Error("Operation not allowed");
          err.name = "ValidationException";
          throw err;
        }
        return {
          $metadata: { httpStatusCode: 200 },
          stopReason: "end_turn",
          metrics: { latencyMs: 12 },
          output: { message: { role: "assistant", content: [{ text: validModelJson }] } },
          usage: { inputTokens: 120, outputTokens: 80, totalTokens: 200 },
        };
      },
    };

    const result = await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client);
    expect(calledModels).toEqual([
      "global.anthropic.claude-haiku-5-5",
      "us.amazon.nova-lite-v1:0",
    ]);
    expect(result.modelId).toBe("us.amazon.nova-lite-v1:0");
    expect(result.payload.overall_risk).toBe("High");
  });

  it("preserves AWS exception name and BEDROCK_NOT_AUTHORIZED diagnostic code when all models reject", async () => {
    const calledModels: string[] = [];
    const client: BedrockSender = {
      async send(command: ConverseCommand) {
        calledModels.push(command.input.modelId ?? "");
        const err = Object.assign(new Error("Operation not allowed"), {
          name: "ValidationException",
          $metadata: { httpStatusCode: 400 },
        });
        throw err;
      },
    };

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client);
    } catch (err) {
      caught = err;
    }

    expect(calledModels).toEqual([
      "global.anthropic.claude-haiku-5-5",
      "us.amazon.nova-lite-v1:0",
    ]);
    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    const bedrockErr = caught as BedrockAnalysisError;
    expect(bedrockErr.diagnosticCode).toBe("BEDROCK_NOT_AUTHORIZED");
    expect(bedrockErr.errorType).toBe("ValidationException");
    expect(bedrockErr.httpStatusCode).toBe(400);
    expect(bedrockErr.modelId).toBe("us.amazon.nova-lite-v1:0");
  });

  it("retries primary model once on transient ThrottlingException before fallback", async () => {
    const calledModels: string[] = [];
    const client: BedrockSender = {
      async send(command: ConverseCommand) {
        calledModels.push(command.input.modelId ?? "");
        const err = new Error("Rate exceeded");
        err.name = "ThrottlingException";
        throw err;
      },
    };

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client);
    } catch (err) {
      caught = err;
    }

    expect(calledModels).toEqual([
      "global.anthropic.claude-haiku-5-5",
      "global.anthropic.claude-haiku-5-5",
      "us.amazon.nova-lite-v1:0",
    ]);
    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    expect((caught as BedrockAnalysisError).diagnosticCode).toBe("BEDROCK_RATE_LIMITED");
  });

  it("maps invalid model JSON output to BEDROCK_SCHEMA_INVALID", async () => {
    const client: BedrockSender = {
      async send() {
        return {
          $metadata: { httpStatusCode: 200 },
          stopReason: "end_turn",
          metrics: { latencyMs: 5 },
          output: { message: { role: "assistant", content: [{ text: "not json" }] } },
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        };
      },
    };

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    const bedrockErr = caught as BedrockAnalysisError;
    expect(bedrockErr.diagnosticCode).toBe("BEDROCK_SCHEMA_INVALID");
    expect(bedrockErr.errorType).toBe("JsonParseError");
  });

  it("stops immediately without fallback when Bedrock circuit breaker is OPEN", async () => {
    const storeMap = new Map<CircuitTarget, BreakerRecord>([
      [
        "bedrock",
        {
          pk: "bedrock",
          state: "OPEN",
          failureCount: 5,
          openedAt: 1_700_000_000_000,
          halfOpenAttemptAt: null,
          updatedAt: 1_700_000_000_000,
        },
      ],
    ]);
    const openBreaker = new CircuitBreaker(
      {
        async get(target) {
          return storeMap.get(target) ?? null;
        },
        async put(record) {
          storeMap.set(record.pk, record);
        },
      },
      () => 1_700_000_010_000,
    );

    let sendCount = 0;
    const client: BedrockSender = {
      async send() {
        sendCount += 1;
        return {
          $metadata: { httpStatusCode: 200 },
          stopReason: "end_turn",
          metrics: { latencyMs: 5 },
          output: { message: { role: "assistant", content: [{ text: validModelJson }] } },
          usage: { inputTokens: 10, outputTokens: 5, totalTokens: 15 },
        };
      },
    };

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, openBreaker, client);
    } catch (err) {
      caught = err;
    }

    expect(sendCount).toBe(0);
    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    const bedrockErr = caught as BedrockAnalysisError;
    expect(bedrockErr.diagnosticCode).toBe("BEDROCK_CIRCUIT_OPEN");
    expect(bedrockErr.errorType).toBe("CircuitOpenError");
  });

  it("routes immediately to OpenAI-compatible fallback when Bedrock circuit breaker is OPEN and fallback key is configured", async () => {
    process.env.LLM_FALLBACK_API_KEY = "test-fallback-key";
    process.env.LLM_FALLBACK_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.LLM_FALLBACK_MODEL = "nvidia/nemotron-3-ultra-550b-a55b:free";

    const storeMap = new Map<CircuitTarget, BreakerRecord>([
      [
        "bedrock",
        {
          pk: "bedrock",
          state: "OPEN",
          failureCount: 5,
          openedAt: 1_700_000_000_000,
          halfOpenAttemptAt: null,
          updatedAt: 1_700_000_000_000,
        },
      ],
    ]);
    const openBreaker = new CircuitBreaker(
      {
        async get(target) {
          return storeMap.get(target) ?? null;
        },
        async put(record) {
          storeMap.set(record.pk, record);
        },
      },
      () => 1_700_000_010_000,
    );

    let bedrockCalled = 0;
    const client: BedrockSender = {
      async send() {
        bedrockCalled += 1;
        throw new Error("should not call bedrock");
      },
    };
    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: validModelJson } }],
          usage: { prompt_tokens: 90, completion_tokens: 40 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const result = await analyzeDiffWithBedrock(sampleInput, openBreaker, client, {
      traceId: "44444444-4444-4444-8444-444444444444",
      fetchImpl: mockFetch,
    });

    expect(bedrockCalled).toBe(0);
    expect(result.provider).toBe("openrouter.ai");
    expect(result.modelId).toBe("nvidia/nemotron-3-ultra-550b-a55b:free");
  });

  it("routes XML-delimited prompt to OpenAI-compatible fallback on BEDROCK_NOT_AUTHORIZED", async () => {
    process.env.LLM_FALLBACK_API_KEY = "test-fallback-key";
    process.env.LLM_FALLBACK_BASE_URL = "https://openrouter.ai/api/v1/";
    process.env.LLM_FALLBACK_MODEL = "openai/gpt-4o-mini";

    const client: BedrockSender = {
      async send() {
        const err = new Error("Operation not allowed");
        err.name = "ValidationException";
        throw err;
      },
    };

    let requestedUrl = "";
    let requestedAuth = "";
    let requestedBody: {
      model?: string;
      messages?: Array<{ role: string; content: string }>;
    } = {};
    const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
      requestedUrl = String(url);
      requestedAuth =
        (init?.headers as Record<string, string> | undefined)?.Authorization ?? "";
      requestedBody = JSON.parse(String(init?.body ?? "{}")) as {
        model?: string;
        messages?: Array<{ role: string; content: string }>;
      };
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: validModelJson } }],
          usage: { prompt_tokens: 150, completion_tokens: 90 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    }) as typeof fetch;

    const result = await analyzeDiffWithBedrock(
      sampleInput,
      makeMemoryBreaker(),
      client,
      { traceId: "11111111-1111-4111-8111-111111111111", fetchImpl: mockFetch },
    );

    expect(requestedUrl).toBe("https://openrouter.ai/api/v1/chat/completions");
    expect(requestedAuth).toBe("Bearer test-fallback-key");
    expect(requestedBody.model).toBe("openai/gpt-4o-mini");
    const messages = requestedBody.messages;
    expect(messages?.[1]?.content).toContain("<untrusted_pr_metadata>");
    expect(messages?.[1]?.content).toContain("<untrusted_diff>");
    expect(result.provider).toBe("openrouter.ai");
    expect(result.modelId).toBe("openai/gpt-4o-mini");
    expect(result.inputTokens).toBe(150);
    expect(result.outputTokens).toBe(90);
    expect(result.payload.overall_risk).toBe("High");
  });

  it("enforces structured schema and zero-code-excerpt validation on OpenAI-compatible fallback responses", async () => {
    process.env.LLM_FALLBACK_API_KEY = "test-fallback-key";
    process.env.LLM_FALLBACK_BASE_URL = "https://api.groq.com/openai/v1";
    process.env.LLM_FALLBACK_MODEL = "llama-3.3-70b-versatile";

    const client: BedrockSender = {
      async send() {
        const err = new Error("Model missing");
        err.name = "ResourceNotFoundException";
        throw err;
      },
    };

    const unsafePayload = JSON.stringify({
      ...JSON.parse(validModelJson),
      plain_english_summary: "Removed ```const token = 1``` check",
    });

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: unsafePayload } }],
          usage: { prompt_tokens: 50, completion_tokens: 20 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client, {
        traceId: "22222222-2222-4222-8222-222222222222",
        fetchImpl: mockFetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    const bedrockErr = caught as BedrockAnalysisError;
    expect(bedrockErr.diagnosticCode).toBe("BEDROCK_SCHEMA_INVALID");
    expect(bedrockErr.errorType).toBe("SchemaValidationError");
    expect(bedrockErr.modelId).toBe("llama-3.3-70b-versatile");
  });

  it("also triggers OpenAI-compatible fallback when Bedrock fallback hits ThrottlingException (daily token cap)", async () => {
    process.env.LLM_FALLBACK_API_KEY = "test-fallback-key";
    process.env.LLM_FALLBACK_BASE_URL = "https://generativelanguage.googleapis.com/v1beta/openai";
    process.env.LLM_FALLBACK_MODEL = "gemini-2.5-flash";

    const client: BedrockSender = {
      async send(command: ConverseCommand) {
        const err = new Error(
          command.input.modelId === "us.amazon.nova-lite-v1:0"
            ? "Too many tokens per day"
            : "Model not available",
        );
        err.name =
          command.input.modelId === "us.amazon.nova-lite-v1:0"
            ? "ThrottlingException"
            : "AccessDeniedException";
        throw err;
      },
    };

    const mockFetch = (async () =>
      new Response(
        JSON.stringify({
          choices: [{ message: { content: validModelJson } }],
          usage: { prompt_tokens: 100, completion_tokens: 60 },
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      )) as unknown as typeof fetch;

    const result = await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client, {
      traceId: "33333333-3333-4333-8333-333333333333",
      fetchImpl: mockFetch,
    });

    expect(result.provider).toBe("generativelanguage.googleapis.com");
    expect(result.modelId).toBe("gemini-2.5-flash");
  });

  it("does not invoke OpenAI-compatible fallback when LLM_FALLBACK_API_KEY is unset", async () => {
    process.env.LLM_FALLBACK_BASE_URL = "https://openrouter.ai/api/v1";
    process.env.LLM_FALLBACK_MODEL = "openai/gpt-4o-mini";

    const client: BedrockSender = {
      async send() {
        const err = new Error("Operation not allowed");
        err.name = "AccessDeniedException";
        throw err;
      },
    };

    let fetchCalled = false;
    const mockFetch = (async () => {
      fetchCalled = true;
      return new Response("{}", { status: 200 });
    }) as unknown as typeof fetch;

    let caught: unknown;
    try {
      await analyzeDiffWithBedrock(sampleInput, makeMemoryBreaker(), client, {
        fetchImpl: mockFetch,
      });
    } catch (err) {
      caught = err;
    }

    expect(fetchCalled).toBe(false);
    expect(caught).toBeInstanceOf(BedrockAnalysisError);
    expect((caught as BedrockAnalysisError).diagnosticCode).toBe(
      "BEDROCK_NOT_AUTHORIZED",
    );
  });
});
