import { describe, expect, it } from "bun:test";
import { deleteAccountSchema } from "../src/app/api/account/route";
import { subscriptionPatchSchema } from "../src/app/api/repos/[repoId]/subscription/route";
import { paginationQuerySchema } from "../src/lib/api/http";

describe("REST API Zod contracts", () => {
  it("validates subscription patch schema and rejects unknown fields", () => {
    expect(
      subscriptionPatchSchema.safeParse({
        enabled: true,
        emailEnabled: true,
        minRiskLevel: "High",
        recipientEmails: ["founder@acme.com"],
      }).success,
    ).toBe(true);

    expect(
      subscriptionPatchSchema.safeParse({
        enabled: true,
        unexpectedField: "hack",
      }).success,
    ).toBe(false);
  });

  it("enforces exact DELETE MY ACCOUNT confirmation phrase", () => {
    expect(
      deleteAccountSchema.safeParse({ confirmation: "DELETE MY ACCOUNT" }).success,
    ).toBe(true);
    expect(
      deleteAccountSchema.safeParse({ confirmation: "delete my account" }).success,
    ).toBe(false);
  });

  it("enforces pagination limit bounds (1..100, default 25)", () => {
    expect(paginationQuerySchema.parse({}).limit).toBe(25);
    expect(paginationQuerySchema.safeParse({ limit: 101 }).success).toBe(false);
    expect(paginationQuerySchema.safeParse({ limit: 0 }).success).toBe(false);
  });
});
