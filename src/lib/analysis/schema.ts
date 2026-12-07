import { z } from "zod";

export const RISK_CATEGORIES = [
  "breaking_api_interface",
  "destructive_db_migration",
  "environment_config_drift",
  "authn_authz_regression",
  "security_vulnerability",
  "dependency_runtime_compatibility",
] as const;

export const RISK_SEVERITIES = ["Low", "Medium", "High", "Critical"] as const;

export const findingSchema = z
  .object({
    category: z.enum(RISK_CATEGORIES),
    severity: z.enum(RISK_SEVERITIES),
    file_path: z.string().trim().min(1).max(500),
    line_start: z.number().int().min(1),
    line_end: z.number().int().min(1),
    uncertain: z.boolean(),
    explanation: z
      .string()
      .trim()
      .min(1)
      .max(1200)
      .refine((v) => !v.includes("```"), {
        message: "Raw code fences are prohibited in finding explanations.",
      }),
    recommended_action: z
      .string()
      .trim()
      .min(1)
      .max(800)
      .refine((v) => !v.includes("```"), {
        message: "Raw code fences are prohibited in recommended actions.",
      }),
  })
  .strict();

export const reportOutputSchemaV1 = z
  .object({
    schema_version: z.literal("v1"),
    overall_risk: z.enum(RISK_SEVERITIES),
    plain_english_summary: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((v) => !v.includes("```"), {
        message: "Raw code fences are prohibited in summaries.",
      }),
    findings: z.array(findingSchema).max(50),
    recommended_actions: z.array(z.string().trim().min(1).max(500)).max(20),
    stakeholder_release_notes: z
      .string()
      .trim()
      .min(1)
      .max(3000)
      .refine((v) => !v.includes("```"), {
        message: "Raw code fences are prohibited in release notes.",
      }),
  })
  .strict();

export type ReportPayloadV1 = z.infer<typeof reportOutputSchemaV1>;
export type FindingV1 = z.infer<typeof findingSchema>;

export function validateStructuredReport(
  rawJson: unknown,
  analyzedFilePaths: string[],
  expectedVersion = "v1",
): { ok: true; data: ReportPayloadV1 } | { ok: false; reason: string } {
  if (expectedVersion !== "v1") {
    return { ok: false, reason: `Unsupported prompt schema version ${expectedVersion}` };
  }

  const parsed = reportOutputSchemaV1.safeParse(rawJson);
  if (!parsed.success) {
    return {
      ok: false,
      reason: parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; "),
    };
  }

  const allowedSet = new Set(analyzedFilePaths);
  for (const finding of parsed.data.findings) {
    if (allowedSet.size > 0 && !allowedSet.has(finding.file_path)) {
      return {
        ok: false,
        reason: `Finding references file_path not present in analyzed diff: ${finding.file_path}`,
      };
    }
    if (finding.line_end < finding.line_start) {
      return {
        ok: false,
        reason: `Invalid line range ${finding.line_start}-${finding.line_end} for ${finding.file_path}`,
      };
    }
  }

  return { ok: true, data: parsed.data };
}
