import { NextResponse } from "next/server";
import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth/better-auth";

/**
 * Handles Better Auth routes and intercepts GitHub App post-install OAuth redirects
 * (which carry installation_id/setup_action without a Better Auth OAuth state param)
 * so users are routed cleanly to /setup/github instead of /?error=state_not_found.
 */
export async function GET(req: Request) {
  const url = new URL(req.url);
  if (url.pathname === "/api/auth/callback/github") {
    const hasState = url.searchParams.has("state");
    const installationId = url.searchParams.get("installation_id");
    const setupAction = url.searchParams.get("setup_action");

    if (!hasState && (installationId || setupAction)) {
      const target = new URL("/setup/github", url.origin);
      if (installationId) target.searchParams.set("installation_id", installationId);
      if (setupAction) target.searchParams.set("setup_action", setupAction);
      return NextResponse.redirect(target);
    }
  }

  return toNextJsHandler(getAuth()).GET(req);
}

export async function POST(req: Request) {
  return toNextJsHandler(getAuth()).POST(req);
}
