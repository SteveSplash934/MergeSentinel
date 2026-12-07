import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderGit2,
  GitMerge,
  MailWarning,
  PlusCircle,
} from "lucide-react";
import { getOptionalSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { BrandLogo } from "@/components/brand-logo";
import { OverviewActions } from "@/components/overview/overview-actions";
import { ThemeToggle } from "@/components/theme-toggle";
import { AnalysisStatusBadge, RiskBadge } from "@/components/status-badges";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "@/lib/utils";

export const dynamic = "force-dynamic";

export default async function HomePage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const session = await getOptionalSession();
  const { error: authError } = await searchParams;

  if (!session) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center bg-background p-4 text-foreground">
        <div className="w-full max-w-2xl space-y-6 rounded-xl border border-border bg-card p-6 shadow-sm sm:p-8">
          <div className="flex items-center justify-between gap-2">
            <BrandLogo />
            <ThemeToggle compact />
          </div>
          {authError && (
            <Alert variant="destructive">
              <AlertTriangle className="h-4 w-4" />
              <AlertTitle>Authentication Notice</AlertTitle>
              <AlertDescription>
                GitHub returned <span className="font-mono">{authError}</span>. Please sign in again below.
              </AlertDescription>
            </Alert>
          )}
          <div className="space-y-2">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">
              Post-merge risk triage and plain-English release briefs
            </h1>
            <p className="text-sm text-muted-foreground sm:text-base">
              Catch silent breaking changes, unsafe DB migrations, auth regressions, and config drift immediately after merge—and keep stakeholders aligned without PR comment noise.
            </p>
          </div>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                6 Risk Categories
              </p>
              <p className="mt-1 text-sm">
                API breaks, migrations, config drift, auth, security, runtime deps.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                Durable Pipeline
              </p>
              <p className="mt-1 text-sm">
                Signed webhooks, SQS + DLQ, DynamoDB circuit breakers, Amazon Bedrock.
              </p>
            </div>
            <div className="rounded-lg border border-border bg-background p-3">
              <p className="text-xs font-semibold uppercase text-muted-foreground">
                Threshold Digests
              </p>
              <p className="mt-1 text-sm">
                Resend release briefs gated by per-repo severity preferences.
              </p>
            </div>
          </div>
          <div className="flex flex-col gap-3 sm:flex-row">
            <Link
              href="/sign-in"
              className={cn(
                buttonVariants({ variant: "default" }),
                "min-h-11 bg-primary text-primary-foreground",
              )}
            >
              Sign in with GitHub
              <ArrowRight className="ml-2 h-4 w-4" />
            </Link>
          </div>
        </div>
      </main>
    );
  }

  const pool = getPgPool();
  const userId = session.user.id;

  const [connectionState, metricsRes, recentAlertsRes, failedDeliveriesRes] =
    await Promise.all([
      getUserConnectionState(userId),
      pool.query<{
        watched_repos: string;
        reports_30d: string;
        high_risk_30d: string;
        delayed_or_failed_30d: string;
      }>(
        `SELECT
           (SELECT count(*)::text FROM public.user_repo_subscriptions
            WHERE user_id = $1 AND enabled = true AND status = 'active') AS watched_repos,
           (SELECT count(*)::text FROM public.pr_reports pr
            JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
            WHERE pr.is_latest = true
              AND cp.lifecycle_state <> 'purged'
              AND pr.created_at >= now() - interval '30 days'
              AND (
                EXISTS (SELECT 1 FROM public.user_repo_subscriptions urs WHERE urs.canonical_repo_id = cp.canonical_repo_id AND urs.user_id = $1 AND urs.enabled = true AND urs.status = 'active')
                OR EXISTS (SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id AND ura.user_id = $1)
              )) AS reports_30d,
           (SELECT count(*)::text FROM public.pr_reports pr
            JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
            WHERE pr.is_latest = true
              AND cp.lifecycle_state <> 'purged'
              AND pr.overall_risk IN ('High', 'Critical')
              AND pr.created_at >= now() - interval '30 days'
              AND (
                EXISTS (SELECT 1 FROM public.user_repo_subscriptions urs WHERE urs.canonical_repo_id = cp.canonical_repo_id AND urs.user_id = $1 AND urs.enabled = true AND urs.status = 'active')
                OR EXISTS (SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id AND ura.user_id = $1)
              )) AS high_risk_30d,
           (SELECT count(*)::text FROM public.pr_reports pr
            JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
            WHERE pr.is_latest = true
              AND cp.lifecycle_state <> 'purged'
              AND pr.status IN ('delayed', 'failed')
              AND pr.created_at >= now() - interval '30 days'
              AND (
                EXISTS (SELECT 1 FROM public.user_repo_subscriptions urs WHERE urs.canonical_repo_id = cp.canonical_repo_id AND urs.user_id = $1 AND urs.enabled = true AND urs.status = 'active')
                OR EXISTS (SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id AND ura.user_id = $1)
              )) AS delayed_or_failed_30d`,
        [userId],
      ),
      pool.query<{
        report_id: string;
        repo_full_name: string;
        pr_number: number;
        title: string;
        status: string;
        overall_risk: string | null;
        created_at: string;
      }>(
        `SELECT
           pr.id AS report_id,
           gr.full_name AS repo_full_name,
           cp.pr_number,
           cp.title,
           pr.status,
           pr.overall_risk,
           pr.created_at
         FROM public.pr_reports pr
         JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
         JOIN public.github_repositories gr ON gr.id = cp.canonical_repo_id
         WHERE pr.is_latest = true
           AND cp.lifecycle_state <> 'purged'
           AND (
             EXISTS (SELECT 1 FROM public.user_repo_subscriptions urs WHERE urs.canonical_repo_id = cp.canonical_repo_id AND urs.user_id = $1 AND urs.enabled = true AND urs.status = 'active')
             OR EXISTS (SELECT 1 FROM public.user_report_access ura WHERE ura.canonical_pr_id = cp.id AND ura.user_id = $1)
           )
         ORDER BY pr.created_at DESC, pr.id DESC
         LIMIT 6`,
        [userId],
      ),
      pool.query<{ cnt: string }>(
        `SELECT count(*)::text AS cnt
         FROM public.report_deliveries rd
         WHERE rd.recipient_user_id = $1
           AND rd.status = 'failed'`,
        [userId],
      ),
    ]);

  const metrics = metricsRes.rows[0] ?? {
    watched_repos: "0",
    reports_30d: "0",
    high_risk_30d: "0",
    delayed_or_failed_30d: "0",
  };
  const failedEmailCount = Number(failedDeliveriesRes.rows[0]?.cnt ?? "0");
  const delayedOrFailedCount = Number(metrics.delayed_or_failed_30d);
  const { connectedInstallationsCount, eligibleReposCount, watchedReposCount } =
    connectionState;

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold tracking-tight">Overview</h1>
              {connectedInstallationsCount > 0 ? (
                <Badge
                  variant="outline"
                  className="border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300"
                >
                  <CheckCircle2 className="mr-1 h-3 w-3" />
                  GitHub Connected ({connectedInstallationsCount})
                </Badge>
              ) : (
                <Badge variant="outline" className="text-muted-foreground">
                  GitHub Not Connected
                </Badge>
              )}
            </div>
            <p className="text-sm text-muted-foreground">
              30-day post-merge risk posture and pipeline health.
            </p>
          </div>
          <OverviewActions />
        </div>

        {authError && (
          <Alert>
            <AlertTriangle className="h-4 w-4" />
            <AlertTitle>OAuth Callback Notice</AlertTitle>
            <AlertDescription>
              GitHub redirected with <span className="font-mono">{authError}</span>. Your session is active—if you just installed or updated the GitHub App, open{" "}
              <Link href="/setup/github" className="underline">
                Manage / Sync App
              </Link>{" "}
              to refresh your repositories.
            </AlertDescription>
          </Alert>
        )}

        {/* State-aware setup progress banner */}
        {connectedInstallationsCount === 0 && (
          <Alert>
            <PlusCircle className="h-4 w-4" />
            <AlertTitle>Step 1: Connect your GitHub App</AlertTitle>
            <AlertDescription className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <span>
                Install and verify the MergeSentinel GitHub App to list eligible repositories.
              </span>
              <Link
                href="/setup/github"
                className={cn(buttonVariants({ variant: "default", size: "sm" }), "min-h-11 shrink-0")}
              >
                Connect GitHub App
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {connectedInstallationsCount > 0 && watchedReposCount === 0 && (
          <Alert>
            <FolderGit2 className="h-4 w-4" />
            <AlertTitle>
              GitHub App Connected ({eligibleReposCount} eligible repo{eligibleReposCount === 1 ? "" : "s"}) — Enable Monitoring Next
            </AlertTitle>
            <AlertDescription className="flex flex-col gap-3 pt-1 sm:flex-row sm:items-center sm:justify-between">
              <span>
                Your GitHub account is connected. Toggle <strong>Monitor PRs</strong> on at least one repository to start analyzing merged PRs.
              </span>
              <Link
                href="/repositories"
                className={cn(buttonVariants({ variant: "default", size: "sm" }), "min-h-11 shrink-0")}
              >
                Enable Repo Monitoring
              </Link>
            </AlertDescription>
          </Alert>
        )}

        {connectedInstallationsCount > 0 &&
          watchedReposCount > 0 &&
          recentAlertsRes.rows.length === 0 && (
            <Alert>
              <GitMerge className="h-4 w-4" />
              <AlertTitle>
                Monitoring Active on {watchedReposCount} Repositor{watchedReposCount === 1 ? "y" : "ies"}
              </AlertTitle>
              <AlertDescription>
                Merge a pull request in a monitored repository to generate your first post-merge risk report and Resend release brief.
              </AlertDescription>
            </Alert>
          )}

        {(delayedOrFailedCount > 0 || failedEmailCount > 0) && (
          <div className="space-y-3">
            {delayedOrFailedCount > 0 && (
              <Alert variant="destructive">
                <AlertTriangle className="h-4 w-4" />
                <AlertTitle>Analysis Attention Needed</AlertTitle>
                <AlertDescription>
                  {delayedOrFailedCount} merged PR report(s) in the last 30 days are delayed or failed. Review status and rerun eligible reports from{" "}
                  <Link href="/reports?status=failed" className="underline">
                    Reports
                  </Link>
                  .
                </AlertDescription>
              </Alert>
            )}
            {failedEmailCount > 0 && (
              <Alert>
                <MailWarning className="h-4 w-4" />
                <AlertTitle>Email Delivery Failures</AlertTitle>
                <AlertDescription>
                  {failedEmailCount} release brief email delivery attempt(s) failed. Report data remains intact in your dashboard.
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}

        {/* 30-Day Summary Metric Cards (2x2 on mobile) */}
        <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1 sm:p-6 sm:pb-2">
              <CardDescription className="text-xs sm:text-sm">Watched Repos</CardDescription>
              <FolderGit2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            </CardHeader>
            <CardContent className="p-3 pt-0 sm:p-6 sm:pt-0">
              <p className="text-2xl font-semibold sm:text-3xl">{metrics.watched_repos}</p>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1 sm:p-6 sm:pb-2">
              <CardDescription className="text-xs sm:text-sm">Reports (30d)</CardDescription>
              <CheckCircle2 className="h-4 w-4 shrink-0 text-muted-foreground" />
            </CardHeader>
            <CardContent className="p-3 pt-0 sm:p-6 sm:pt-0">
              <p className="text-2xl font-semibold sm:text-3xl">{metrics.reports_30d}</p>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1 sm:p-6 sm:pb-2">
              <CardDescription className="text-xs sm:text-sm">High / Critical (30d)</CardDescription>
              <AlertTriangle className="h-4 w-4 shrink-0 text-muted-foreground" />
            </CardHeader>
            <CardContent className="p-3 pt-0 sm:p-6 sm:pt-0">
              <p className="text-2xl font-semibold sm:text-3xl">{metrics.high_risk_30d}</p>
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader className="flex flex-row items-center justify-between space-y-0 p-3 pb-1 sm:p-6 sm:pb-2">
              <CardDescription className="text-xs sm:text-sm">Delayed / Failed</CardDescription>
              <Clock className="h-4 w-4 shrink-0 text-muted-foreground" />
            </CardHeader>
            <CardContent className="p-3 pt-0 sm:p-6 sm:pt-0">
              <p className="text-2xl font-semibold sm:text-3xl">{metrics.delayed_or_failed_30d}</p>
            </CardContent>
          </Card>
        </div>

        {/* Recent Reports */}
        <Card className="border-border bg-card">
          <CardHeader>
            <CardTitle className="text-lg">Recent Merged PR Reports</CardTitle>
            <CardDescription>
              Latest post-merge risk evaluations across your watched repositories.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {recentAlertsRes.rows.length === 0 ? (
              <div className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
                {connectedInstallationsCount === 0 ? (
                  <>
                    No reports yet.{" "}
                    <Link href="/setup/github" className="text-primary underline">
                      Connect a GitHub App installation
                    </Link>{" "}
                    and enable monitoring on a repository to begin.
                  </>
                ) : watchedReposCount === 0 ? (
                  <>
                    Your GitHub App is connected ({eligibleReposCount} repo{eligibleReposCount === 1 ? "" : "s"} synced), but monitoring is not enabled yet.{" "}
                    <Link href="/repositories" className="text-primary underline">
                      Enable monitoring on a repository
                    </Link>{" "}
                    to receive post-merge reports.
                  </>
                ) : (
                  <>
                    Monitoring is active on {watchedReposCount} repo{watchedReposCount === 1 ? "" : "s"}. Merge a PR on GitHub and your first report will appear here within 60 seconds.
                  </>
                )}
              </div>
            ) : (
              <div className="space-y-3">
                {recentAlertsRes.rows.map((item) => (
                  <Link
                    key={item.report_id}
                    href={`/reports/${item.report_id}`}
                    className="flex min-h-11 flex-col justify-between gap-2 rounded-lg border border-border bg-background p-4 transition-colors hover:bg-muted/40 sm:flex-row sm:items-center"
                  >
                    <div className="min-w-0 space-y-1">
                      <p className="break-all font-mono text-xs text-muted-foreground">
                        {item.repo_full_name} #{item.pr_number}
                      </p>
                      <p className="font-medium text-foreground">{item.title}</p>
                    </div>
                    <div className="flex shrink-0 items-center gap-2">
                      <AnalysisStatusBadge status={item.status} />
                      <RiskBadge risk={item.overall_risk} />
                    </div>
                  </Link>
                ))}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
