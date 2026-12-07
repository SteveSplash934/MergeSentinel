"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertTriangle,
  ExternalLink,
  HelpCircle,
  RefreshCw,
} from "lucide-react";
import {
  AnalysisStatusBadge,
  DeliveryStatusBadge,
  RiskBadge,
} from "@/components/status-badges";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import type { ReportPayloadV1 } from "@/lib/analysis/schema";

interface ReportDetailProps {
  report: {
    id: string;
    repoFullName: string;
    prNumber: number;
    title: string;
    htmlUrl: string;
    baseBranch: string;
    headBranch: string;
    headSha: string;
    authorLogin: string;
    mergedAt: string;
    version: number;
    isLatest: boolean;
    status: string;
    overallRisk: string | null;
    payload: ReportPayloadV1 | null;
    partialMetadata: {
      analyzedCount: number;
      skippedCount: number;
      skippedPaths: string[];
    } | null;
    errorCode: string | null;
    createdAt: string;
  };
  canRerun: boolean;
  versions: Array<{
    id: string;
    version: number;
    isLatest: boolean;
    status: string;
    overallRisk: string | null;
  }>;
  deliveries: Array<{
    id: string;
    recipientEmail: string;
    status: string;
    attemptCount: number;
    lastErrorCode: string | null;
    sentAt: string | null;
  }>;
}

