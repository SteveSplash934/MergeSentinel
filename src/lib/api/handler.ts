import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { AppError, Errors, type ValidationDetail } from "./errors";
import { logSanitized } from "./logger";

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export interface ApiSuccessMeta {
  trace_id: string;
}

export interface ApiSuccessBody<T = unknown> {
  success: true;
  message: string;
  meta: ApiSuccessMeta;
  data?: T;
}

export interface ApiErrorBody {
  success: false;
  error: {
    code: string;
    message: string;
    trace_id: string;
    details?: ValidationDetail[];
  };
}

export interface ApiHandlerResult<T = unknown> {
  status?: number;
  message: string;
  data?: T;
  headers?: Record<string, string>;
}

export interface ApiContext {
  traceId: string;
  pathname: string;
  method: string;
  ids: {
    user_id?: string;
    repo_id?: string;
    report_id?: string;
    delivery_id?: string;
  };
}

export function resolveTraceId(req: Request): string {
  const incoming = req.headers.get("x-request-id")?.trim();
  if (incoming && UUID_REGEX.test(incoming)) {
    return incoming;
  }
  return randomUUID();
}

export async function parseJsonBody(req: Request): Promise<unknown> {
  const raw = await req.text();
  if (!raw || raw.trim().length === 0) {
    throw Errors.malformedJson("Request body must be valid JSON.");
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Errors.malformedJson();
  }
}

export async function parseOptionalJsonBody(req: Request): Promise<unknown> {
  const raw = await req.text();
  if (!raw || raw.trim().length === 0) {
    return {};
  }
  try {
    return JSON.parse(raw);
  } catch {
    throw Errors.malformedJson();
  }
}

export function validateWithSchema<S extends z.ZodType>(
  schema: S,
  input: unknown,
): z.infer<S> {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const details: ValidationDetail[] = parsed.error.issues.map((issue) => ({
      field: issue.path.length > 0 ? issue.path.join(".") : "body",
      message: issue.message,
    }));
    throw Errors.validation(details);
  }
  return parsed.data;
}

/**
 * Mandatory Route Handler wrapper enforcing:
 * - UUIDv4 trace_id in X-Trace-Id header, response body, and sanitized logs
 * - Consistent success/error JSON envelopes
 * - Sanitized error handling (never leaks raw DB/AWS errors or stack traces)
 */
export function withApiHandler<
  TParams extends Record<string, string> = Record<string, string>,
>(
  handler: (
    req: Request,
    ctx: ApiContext,
    routeContext: { params: Promise<TParams> },
  ) => Promise<ApiHandlerResult | NextResponse>,
) {
  return async (
    req: Request,
    routeContext?: { params: Promise<TParams> },
  ): Promise<Response> => {
    const startedAt = Date.now();
    const traceId = resolveTraceId(req);
    const url = new URL(req.url);
    const ctx: ApiContext = {
      traceId,
      pathname: url.pathname,
      method: req.method,
      ids: {},
    };

    try {
      const resolvedRouteContext = routeContext ?? {
        params: Promise.resolve({} as TParams),
      };
      const result = await handler(req, ctx, resolvedRouteContext);

      if (result instanceof NextResponse || result instanceof Response) {
        result.headers.set("X-Trace-Id", traceId);
        logSanitized("info", "api_request", {
          trace_id: traceId,
          method: req.method,
          pathname: url.pathname,
          status: result.status,
          latency_ms: Date.now() - startedAt,
          ...ctx.ids,
        });
        return result;
      }

      const status = result.status ?? 200;
      if (status === 204) {
        const res = new NextResponse(null, { status: 204 });
        res.headers.set("X-Trace-Id", traceId);
        logSanitized("info", "api_request", {
          trace_id: traceId,
          method: req.method,
          pathname: url.pathname,
          status: 204,
          latency_ms: Date.now() - startedAt,
          ...ctx.ids,
        });
        return res;
      }

      const body: ApiSuccessBody = {
        success: true,
        message: result.message,
        meta: { trace_id: traceId },
      };
      if (result.data !== undefined) {
        body.data = result.data;
      }

      const res = NextResponse.json(body, { status });
      res.headers.set("X-Trace-Id", traceId);
      if (result.headers) {
        for (const [k, v] of Object.entries(result.headers)) {
          res.headers.set(k, v);
        }
      }

      logSanitized("info", "api_request", {
        trace_id: traceId,
        method: req.method,
        pathname: url.pathname,
        status,
        latency_ms: Date.now() - startedAt,
        ...ctx.ids,
      });

      return res;
    } catch (err) {
      if (err instanceof AppError) {
        const body: ApiErrorBody = {
          success: false,
          error: {
            code: err.code,
            message: err.message,
            trace_id: traceId,
            ...(err.details ? { details: err.details } : {}),
          },
        };
        const res = NextResponse.json(body, { status: err.status });
        res.headers.set("X-Trace-Id", traceId);
        logSanitized(err.status >= 500 ? "error" : "warn", "api_error", {
          trace_id: traceId,
          method: req.method,
          pathname: url.pathname,
          status: err.status,
          latency_ms: Date.now() - startedAt,
          error_code: err.code,
          error_type: err.name,
          ...ctx.ids,
        });
        return res;
      }

      const errorType = err instanceof Error ? err.name : "UnknownError";
      const body: ApiErrorBody = {
        success: false,
        error: {
          code: "INTERNAL_SERVER_ERROR",
          message: "An unexpected internal error occurred.",
          trace_id: traceId,
        },
      };
      const res = NextResponse.json(body, { status: 500 });
      res.headers.set("X-Trace-Id", traceId);
      logSanitized("error", "api_unhandled_error", {
        trace_id: traceId,
        method: req.method,
        pathname: url.pathname,
        status: 500,
        latency_ms: Date.now() - startedAt,
        error_code: "INTERNAL_SERVER_ERROR",
        error_type: errorType,
        ...ctx.ids,
      });
      return res;
    }
  };
}
