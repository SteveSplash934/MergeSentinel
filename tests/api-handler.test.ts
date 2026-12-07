import { describe, expect, it } from "bun:test";
import { z } from "zod";
import {
  parseJsonBody,
  validateWithSchema,
  withApiHandler,
} from "../src/lib/api/handler";
import { Errors } from "../src/lib/api/errors";
import { decodeCursor, encodeCursor } from "../src/lib/api/http";

describe("withApiHandler & API envelope", () => {
  it("wraps success responses with trace_id and X-Trace-Id header", async () => {
    const handler = withApiHandler(async () => ({
      status: 201,
      message: "Created resource",
      data: { ok: true },
    }));

    const res = await handler(new Request("https://example.com/api/test"));
    expect(res.status).toBe(201);
    const traceHeader = res.headers.get("X-Trace-Id");
    expect(traceHeader).toBeTruthy();

    const json = await res.json();
    expect(json).toEqual({
      success: true,
      message: "Created resource",
      meta: { trace_id: traceHeader },
      data: { ok: true },
    });
  });

  it("inherits valid UUIDv4 X-Request-Id header", async () => {
    const reqId = "11111111-1111-4111-8111-111111111111";
    const handler = withApiHandler(async (_req, ctx) => ({
      message: "OK",
      data: { traceId: ctx.traceId },
    }));

    const res = await handler(
      new Request("https://example.com/api/test", {
        headers: { "x-request-id": reqId },
      }),
    );
    expect(res.headers.get("X-Trace-Id")).toBe(reqId);
    const json = await res.json();
    expect(json.meta.trace_id).toBe(reqId);
  });

  it("maps malformed JSON to 400 MALFORMED_JSON", async () => {
    const handler = withApiHandler(async (req) => {
      await parseJsonBody(req);
      return { message: "OK" };
    });

    const res = await handler(
      new Request("https://example.com/api/test", {
        method: "POST",
        body: "{bad-json",
      }),
    );
    expect(res.status).toBe(400);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("MALFORMED_JSON");
    expect(json.error.trace_id).toBe(res.headers.get("X-Trace-Id"));
  });

  it("maps Zod validation errors to 422 VALIDATION_ERROR with field details", async () => {
    const schema = z.object({ limit: z.number().int().min(1) });
    const handler = withApiHandler(async (req) => {
      const body = await parseJsonBody(req);
      validateWithSchema(schema, body);
      return { message: "OK" };
    });

    const res = await handler(
      new Request("https://example.com/api/test", {
        method: "POST",
        body: JSON.stringify({ limit: 0 }),
      }),
    );
    expect(res.status).toBe(422);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("VALIDATION_ERROR");
    expect(json.error.details[0].field).toBe("limit");
  });

  it("sanitizes unexpected errors as 500 without leaking raw messages", async () => {
    const handler = withApiHandler(async () => {
      throw new Error("FATAL: password authentication failed for user postgres on arn:aws:sqs:123");
    });

    const res = await handler(new Request("https://example.com/api/test"));
    expect(res.status).toBe(500);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("INTERNAL_SERVER_ERROR");
    expect(json.error.message).not.toContain("postgres");
    expect(json.error.message).not.toContain("arn:aws");
  });

  it("supports typed AppError responses and 204 empty body", async () => {
    const forbiddenHandler = withApiHandler(async () => {
      throw Errors.githubPermissionRequired();
    });
    const res403 = await forbiddenHandler(new Request("https://example.com/api/test"));
    expect(res403.status).toBe(403);
    const j403 = await res403.json();
    expect(j403.error.code).toBe("GITHUB_PERMISSION_REQUIRED");

    const noContentHandler = withApiHandler(async () => ({
      status: 204,
      message: "Deleted",
    }));
    const res204 = await noContentHandler(new Request("https://example.com/api/test"));
    expect(res204.status).toBe(204);
    expect(await res204.text()).toBe("");
  });

  it("encodes and validates keyset cursors", () => {
    const cursor = {
      created_at: "2026-12-07T00:00:00.000Z",
      id: "22222222-2222-4222-8222-222222222222",
    };
    const encoded = encodeCursor(cursor);
    expect(decodeCursor(encoded)).toEqual(cursor);
    expect(() => decodeCursor("tampered")).toThrow();
  });
});
