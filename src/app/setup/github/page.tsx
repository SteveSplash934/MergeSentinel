"use client";

import { Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { CheckCircle2, AlertTriangle, RefreshCw, ShieldCheck, ExternalLink } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

function GitHubSetupContent() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const installationIdParam = searchParams.get("installation_id");
  const setupAction = searchParams.get("setup_action");
  const appSlug = process.env.NEXT_PUBLIC_GITHUB_APP_SLUG;

  const [status, setStatus] = useState<"idle" | "syncing" | "success" | "error">(
    installationIdParam ? "syncing" : "idle",
  );
  const [message, setMessage] = useState<string>("");
  const [counts, setCounts] = useState<{
    installationsCount: number;
    repositoriesCount: number;
  } | null>(null);

  const executeSync = useCallback(async () => {
    const parsedId = installationIdParam ? Number(installationIdParam) : undefined;
    const body =
      parsedId && Number.isInteger(parsedId) && parsedId > 0
        ? { installationId: parsedId }
        : {};
    const res = await fetch("/api/installations/sync", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    const json = (await res.json()) as {
      success: boolean;
      message?: string;
      data?: { installationsCount: number; repositoriesCount: number };
      error?: { code: string; message: string };
    };
    return { ok: res.ok, httpStatus: res.status, json };
  }, [installationIdParam]);

  const runSync = useCallback(() => {
    setStatus("syncing");
    setMessage("");
    executeSync()
      .then(({ ok, httpStatus, json }) => {
        if (!ok || !json.success) {
          if (httpStatus === 401) {
            router.push(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
            return;
          }
          setStatus("error");
          setMessage(json.error?.message ?? "Installation verification failed.");
          return;
        }
        setCounts(json.data ?? null);
        setStatus("success");
        setMessage(json.message ?? "Installations verified and synced.");
      })
      .catch(() => {
        setStatus("error");
        setMessage("Network error while verifying GitHub installation.");
      });
  }, [executeSync, router]);

  useEffect(() => {
    if (!installationIdParam) return;
    let cancelled = false;
    executeSync()
      .then(({ ok, httpStatus, json }) => {
        if (cancelled) return;
        if (!ok || !json.success) {
          if (httpStatus === 401) {
            router.push(`/sign-in?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
            return;
          }
          setStatus("error");
          setMessage(json.error?.message ?? "Installation verification failed.");
          return;
        }
        setCounts(json.data ?? null);
        setStatus("success");
        setMessage(json.message ?? "Installations verified and synced.");
      })
      .catch(() => {
        if (!cancelled) {
          setStatus("error");
          setMessage("Network error while verifying GitHub installation.");
        }
      });
    return () => {
      cancelled = true;
    };
  }, [installationIdParam, executeSync, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-background p-4 text-foreground">
      <Card className="w-full max-w-lg border-border bg-card">
        <CardHeader>
          <div className="flex items-center gap-2 text-primary">
            <ShieldCheck className="h-5 w-5" />
            <span className="text-xs font-semibold uppercase tracking-wider">
              GitHub App Connection
            </span>
          </div>
          <CardTitle className="mt-2 text-xl">
            Verify &amp; Sync GitHub App Installation
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            MergeSentinel verifies installation ownership directly with your GitHub OAuth session before exposing repositories.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {installationIdParam && (
            <div className="rounded-md border border-border bg-muted/40 p-3 text-xs text-muted-foreground">
              <p className="break-all">
                Callback action: <span className="font-mono text-foreground">{setupAction ?? "install"}</span> · Installation ID:{" "}
                <span className="font-mono text-foreground">{installationIdParam}</span>
              </p>
            </div>
          )}

          {status === "success" && (
            <Alert>
              <CheckCircle2 className="h-4 w-4" />
              <AlertTitle>Installation Verified</AlertTitle>
              <AlertDescription>
                {message}
                {counts && (
                  <span className="mt-1 block text-xs text-muted-foreground">
                    Synced {counts.installationsCount} installation(s) and {counts.repositoriesCount} eligible admin/maintainer repositories.
                  </span>
                )}
              </AlertDescription>
            </Alert>
          )}

          {status === "error" && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Verification Failed</AlertTitle>
              <AlertDescription>{message}</AlertDescription>
            </Alert>
          )}

          <div className="flex flex-col gap-3 sm:flex-row">
            <Button
              onClick={runSync}
              disabled={status === "syncing"}
              className="min-h-11 flex-1"
            >
              <RefreshCw className={`mr-2 h-4 w-4 ${status === "syncing" ? "animate-spin" : ""}`} />
              {status === "syncing" ? "Verifying with GitHub..." : "Verify & Sync Repositories"}
            </Button>

            {appSlug && (
              <a
                href={`https://github.com/apps/${appSlug}/installations/new`}
                target="_blank"
                rel="noreferrer"
                className={cn(buttonVariants({ variant: "outline" }), "min-h-11")}
              >
                Install on GitHub
                <ExternalLink className="ml-2 h-4 w-4" />
              </a>
            )}
          </div>

          <div className="flex justify-between pt-2 text-sm">
            <Link href="/repositories" className="text-primary underline-offset-4 hover:underline">
              Go to Repositories →
            </Link>
            <Link href="/" className="text-muted-foreground hover:text-foreground">
              Overview
            </Link>
          </div>
        </CardContent>
      </Card>
    </main>
  );
}

export default function GitHubSetupPage() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen items-center justify-center bg-background p-4 text-muted-foreground">
          Loading GitHub setup...
        </main>
      }
    >
      <GitHubSetupContent />
    </Suspense>
  );
}
