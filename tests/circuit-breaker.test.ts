import { describe, expect, it } from "bun:test";
import {
  CircuitBreaker,
  type BreakerRecord,
  type BreakerStore,
  type CircuitTarget,
} from "../src/lib/aws/circuit-breaker";

class MemoryBreakerStore implements BreakerStore {
  private map = new Map<CircuitTarget, BreakerRecord>();
  async get(target: CircuitTarget): Promise<BreakerRecord | null> {
    return this.map.get(target) ?? null;
  }
  async put(record: BreakerRecord): Promise<void> {
    this.map.set(record.pk, record);
  }
}

describe("DynamoDB CircuitBreaker state machine", () => {
  it("opens after 5 consecutive failures, rejects while OPEN, half-opens after cooldown, and closes on probe success", async () => {
    let now = 1_000_000;
    const store = new MemoryBreakerStore();
    const breaker = new CircuitBreaker(store, () => now);

    for (let i = 0; i < 5; i++) {
      await expect(
        breaker.execute("bedrock", async () => {
          throw new Error("throttled");
        }),
      ).rejects.toThrow("throttled");
    }

    const opened = await store.get("bedrock");
    expect(opened?.state).toBe("OPEN");

    // Immediately blocked while OPEN
    await expect(
      breaker.execute("bedrock", async () => "ok"),
    ).rejects.toThrow("circuit breaker is OPEN");

    // Advance past 60s cooldown -> HALF_OPEN probe succeeds -> CLOSED
    now += 61_000;
    const res = await breaker.execute("bedrock", async () => "probe-ok");
    expect(res).toBe("probe-ok");

    const closed = await store.get("bedrock");
    expect(closed?.state).toBe("CLOSED");
    expect(closed?.failureCount).toBe(0);
  });
});
