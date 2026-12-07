import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import { Errors } from "@/lib/api/errors";
import { requireEnvVar } from "@/lib/env";
import { publishMetric } from "./metrics";

export type CircuitTarget = "github" | "bedrock";
export type CircuitState = "CLOSED" | "OPEN" | "HALF_OPEN";

export interface BreakerRecord {
  pk: CircuitTarget;
  state: CircuitState;
  failureCount: number;
  openedAt: number | null;
  halfOpenAttemptAt: number | null;
  updatedAt: number;
}

export interface BreakerStore {
  get(target: CircuitTarget): Promise<BreakerRecord | null>;
  put(record: BreakerRecord): Promise<void>;
}

const FAILURE_THRESHOLD = 5;
const OPEN_COOLDOWN_MS = 60_000;

let docClient: DynamoDBDocumentClient | null = null;

function getDocClient(): DynamoDBDocumentClient {
  if (docClient) return docClient;
  const ddb = new DynamoDBClient({ region: requireEnvVar("AWS_REGION") });
  docClient = DynamoDBDocumentClient.from(ddb);
  return docClient;
}

class DynamoBreakerStore implements BreakerStore {
  async get(target: CircuitTarget): Promise<BreakerRecord | null> {
    const tableName = requireEnvVar("AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE");
    const res = await getDocClient().send(
      new GetCommand({ TableName: tableName, Key: { pk: target } }),
    );
    return (res.Item as BreakerRecord | undefined) ?? null;
  }

  async put(record: BreakerRecord): Promise<void> {
    const tableName = requireEnvVar("AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE");
    await getDocClient().send(
      new PutCommand({ TableName: tableName, Item: record }),
    );
  }
}

export class CircuitBreaker {
  constructor(
    private readonly store: BreakerStore = new DynamoBreakerStore(),
    private readonly nowFn: () => number = () => Date.now(),
  ) {}

  async canExecute(target: CircuitTarget): Promise<boolean> {
    const record = await this.store.get(target);
    if (!record || record.state === "CLOSED") {
      return true;
    }

    const now = this.nowFn();
    if (record.state === "OPEN") {
      const openedAt = record.openedAt ?? 0;
      if (now - openedAt >= OPEN_COOLDOWN_MS) {
        await this.store.put({
          ...record,
          state: "HALF_OPEN",
          halfOpenAttemptAt: now,
          updatedAt: now,
        });
        return true;
      }
      return false;
    }

    // HALF_OPEN allows a single probe window every 15s
    const lastProbe = record.halfOpenAttemptAt ?? 0;
    if (now - lastProbe >= 15_000) {
      await this.store.put({
        ...record,
        halfOpenAttemptAt: now,
        updatedAt: now,
      });
      return true;
    }
    return false;
  }

  async recordSuccess(target: CircuitTarget): Promise<BreakerRecord> {
    const now = this.nowFn();
    const next: BreakerRecord = {
      pk: target,
      state: "CLOSED",
      failureCount: 0,
      openedAt: null,
      halfOpenAttemptAt: null,
      updatedAt: now,
    };
    await this.store.put(next);
    return next;
  }

  async recordFailure(target: CircuitTarget): Promise<BreakerRecord> {
    const now = this.nowFn();
    const existing = await this.store.get(target);
    const prevCount = existing?.failureCount ?? 0;
    const nextCount = prevCount + 1;
    const shouldOpen =
      existing?.state === "HALF_OPEN" || nextCount >= FAILURE_THRESHOLD;

    const next: BreakerRecord = {
      pk: target,
      state: shouldOpen ? "OPEN" : "CLOSED",
      failureCount: nextCount,
      openedAt: shouldOpen ? now : null,
      halfOpenAttemptAt: null,
      updatedAt: now,
    };
    await this.store.put(next);

    if (shouldOpen && existing?.state !== "OPEN") {
      await publishMetric("CircuitBreakerOpen", 1, "Count", { Target: target }).catch(
        () => undefined,
      );
    }

    return next;
  }

  async execute<T>(target: CircuitTarget, fn: () => Promise<T>): Promise<T> {
    const allowed = await this.canExecute(target);
    if (!allowed) {
      throw Errors.serviceUnavailable(
        `Upstream ${target} circuit breaker is OPEN.`,
      );
    }

    try {
      const result = await fn();
      await this.recordSuccess(target);
      return result;
    } catch (err) {
      await this.recordFailure(target);
      throw err;
    }
  }
}
