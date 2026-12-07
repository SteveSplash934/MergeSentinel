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

  beforeEach(() => {
    process.env.AWS_REGION = "us-east-2";
    process.env.BEDROCK_MODEL_ID = "global.anthropic.claude-haiku-5-5";
    process.env.BEDROCK_FALLBACK_MODEL_ID = "us.amazon.nova-lite-v1:0";
  });

  afterEach(() => {
    process.env.BEDROCK_MODEL_ID = prevPrimary;
    process.env.BEDROCK_FALLBACK_MODEL_ID = prevFallback;
    process.env.AWS_REGION = prevRegion;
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
});
