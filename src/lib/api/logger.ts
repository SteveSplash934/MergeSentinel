export interface SanitizedLogContext {
  trace_id: string;
  method?: string;
  pathname?: string;
  status?: number;
  latency_ms?: number;
  user_id?: string;
  repo_id?: string;
  report_id?: string;
  delivery_id?: string;
  github_delivery_id?: string;
  error_code?: string;
  error_type?: string;
  pipeline_status?: string;
  token_count?: number;
  llm_provider?: string;
  model_id?: string;
}

/**
 * Emits sanitized JSON structured logs per ADR-018.
 * Never log PR titles, branch names, file paths, diffs, prompts/responses, or emails.
 */
export function logSanitized(
  level: "info" | "warn" | "error",
  event: string,
  ctx: SanitizedLogContext,
): void {
  const payload: Record<string, unknown> = {
    ts: new Date().toISOString(),
    level,
    event,
    trace_id: ctx.trace_id,
  };

  if (ctx.method) payload.method = ctx.method;
  if (ctx.pathname) payload.pathname = ctx.pathname;
  if (ctx.status !== undefined) payload.status = ctx.status;
  if (ctx.latency_ms !== undefined) payload.latency_ms = ctx.latency_ms;
  if (ctx.user_id) payload.user_id = ctx.user_id;
  if (ctx.repo_id) payload.repo_id = ctx.repo_id;
  if (ctx.report_id) payload.report_id = ctx.report_id;
  if (ctx.delivery_id) payload.delivery_id = ctx.delivery_id;
  if (ctx.github_delivery_id) payload.github_delivery_id = ctx.github_delivery_id;
  if (ctx.error_code) payload.error_code = ctx.error_code;
  if (ctx.error_type) payload.error_type = ctx.error_type;
  if (ctx.pipeline_status) payload.pipeline_status = ctx.pipeline_status;
  if (ctx.token_count !== undefined) payload.token_count = ctx.token_count;
  if (ctx.llm_provider) payload.llm_provider = ctx.llm_provider;
  if (ctx.model_id) payload.model_id = ctx.model_id;

  const line = JSON.stringify(payload);
  if (level === "error") {
    console.error(line);
  } else if (level === "warn") {
    console.warn(line);
  } else {
    console.info(line);
  }
}
