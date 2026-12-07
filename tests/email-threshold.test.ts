import { describe, expect, it } from "bun:test";
import {
  buildReleaseBriefEmail,
  shouldDeliverEmail,
} from "../src/lib/email/template";

describe("Email risk thresholds & sanitized release brief templates", () => {
  it("gates email delivery by email_enabled and Low < Medium < High < Critical", () => {
    expect(
      shouldDeliverEmail({
        emailEnabled: false,
        reportRisk: "Critical",
        minRiskLevel: "Low",
      }),
    ).toBe(false);

    expect(
      shouldDeliverEmail({
        emailEnabled: true,
        reportRisk: "Medium",
        minRiskLevel: "High",
      }),
    ).toBe(false);

    expect(
      shouldDeliverEmail({
        emailEnabled: true,
        reportRisk: "High",
        minRiskLevel: "High",
      }),
    ).toBe(true);

    expect(
      shouldDeliverEmail({
        emailEnabled: true,
        reportRisk: "Critical",
        minRiskLevel: "High",
      }),
    ).toBe(true);
  });

  it("escapes HTML in PR title and omits raw code blocks", () => {
    const email = buildReleaseBriefEmail({
      repoFullName: "acme/api",
      prNumber: 77,
      prTitle: "Update <script>alert(1)</script> middleware",
      prUrl: "https://github.com/acme/api/pull/77",
      dashboardUrl: "https://app.example.com/reports/123",
      reportStatus: "completed",
      payload: {
        schema_version: "v1",
        overall_risk: "High",
        plain_english_summary: "Adjusted session guard.",
        findings: [
          {
            category: "authn_authz_regression",
            severity: "High",
            file_path: "src/auth.ts",
            line_start: 1,
            line_end: 5,
            uncertain: false,
            explanation: "Session check relaxed.",
            recommended_action: "Restore guard.",
          },
        ],
        recommended_actions: ["Verify staging auth."],
        stakeholder_release_notes: "Updated login session flow.",
      },
    });

    expect(email.html).not.toContain("<script>");
    expect(email.html).toContain("&lt;script&gt;");
    expect(email.html).not.toContain("```");
    expect(email.text).toContain("Dashboard: https://app.example.com/reports/123");
  });
});
