import { describe, expect, it } from "bun:test";
import { filterAndBudgetDiff } from "../src/lib/analysis/diff-filter";

describe("Diff filtering, prioritization, and partial budgets", () => {
  it("strips lockfiles/build artifacts and prioritizes migrations and auth over tests", () => {
    const rawDiff = [
      "diff --git a/package-lock.json b/package-lock.json\n+huge lockfile",
      "diff --git a/tests/foo.test.ts b/tests/foo.test.ts\n+test line",
      "diff --git a/supabase/migrations/0005_drop.sql b/supabase/migrations/0005_drop.sql\n+DROP TABLE users;",
      "diff --git a/src/lib/auth/guard.ts b/src/lib/auth/guard.ts\n+export const guard = true;",
    ].join("\n");

    const res = filterAndBudgetDiff(rawDiff, 100_000, 10_000);
    expect(res.analyzedPaths).toEqual([
      "supabase/migrations/0005_drop.sql",
      "src/lib/auth/guard.ts",
      "tests/foo.test.ts",
    ]);
    expect(res.skippedPaths).toEqual(["package-lock.json"]);
    expect(res.isPartial).toBe(false);
  });

  it("marks analysis partial and lists skipped paths when budget is exceeded", () => {
    const rawDiff = [
      "diff --git a/supabase/migrations/0005.sql b/supabase/migrations/0005.sql\n+ALTER TABLE a ADD COLUMN b text;",
      "diff --git a/src/large.ts b/src/large.ts\n+" + "x".repeat(500),
    ].join("\n");

    const res = filterAndBudgetDiff(rawDiff, 200, 1000);
    expect(res.isPartial).toBe(true);
    expect(res.analyzedPaths).toEqual(["supabase/migrations/0005.sql"]);
    expect(res.partialMetadata).toEqual({
      analyzedCount: 1,
      skippedCount: 1,
      skippedPaths: ["src/large.ts"],
      reason: "budget_exceeded",
    });
  });
});
