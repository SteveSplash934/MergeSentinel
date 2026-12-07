import { z } from "zod";
import { Errors } from "./errors";

export async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 10_000,
): Promise<Response> {
  const signal = init.signal
    ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
    : AbortSignal.timeout(timeoutMs);

  return fetch(url, {
    ...init,
    signal,
  });
}

const cursorPayloadSchema = z.object({
  created_at: z.string().datetime(),
  id: z.string().uuid(),
});

export type KeysetCursor = z.infer<typeof cursorPayloadSchema>;

export function encodeCursor(cursor: KeysetCursor): string {
  return Buffer.from(JSON.stringify(cursor), "utf8").toString("base64url");
}

export function decodeCursor(raw: string): KeysetCursor {
  try {
    const json = Buffer.from(raw, "base64url").toString("utf8");
    const parsed = cursorPayloadSchema.safeParse(JSON.parse(json));
    if (!parsed.success) {
      throw new Error("invalid cursor");
    }
    return parsed.data;
  } catch {
    throw Errors.validation([
      { field: "cursor", message: "Pagination cursor is invalid." },
    ]);
  }
}

export const paginationQuerySchema = z.object({
  cursor: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});
