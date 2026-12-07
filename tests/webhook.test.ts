import { describe, expect, it } from "bun:test";
import { createHmac } from "node:crypto";
import { POST } from "../src/app/api/webhooks/github/route";
import {
  HANDLED_WEBHOOK_EVENTS,
  shouldAnalyzePullRequest,
} from "../src/lib/github/webhook-handlers";

describe("GitHub Webhook contract & allowlist", () => {
  it("rejects invalid or missing HMAC-SHA256 signature with 401", async () => {
    process.env.GITHUB_WEBHOOK_SECRET = "test-secret-123";
    const req = new Request("https://example.com/api/webhooks/github", {
      method: "POST",
      headers: {
        "x-github-delivery": "deliv-1",
        "x-github-event": "pull_request",
        "x-hub-signature-256": "sha256=invalid",
      },
      body: JSON.stringify({ action: "closed" }),
    });

    const res = await POST(req);
    expect(res.status).toBe(401);
    const json = await res.json();
    expect(json.success).toBe(false);
    expect(json.error.code).toBe("UNAUTHORIZED");
  });

  it("acknowledges unhandled verified event types with 200 no-op", async () => {
    const secret = "test-secret-123";
    process.env.GITHUB_WEBHOOK_SECRET = secret;
    const body = JSON.stringify({ zen: "Keep it logically awesome." });
    const sig = "sha256=" + createHmac("sha256", secret).update(body).digest("hex");

    const req = new Request("https://example.com/api/webhooks/github", {
      method: "POST",
      headers: {
        "x-github-delivery": "deliv-ping-1",
        "x-github-event": "ping",
        "x-hub-signature-256": sig,
      },
      body,
    });

    const res = await POST(req);
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.success).toBe(true);
    expect(json.data.outcome).toBe("ignored_noop");
  });

  it("analyzes only closed pull_request events with merged=true", () => {
    const base = {
      repository: {
        id: 100,
        name: "repo",
        full_name: "org/repo",
        owner: { login: "org" },
      },
      pull_request: {
        number: 42,
        title: "Add auth guard",
        html_url: "https://github.com/org/repo/pull/42",
        merged: false,
        base: { ref: "main" },
        head: { ref: "feat/auth", sha: "abcdef1234567" },
      },
    };

    expect(shouldAnalyzePullRequest({ ...base, action: "closed" }).analyze).toBe(false);
    expect(
      shouldAnalyzePullRequest({
        ...base,
        action: "opened",
        pull_request: { ...base.pull_request, merged: true },
      }).analyze,
    ).toBe(false);
    expect(
      shouldAnalyzePullRequest({
        ...base,
        action: "closed",
        pull_request: { ...base.pull_request, merged: true },
      }).analyze,
    ).toBe(true);
    expect(HANDLED_WEBHOOK_EVENTS.has("push")).toBe(false);
    expect(HANDLED_WEBHOOK_EVENTS.has("installation")).toBe(true);
  });
});
