import { z } from "zod";

export class ConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigurationError";
  }
}

const nonEmptyString = (name: string) =>
  z
    .string({ error: `${name} is required` })
    .trim()
    .min(1, `${name} must not be empty`);

const positiveInt = (name: string, fallback: number) =>
  z.coerce
    .number({ error: `${name} must be a number` })
    .int()
    .positive()
    .default(fallback);

const serverEnvSchema = z.object({
  DATABASE_URL: nonEmptyString("DATABASE_URL"),
  NEXT_PUBLIC_SUPABASE_URL: nonEmptyString("NEXT_PUBLIC_SUPABASE_URL").url(
    "NEXT_PUBLIC_SUPABASE_URL must be a valid URL",
  ),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: nonEmptyString("NEXT_PUBLIC_SUPABASE_ANON_KEY"),
  SUPABASE_SERVICE_ROLE_KEY: nonEmptyString("SUPABASE_SERVICE_ROLE_KEY"),

  BETTER_AUTH_SECRET: nonEmptyString("BETTER_AUTH_SECRET"),
  BETTER_AUTH_URL: nonEmptyString("BETTER_AUTH_URL").url(),
  NEXT_PUBLIC_APP_URL: nonEmptyString("NEXT_PUBLIC_APP_URL").url(),

  GITHUB_APP_ID: nonEmptyString("GITHUB_APP_ID"),
  NEXT_PUBLIC_GITHUB_APP_SLUG: nonEmptyString("NEXT_PUBLIC_GITHUB_APP_SLUG"),
  GITHUB_APP_PRIVATE_KEY: nonEmptyString("GITHUB_APP_PRIVATE_KEY"),
  GITHUB_WEBHOOK_SECRET: nonEmptyString("GITHUB_WEBHOOK_SECRET"),
  GITHUB_CLIENT_ID: nonEmptyString("GITHUB_CLIENT_ID"),
  GITHUB_CLIENT_SECRET: nonEmptyString("GITHUB_CLIENT_SECRET"),

  ENCRYPTION_KEY: nonEmptyString("ENCRYPTION_KEY"),

  AWS_REGION: nonEmptyString("AWS_REGION").default("us-east-2"),
  BEDROCK_MODEL_ID: nonEmptyString("BEDROCK_MODEL_ID").default(
    "global.anthropic.claude-haiku-5-5",
  ),
  BEDROCK_FALLBACK_MODEL_ID: z
    .string()
    .trim()
    .optional()
    .default("us.amazon.nova-lite-v1:0"),
  LLM_FALLBACK_API_KEY: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().optional(),
  ),
  LLM_FALLBACK_BASE_URL: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().url().optional(),
  ),
  LLM_FALLBACK_MODEL: z.preprocess(
    (v) => (typeof v === "string" && v.trim() === "" ? undefined : v),
    z.string().trim().optional(),
  ),
  PROMPT_SCHEMA_VERSION: nonEmptyString("PROMPT_SCHEMA_VERSION").default("v1"),
  AWS_SQS_ANALYSIS_QUEUE_URL: nonEmptyString("AWS_SQS_ANALYSIS_QUEUE_URL"),
  AWS_SQS_EMAIL_QUEUE_URL: nonEmptyString("AWS_SQS_EMAIL_QUEUE_URL"),
  AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE: nonEmptyString(
    "AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE",
  ),
  AWS_SNS_ALERTS_TOPIC_ARN: z.string().trim().optional().default(""),

  RESEND_API_KEY: nonEmptyString("RESEND_API_KEY"),
  RESEND_FROM_EMAIL: nonEmptyString("RESEND_FROM_EMAIL").email(),
  OPERATOR_ALERT_EMAIL: nonEmptyString("OPERATOR_ALERT_EMAIL").email(),

  REPORT_ACTIVE_DAYS: positiveInt("REPORT_ACTIVE_DAYS", 30),
  REPORT_ARCHIVE_DAYS: positiveInt("REPORT_ARCHIVE_DAYS", 90),
  REPORT_PURGE_INACTIVE_DAYS: positiveInt("REPORT_PURGE_INACTIVE_DAYS", 90),
  AUDIT_LOG_RETENTION_DAYS: positiveInt("AUDIT_LOG_RETENTION_DAYS", 365),
  PERMISSION_SYNC_INTERVAL_HOURS: positiveInt("PERMISSION_SYNC_INTERVAL_HOURS", 6),

  MAX_DIFF_BYTES: positiveInt("MAX_DIFF_BYTES", 524288),
  MAX_INPUT_TOKENS_PER_PR: positiveInt("MAX_INPUT_TOKENS_PER_PR", 60000),
  MAX_ANALYSES_PER_REPO_DAY: positiveInt("MAX_ANALYSES_PER_REPO_DAY", 25),
  MAX_RERUNS_PER_PR: positiveInt("MAX_RERUNS_PER_PR", 2),
  RERUN_COOLDOWN_MINUTES: positiveInt("RERUN_COOLDOWN_MINUTES", 15),
  MAX_RERUNS_PER_USER_DAY: positiveInt("MAX_RERUNS_PER_USER_DAY", 5),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

let cachedEnv: ServerEnv | null = null;

/**
 * Validates and returns the full server environment configuration.
 * Fails fast with an explicit ConfigurationError when any required key is missing.
 */
export function getServerEnv(): ServerEnv {
  if (cachedEnv) return cachedEnv;
  const parsed = serverEnvSchema.safeParse(process.env);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new ConfigurationError(
      `Missing or invalid MergeSentinel environment configuration: ${details}`,
    );
  }
  cachedEnv = parsed.data;
  return cachedEnv;
}

/**
 * Requires a single server environment variable at runtime without dummy fallbacks.
 */
export function requireEnvVar(key: keyof ServerEnv): string {
  const raw = process.env[key];
  if (!raw || raw.trim().length === 0) {
    throw new ConfigurationError(
      `Required environment variable ${key} is missing or empty. Check .env.local or deployment secrets.`,
    );
  }
  return raw.trim();
}

/**
 * Returns numeric quota/retention config with PED-locked defaults.
 */
export function getNumericEnv(
  key:
    | "REPORT_ACTIVE_DAYS"
    | "REPORT_ARCHIVE_DAYS"
    | "REPORT_PURGE_INACTIVE_DAYS"
    | "AUDIT_LOG_RETENTION_DAYS"
    | "PERMISSION_SYNC_INTERVAL_HOURS"
    | "MAX_DIFF_BYTES"
    | "MAX_INPUT_TOKENS_PER_PR"
    | "MAX_ANALYSES_PER_REPO_DAY"
    | "MAX_RERUNS_PER_PR"
    | "RERUN_COOLDOWN_MINUTES"
    | "MAX_RERUNS_PER_USER_DAY",
  fallback: number,
): number {
  const raw = process.env[key];
  if (!raw || raw.trim().length === 0) return fallback;
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    throw new ConfigurationError(`${key} must be a positive integer.`);
  }
  return parsed;
}