export function ReportDetailClient({
  report,
  canRerun,
  versions,
  deliveries,
}: ReportDetailProps) {
  const router = useRouter();
  const [rerunning, setRerunning] = useState(false);
  const [rerunMessage, setRerunMessage] = useState<{
    type: "ok" | "err";
    text: string;
  } | null>(null);

  const inFlight = ["queued", "analyzing", "delayed"].includes(report.status);

  async function handleRerun() {
    setRerunning(true);
    setRerunMessage(null);
    try {
      const res = await fetch(`/api/reports/${report.id}/rerun`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        data?: { reportId: string };
        error?: { message: string };
      };
      if (!res.ok || !json.success) {
        setRerunMessage({
          type: "err",
          text: json.error?.message ?? "Unable to trigger rerun.",
        });
      } else {
        setRerunMessage({
          type: "ok",
          text: json.message ?? "Rerun queued.",
        });
        if (json.data?.reportId) {
          router.push(`/reports/${json.data.reportId}`);
          router.refresh();
        }
      }
    } catch {
      setRerunMessage({ type: "err", text: "Network error triggering rerun." });
    } finally {
      setRerunning(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-border bg-card p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/60 pb-3">
          <p className="min-w-0 break-all font-mono text-xs text-muted-foreground">
            {report.repoFullName} · PR #{report.prNumber} · {report.baseBranch} ← {report.headBranch}
          </p>
          <div className="flex shrink-0 items-center gap-2">
            <AnalysisStatusBadge status={report.status} />
            <RiskBadge risk={report.overallRisk} />
          </div>
        </div>

        <div className="mt-3 flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div className="min-w-0 flex-1 space-y-1.5">
            <h1 className="text-xl font-semibold tracking-tight sm:text-2xl">
              {report.title}
            </h1>
            <p className="break-all font-mono text-xs text-muted-foreground">
              SHA: {report.headSha} · Author: {report.authorLogin}
            </p>
          </div>

          <div
            className={cn(
              "grid shrink-0 gap-2 sm:flex sm:items-center",
              canRerun ? "grid-cols-2" : "grid-cols-1",
            )}
          >
            <a
              href={report.htmlUrl}
              target="_blank"
              rel="noreferrer"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "min-h-10 w-full justify-center whitespace-nowrap sm:w-auto",
              )}
            >
              GitHub PR
              <ExternalLink className="ml-2 h-4 w-4" />
            </a>
            {canRerun && (
              <Button
                onClick={handleRerun}
                disabled={rerunning || inFlight}
                size="sm"
                className="min-h-10 w-full justify-center whitespace-nowrap sm:w-auto"
              >
                <RefreshCw className={`mr-2 h-4 w-4 ${rerunning ? "animate-spin" : ""}`} />
                {rerunning ? "Queuing..." : "Rerun Analysis"}
              </Button>
            )}
          </div>
        </div>
      </div>

      {/* Immutable Version Switcher (ADR-019) */}
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium text-muted-foreground">Versions:</span>
        {versions.map((v) => (
          <Link
            key={v.id}
            href={`/reports/${v.id}`}
            className={cn(
              buttonVariants({
                variant: v.id === report.id ? "default" : "outline",
                size: "sm",
              }),
              "min-h-9 gap-1.5",
            )}
          >
            <span>v{v.version}</span>
            {v.isLatest && (
              <Badge variant="secondary" className="text-[10px]">
                Latest
              </Badge>
            )}
          </Link>
        ))}
      </div>

      {rerunMessage && (
        <Alert variant={rerunMessage.type === "err" ? "destructive" : "default"}>
          <AlertDescription>{rerunMessage.text}</AlertDescription>
        </Alert>
      )}

      {report.status === "partial" && report.partialMetadata && (
        <Alert>
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Partial Diff Analysis</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>
              Analyzed {report.partialMetadata.analyzedCount} prioritized file(s); skipped{" "}
              {report.partialMetadata.skippedCount} file(s) due to token/byte budget.
            </p>
            {report.partialMetadata.skippedPaths.length > 0 && (
              <p className="break-all font-mono text-xs text-muted-foreground">
                Skipped: {report.partialMetadata.skippedPaths.join(", ")}
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {report.status === "failed" && (
        <Alert variant="destructive">
          <AlertTriangle className="h-4 w-4" />
          <AlertTitle>Analysis Failed</AlertTitle>
          <AlertDescription className="space-y-1">
            <p>
              Diagnostic code:{" "}
              <span className="font-mono">{report.errorCode ?? "ANALYSIS_FAILED"}</span>
            </p>
            {report.errorCode === "BEDROCK_NOT_AUTHORIZED" && (
              <p className="text-xs opacity-90">
                Amazon Bedrock rejected inference in the configured AWS account/region (account verification or model access authorization pending).
              </p>
            )}
            {report.errorCode === "BEDROCK_MODEL_UNAVAILABLE" && (
              <p className="text-xs opacity-90">
                The configured Bedrock model or inference profile is unavailable in this AWS region.
              </p>
            )}
            {report.errorCode === "BEDROCK_RATE_LIMITED" && (
              <p className="text-xs opacity-90">
                Amazon Bedrock rate or daily token quota limit was exceeded on the configured AWS account.
              </p>
            )}
            {report.errorCode === "BEDROCK_CIRCUIT_OPEN" && (
              <p className="text-xs opacity-90">
                Bedrock circuit breaker is temporarily open after repeated upstream failures. Retry in a minute.
              </p>
            )}
          </AlertDescription>
        </Alert>
      )}

      {report.payload ? (
        <div className="space-y-6">
          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-lg">Plain-English Summary</CardTitle>
            </CardHeader>
            <CardContent className="text-sm leading-relaxed">
              {report.payload.plain_english_summary}
            </CardContent>
          </Card>

          <Card className="border-border bg-card">
            <CardHeader>
              <CardTitle className="text-lg">
                Risk Findings ({report.payload.findings.length})
              </CardTitle>
              <CardDescription>
                Six-category risk evaluation with line references and uncertainty flags.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {report.payload.findings.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No elevated risk findings detected across the analyzed files.
                </p>
              ) : (
                report.payload.findings.map((f, idx) => (
                  <div
                    key={`${f.file_path}-${idx}`}
                    className="space-y-2 rounded-lg border border-border bg-background p-4"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <RiskBadge risk={f.severity} />
                      <Badge variant="outline">{f.category.replaceAll("_", " ")}</Badge>
                      {f.uncertain && (
                        <Badge variant="secondary" className="gap-1">
                          <HelpCircle className="h-3 w-3" />
                          Uncertain
                        </Badge>
                      )}
                    </div>
                    <p className="break-all font-mono text-xs text-muted-foreground">
                      {f.file_path}:{f.line_start}-{f.line_end}
                    </p>
                    <p className="text-sm text-foreground">{f.explanation}</p>
                    <p className="text-xs text-muted-foreground">
                      <span className="font-semibold text-foreground">Action:</span>{" "}
                      {f.recommended_action}
                    </p>
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          <div className="grid gap-4 md:grid-cols-2">
            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg">Recommended Actions</CardTitle>
              </CardHeader>
              <CardContent>
                {report.payload.recommended_actions.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No immediate follow-ups.</p>
                ) : (
                  <ul className="list-disc space-y-2 pl-5 text-sm">
                    {report.payload.recommended_actions.map((act, idx) => (
                      <li key={idx}>{act}</li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card className="border-border bg-card">
              <CardHeader>
                <CardTitle className="text-lg">Stakeholder Release Notes</CardTitle>
              </CardHeader>
              <CardContent className="text-sm leading-relaxed">
                {report.payload.stakeholder_release_notes}
              </CardContent>
            </Card>
          </div>
        </div>
      ) : (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-sm text-muted-foreground">
            Report status is currently <span className="font-semibold text-foreground">{report.status}</span>. Refresh shortly once the background worker completes.
          </CardContent>
        </Card>
      )}

      {/* Email Delivery Tracking */}
      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Email Delivery Status</CardTitle>
          <CardDescription>
            Independent per-recipient Resend delivery log.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {deliveries.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No email notifications queued for this report version.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Recipient</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Attempts</TableHead>
                    <TableHead>Diagnostic</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {deliveries.map((d) => (
                    <TableRow key={d.id}>
                      <TableCell className="break-all text-xs">
                        {d.recipientEmail}
                      </TableCell>
                      <TableCell>
                        <DeliveryStatusBadge status={d.status} />
                      </TableCell>
                      <TableCell>{d.attemptCount}</TableCell>
                      <TableCell className="font-mono text-xs text-muted-foreground">
                        {d.lastErrorCode ?? "—"}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
