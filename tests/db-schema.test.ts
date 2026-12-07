import { describe, expect, it } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { meetsRiskThreshold } from "../src/lib/db/types";

describe("Database migrations & domain types", () => {
  it("maintains sequential SQL migration numbering", () => {
    const dir = join(process.cwd(), "supabase", "migrations");
    const files = readdirSync(dir).filter((f) => f.endsWith(".sql")).sort();
    expect(files.length).toBeGreaterThanOrEqual(4);
    files.forEach((file, idx) => {
      const expectedPrefix = String(idx + 1).padStart(4, "0") + "_";
      expect(file.startsWith(expectedPrefix)).toBe(true);
    });
  });

  it("enables RLS on every table created in 0001 and 0002", () => {
    const m1 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "0001_better_auth.sql"),
      "utf8",
    );
    const m2 = readFileSync(
      join(process.cwd(), "supabase", "migrations", "0002_core_tables.sql"),
      "utf8",
    );
    const rls = readFileSync(
      join(process.cwd(), "supabase", "migrations", "0003_rls_policies.sql"),
      "utf8",
    );

    const tableMatches = [...(m1 + "\n" + m2).matchAll(/CREATE TABLE IF NOT EXISTS public\.("?\w+"?)/g)];
    expect(tableMatches.length).toBe(17);
    for (const match of tableMatches) {
      const table = match[1];
      expect(rls).toContain(`ALTER TABLE public.${table} ENABLE ROW LEVEL SECURITY;`);
    }
  });

  it("evaluates risk threshold ordering Low < Medium < High < Critical", () => {
    expect(meetsRiskThreshold("High", "Medium")).toBe(true);
    expect(meetsRiskThreshold("Critical", "High")).toBe(true);
    expect(meetsRiskThreshold("Medium", "High")).toBe(false);
    expect(meetsRiskThreshold("Low", "Low")).toBe(true);
  });
});
