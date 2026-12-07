import { describe, expect, it } from "bun:test";
import { evaluateCanonicalPrLifecycle } from "../aws/lambdas/retention-cleanup/index";

describe("Retention lifecycle boundary evaluation (ADR-007, ADR-014)", () => {
  const dayMs = 24 * 60 * 60 * 1000;
  const now = 1_700_000_000_000;

  it("keeps recent PRs active within REPORT_ACTIVE_DAYS=30", () => {
    expect(
      evaluateCanonicalPrLifecycle({
        createdAtMs: now - 10 * dayMs,
        maxLastAccessedAtMs: now - 10 * dayMs,
        nowMs: now,
        activeDays: 30,
        purgeInactiveDays: 90,
      }),
    ).toBe("active");
  });

  it("archives PRs past 30 days but preserves them if any linked user viewed within 90 days", () => {
    expect(
      evaluateCanonicalPrLifecycle({
        createdAtMs: now - 120 * dayMs,
        maxLastAccessedAtMs: now - 20 * dayMs,
        nowMs: now,
        activeDays: 30,
        purgeInactiveDays: 90,
      }),
    ).toBe("archived");
  });

  it("marks PR for purge once max(last_accessed_at) across all linked users exceeds 90 days", () => {
    expect(
      evaluateCanonicalPrLifecycle({
        createdAtMs: now - 120 * dayMs,
        maxLastAccessedAtMs: now - 95 * dayMs,
        nowMs: now,
        activeDays: 30,
        purgeInactiveDays: 90,
      }),
    ).toBe("purge");
  });
});
