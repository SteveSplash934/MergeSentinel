import type { ReportPayloadV1 } from "@/lib/analysis/schema";
import { meetsRiskThreshold, type RiskLevel } from "@/lib/db/types";

export function shouldDeliverEmail(params: {
  emailEnabled: boolean;
  reportRisk: RiskLevel | null;
  minRiskLevel: RiskLevel;
}): boolean {
  if (!params.emailEnabled || !params.reportRisk) {
    return false;
  }
  return meetsRiskThreshold(params.reportRisk, params.minRiskLevel);
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

export interface ReleaseEmailInput {
  repoFullName: string;
  prNumber: number;
  prTitle: string;
  prUrl: string;
  dashboardUrl: string;
  reportStatus: string;
  payload: ReportPayloadV1;
}

export function buildReleaseBriefEmail(input: ReleaseEmailInput): {
  subject: string;
  html: string;
  text: string;
} {
  const subject = `[MergeSentinel][${input.payload.overall_risk}] ${input.repoFullName} #${input.prNumber}: ${input.prTitle.slice(0, 90)}`;

  const findingsHtml =
    input.payload.findings.length === 0
      ? "<p>No elevated risk findings detected.</p>"
      : `<ul>${input.payload.findings
          .map(
            (f) =>
              `<li><strong>[${escapeHtml(f.severity)}] ${escapeHtml(f.category.replaceAll("_", " "))}</strong> — <code>${escapeHtml(f.file_path)}:${f.line_start}-${f.line_end}</code>${f.uncertain ? " <em>(Uncertain)</em>" : ""}<br/>${escapeHtml(f.explanation)}<br/><em>Action:</em> ${escapeHtml(f.recommended_action)}</li>`,
          )
          .join("")}</ul>`;

  const html = `
<!DOCTYPE html>
<html lang="en">
  <body style="margin: 0; padding: 24px 16px; background-color: #ffffff; font-family: Inter, -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #111827; line-height: 1.55;">
    <div style="max-width: 680px; margin: 0 auto;">
      <h2>MergeSentinel Release Brief — ${escapeHtml(input.repoFullName)} #${input.prNumber}</h2>
      <p><strong>Overall Risk:</strong> ${escapeHtml(input.payload.overall_risk)} · <strong>Status:</strong> ${escapeHtml(input.reportStatus)}</p>
      <p><strong>PR:</strong> ${escapeHtml(input.prTitle)}</p>
      <h3>Plain-English Summary</h3>
      <p>${escapeHtml(input.payload.plain_english_summary)}</p>
      <h3>Stakeholder Release Notes</h3>
      <p>${escapeHtml(input.payload.stakeholder_release_notes)}</p>
      <h3>Findings (${input.payload.findings.length})</h3>
      ${findingsHtml}
      <p style="margin-top: 24px;">
        <a href="${escapeHtml(input.dashboardUrl)}">View Full Report in Dashboard</a> ·
        <a href="${escapeHtml(input.prUrl)}">Open PR on GitHub</a>
      </p>
    </div>
  </body>
</html>
  `.trim();

  const text = [
    `MergeSentinel Release Brief — ${input.repoFullName} #${input.prNumber}`,
    `Overall Risk: ${input.payload.overall_risk} | Status: ${input.reportStatus}`,
    `PR: ${input.prTitle}`,
    "",
    "Summary:",
    input.payload.plain_english_summary,
    "",
    "Stakeholder Release Notes:",
    input.payload.stakeholder_release_notes,
    "",
    `Findings (${input.payload.findings.length}):`,
    ...input.payload.findings.map(
      (f) =>
        `- [${f.severity}] ${f.category} (${f.file_path}:${f.line_start}-${f.line_end})${f.uncertain ? " [Uncertain]" : ""}: ${f.explanation} | Action: ${f.recommended_action}`,
    ),
    "",
    `Dashboard: ${input.dashboardUrl}`,
    `GitHub PR: ${input.prUrl}`,
  ].join("\n");

  return { subject, html, text };
}

export function buildPermissionDeactivatedEmail(params: {
  repoFullName: string;
  reason: string;
  dashboardUrl: string;
}): { subject: string; html: string; text: string } {
  const subject = `[MergeSentinel] Monitoring paused for ${params.repoFullName}`;
  const html = `
    <div style="font-family: Inter, -apple-system, sans-serif; color: #111827; max-width: 640px;">
      <h2>Repository Monitoring Paused</h2>
      <p>Monitoring for <strong>${escapeHtml(params.repoFullName)}</strong> was deactivated: ${escapeHtml(params.reason)}.</p>
      <p>Your previously linked historical reports remain available read-only in MergeSentinel.</p>
      <p><a href="${escapeHtml(params.dashboardUrl)}">Review Repositories</a></p>
    </div>
  `.trim();
  const text = `Monitoring for ${params.repoFullName} was paused (${params.reason}). Historical reports remain available read-only at ${params.dashboardUrl}.`;
  return { subject, html, text };
}
