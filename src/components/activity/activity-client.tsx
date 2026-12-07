"use client";

import { useEffect, useState } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

interface AuditLogItem {
  id: string;
  repoFullName: string | null;
  action: string;
  resourceType: string;
  resourceId: string;
  metadata: Record<string, unknown>;
  createdAt: string;
}

export function ActivityClient() {
  const [resourceType, setResourceType] = useState("all");
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const params = new URLSearchParams();
    if (resourceType !== "all") params.set("resourceType", resourceType);

    fetch(`/api/audit-logs${params.toString() ? `?${params.toString()}` : ""}`)
      .then((r) => r.json())
      .then((json: { success: boolean; data?: { logs: AuditLogItem[]; nextCursor: string | null } }) => {
        if (cancelled) return;
        if (json.success && json.data) {
          setLogs(json.data.logs);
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
  }, [resourceType]);

  async function loadMore() {
    if (!nextCursor) return;
    const params = new URLSearchParams({ cursor: nextCursor });
    if (resourceType !== "all") params.set("resourceType", resourceType);
    const res = await fetch(`/api/audit-logs?${params.toString()}`);
    const json = (await res.json()) as {
      success: boolean;
      data?: { logs: AuditLogItem[]; nextCursor: string | null };
    };
    if (json.success && json.data) {
      setLogs((prev) => [...prev, ...json.data!.logs]);
      setNextCursor(json.data.nextCursor);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Activity Log</h1>
          <p className="text-sm text-muted-foreground">
            Scoped append-only audit trail of your actions and repository transitions.
          </p>
        </div>

        <Select value={resourceType} onValueChange={(v) => setResourceType(v ?? "all")}>
          <SelectTrigger className="min-h-11 w-full sm:w-52">
            <SelectValue placeholder="All resource types" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All resources</SelectItem>
            <SelectItem value="repository">Repository</SelectItem>
            <SelectItem value="report">Report</SelectItem>
            <SelectItem value="user">User / Installation</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {loading ? (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-sm text-muted-foreground">
            Loading audit logs...
          </CardContent>
        </Card>
      ) : logs.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-center text-sm text-muted-foreground">
            No audit events recorded yet.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-3">
          {logs.map((log) => (
            <Card key={log.id} className="border-border bg-card">
              <CardContent className="flex flex-col justify-between gap-2 p-4 sm:flex-row sm:items-center">
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className="font-mono text-xs">
                      {log.action}
                    </Badge>
                    <Badge variant="secondary" className="text-xs">
                      {log.resourceType}
                    </Badge>
                    {log.repoFullName && (
                      <span className="break-all font-mono text-xs text-muted-foreground">
                        {log.repoFullName}
                      </span>
                    )}
                  </div>
                  <p className="break-all font-mono text-xs text-muted-foreground">
                    resource_id: {log.resourceId}
                  </p>
                </div>
                <span className="shrink-0 text-xs text-muted-foreground">
                  {new Date(log.createdAt).toLocaleString()}
                </span>
              </CardContent>
            </Card>
          ))}

          {nextCursor && (
            <div className="flex justify-center pt-2">
              <Button variant="outline" onClick={loadMore} className="min-h-11">
                Load More Events
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
