"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { AnalysisStatusBadge, RiskBadge } from "@/components/status-badges";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

export interface ReportSummaryItem {
  reportId: string;
  repoId: string;
  repoFullName: string;
  prNumber: number;
  title: string;
  headSha: string;
  version: number;
  status: string;
  overallRisk: string | null;
  summary: string | null;
  createdAt: string;
}

export function ReportsClient({
  repos,
}: {
  repos: Array<{ id: string; fullName: string }>;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const [repoId, setRepoId] = useState(searchParams.get("repoId") ?? "all");
  const [risk, setRisk] = useState(searchParams.get("risk") ?? "all");
  const [status, setStatus] = useState(searchParams.get("status") ?? "all");
  const [q, setQ] = useState(searchParams.get("q") ?? "");
  const [reports, setReports] = useState<ReportSummaryItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const params = new URLSearchParams();
    if (repoId !== "all") params.set("repoId", repoId);
    if (risk !== "all") params.set("risk", risk);
    if (status !== "all") params.set("status", status);
    if (q.trim()) params.set("q", q.trim());

    const qs = params.toString();
    router.replace(qs ? `/reports?${qs}` : "/reports", { scroll: false });

    let cancelled = false;
    fetch(`/api/reports${qs ? `?${qs}` : ""}`)
      .then((res) => res.json())
      .then((json: { success: boolean; data?: { reports: ReportSummaryItem[]; nextCursor: string | null } }) => {
        if (cancelled) return;
        if (json.success && json.data) {
          setReports(json.data.reports);
          setNextCursor(json.data.nextCursor);
        }
        setLoading(false);
      })
      .catch(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [repoId, risk, status, q, router]);

  async function loadMore() {
    if (!nextCursor) return;
    const params = new URLSearchParams();
    if (repoId !== "all") params.set("repoId", repoId);
    if (risk !== "all") params.set("risk", risk);
    if (status !== "all") params.set("status", status);
    if (q.trim()) params.set("q", q.trim());
    params.set("cursor", nextCursor);

    const res = await fetch(`/api/reports?${params.toString()}`);
    const json = (await res.json()) as {
      success: boolean;
      data?: { reports: ReportSummaryItem[]; nextCursor: string | null };
    };
    if (json.success && json.data) {
      setReports((prev) => [...prev, ...json.data!.reports]);
      setNextCursor(json.data.nextCursor);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Reports</h1>
        <p className="text-sm text-muted-foreground">
          Search and filter post-merge risk analyses and stakeholder release briefs.
        </p>
      </div>

      {/* Stacked mobile filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
        <Input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search PR title or #..."
          className="min-h-11 sm:w-64"
          aria-label="Search reports"
        />

        <Select value={repoId} onValueChange={(v) => setRepoId(v ?? "all")}>
          <SelectTrigger className="min-h-11 w-full sm:w-52">
            <SelectValue placeholder="All repositories" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All repositories</SelectItem>
            {repos.map((r) => (
              <SelectItem key={r.id} value={r.id}>
                {r.fullName}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={risk} onValueChange={(v) => setRisk(v ?? "all")}>
          <SelectTrigger className="min-h-11 w-full sm:w-40">
            <SelectValue placeholder="All risk levels" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All risks</SelectItem>
            <SelectItem value="Low">Low</SelectItem>
            <SelectItem value="Medium">Medium</SelectItem>
            <SelectItem value="High">High</SelectItem>
            <SelectItem value="Critical">Critical</SelectItem>
          </SelectContent>
        </Select>

        <Select value={status} onValueChange={(v) => setStatus(v ?? "all")}>
          <SelectTrigger className="min-h-11 w-full sm:w-44">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All statuses</SelectItem>
            <SelectItem value="queued">Queued</SelectItem>
            <SelectItem value="analyzing">Analyzing</SelectItem>
            <SelectItem value="delayed">Delayed</SelectItem>
            <SelectItem value="completed">Completed</SelectItem>
            <SelectItem value="partial">Partial</SelectItem>
            <SelectItem value="failed">Failed</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-sm text-muted-foreground">
            Loading reports...
          </CardContent>
        </Card>
      ) : reports.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-center text-sm text-muted-foreground">
            No matching reports found.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {reports.map((r) => (
            <Link
              key={r.reportId}
              href={`/reports/${r.reportId}`}
              className="block rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted/40"
            >
              <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-start">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                    <span className="break-all font-mono">{r.repoFullName}</span>
                    <span>#{r.prNumber}</span>
                    <span className="break-all font-mono">{r.headSha.slice(0, 7)}</span>
                    <Badge variant="outline">v{r.version}</Badge>
                  </div>
                  <p className="font-semibold text-foreground">{r.title}</p>
                  {r.summary && (
                    <p className="line-clamp-2 text-sm text-muted-foreground">
                      {r.summary}
                    </p>
                  )}
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <AnalysisStatusBadge status={r.status} />
                  <RiskBadge risk={r.overallRisk} />
                </div>
              </div>
            </Link>
          ))}

          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" onClick={loadMore} className="min-h-11">
                Load More Reports
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
