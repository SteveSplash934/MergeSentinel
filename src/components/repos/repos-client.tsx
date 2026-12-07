"use client";

import { useCallback, useEffect, useState } from "react";
import { RefreshCw, Save, ShieldAlert } from "lucide-react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";

interface RepoItem {
  id: string;
  githubRepoId: number;
  fullName: string;
  visibility: string;
  defaultBranch: string;
  webhookRegistered: boolean;
  activeSubscriberCount: number;
  role: string;
  subscription: {
    enabled: boolean;
    status: string;
    emailEnabled: boolean;
    minRiskLevel: "Low" | "Medium" | "High" | "Critical";
    recipients: Array<{ userId: string; email: string; name: string }>;
  };
}

export function ReposClient({
  initialRepos,
  defaultEmail,
}: {
  initialRepos: RepoItem[];
  defaultEmail: string;
}) {
  const [repos, setRepos] = useState<RepoItem[]>(initialRepos);
  const [search, setSearch] = useState("");
  const [syncing, setSyncing] = useState(false);
  const [savingId, setSavingId] = useState<string | null>(null);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const [recipientDrafts, setRecipientDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const r of initialRepos) {
      init[r.id] =
        r.subscription.recipients.length > 0
          ? r.subscription.recipients.map((rec) => rec.email).join(", ")
          : defaultEmail;
    }
    return init;
  });

  const refreshRepos = useCallback(async (q?: string) => {
    const params = q ? `?q=${encodeURIComponent(q)}` : "";
    const res = await fetch(`/api/repos${params}`);
    const json = (await res.json()) as {
      success: boolean;
      data?: { repositories: RepoItem[] };
      error?: { message: string };
    };
    if (json.success && json.data) {
      setRepos(json.data.repositories);
      setRecipientDrafts((prev) => {
        const next = { ...prev };
        for (const r of json.data!.repositories) {
          if (next[r.id] === undefined) {
            next[r.id] =
              r.subscription.recipients.length > 0
                ? r.subscription.recipients.map((rec) => rec.email).join(", ")
                : defaultEmail;
          }
        }
        return next;
      });
    }
  }, [defaultEmail]);

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshRepos(search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [search, refreshRepos]);

  async function handleSync() {
    setSyncing(true);
    setBanner(null);
    try {
      const res = await fetch("/api/installations/sync", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        error?: { message: string };
      };
      if (!res.ok || !json.success) {
        setBanner({ type: "err", text: json.error?.message ?? "Sync failed." });
      } else {
        setBanner({ type: "ok", text: json.message ?? "Repositories synced." });
        await refreshRepos(search.trim());
      }
    } catch {
      setBanner({ type: "err", text: "Network error during sync." });
    } finally {
      setSyncing(false);
    }
  }

  async function patchRepo(
    repoId: string,
    payload: Record<string, unknown>,
  ) {
    setSavingId(repoId);
    setBanner(null);
    try {
      const res = await fetch(`/api/repos/${repoId}/subscription`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        error?: { message: string; details?: Array<{ message: string }> };
      };
      if (!res.ok || !json.success) {
        const detail = json.error?.details?.[0]?.message;
        setBanner({
          type: "err",
          text: detail ?? json.error?.message ?? "Failed to update settings.",
        });
      } else {
        setBanner({ type: "ok", text: json.message ?? "Updated." });
        await refreshRepos(search.trim());
      }
    } catch {
      setBanner({ type: "err", text: "Network error saving settings." });
    } finally {
      setSavingId(null);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Repositories</h1>
          <p className="text-sm text-muted-foreground">
            Repositories where you hold GitHub admin or maintainer access.
          </p>
        </div>
        <Button
          onClick={handleSync}
          disabled={syncing}
          className="min-h-11"
        >
          <RefreshCw className={`mr-2 h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          {syncing ? "Syncing GitHub..." : "Sync Installations"}
        </Button>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row">
        <Input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search owner/repo..."
          className="min-h-11 sm:max-w-sm"
          aria-label="Search repositories"
        />
      </div>

      {banner && (
        <Alert variant={banner.type === "err" ? "destructive" : "default"}>
          <AlertDescription>{banner.text}</AlertDescription>
        </Alert>
      )}

      {repos.length === 0 ? (
        <Card className="border-border bg-card">
          <CardContent className="p-6 text-center text-sm text-muted-foreground">
            No eligible repositories found. Install or connect the GitHub App and click Sync Installations.
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-4">
          {repos.map((repo) => (
            <Card key={repo.id} className="border-border bg-card">
              <CardHeader className="pb-3">
                <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                  <div className="min-w-0 space-y-1">
                    <CardTitle className="break-all text-base font-semibold">
                      {repo.fullName}
                    </CardTitle>
                    <CardDescription className="flex flex-wrap items-center gap-2 text-xs">
                      <Badge variant="outline">{repo.visibility}</Badge>
                      <Badge variant="outline">{repo.role}</Badge>
                      <span>branch: {repo.defaultBranch}</span>
                      <span>subscribers: {repo.activeSubscriberCount}</span>
                    </CardDescription>
                  </div>
                  <div className="flex items-center gap-3">
                    <Label htmlFor={`toggle-${repo.id}`} className="text-sm font-medium">
                      Monitor PRs
                    </Label>
                    <Switch
                      id={`toggle-${repo.id}`}
                      checked={repo.subscription.enabled}
                      disabled={savingId === repo.id}
                      onCheckedChange={(checked) =>
                        void patchRepo(repo.id, { enabled: checked })
                      }
                    />
                  </div>
                </div>
              </CardHeader>

              <CardContent className="space-y-4 border-t border-border pt-4">
                {repo.subscription.status !== "active" &&
                  repo.subscription.status !== "inactive" && (
                    <Alert variant="destructive">
                      <ShieldAlert className="h-4 w-4" />
                      <AlertDescription>
                        Subscription status: {repo.subscription.status}. Re-verify GitHub permissions and re-enable monitoring.
                      </AlertDescription>
                    </Alert>
                  )}

                <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
                  <div className="flex min-h-11 items-center gap-3">
                    <Switch
                      id={`email-${repo.id}`}
                      checked={repo.subscription.emailEnabled}
                      disabled={savingId === repo.id}
                      onCheckedChange={(checked) =>
                        void patchRepo(repo.id, { emailEnabled: checked })
                      }
                    />
                    <Label htmlFor={`email-${repo.id}`} className="text-sm">
                      Email Release Briefs
                    </Label>
                  </div>

                  <div className="space-y-1.5 lg:w-48">
                    <Label className="text-xs text-muted-foreground">
                      Min Email Risk Level
                    </Label>
                    <Select
                      value={repo.subscription.minRiskLevel}
                      onValueChange={(val) => {
                        if (val) {
                          void patchRepo(repo.id, { minRiskLevel: val });
                        }
                      }}
                    >
                      <SelectTrigger className="min-h-11 w-full">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Low">Low</SelectItem>
                        <SelectItem value="Medium">Medium</SelectItem>
                        <SelectItem value="High">High</SelectItem>
                        <SelectItem value="Critical">Critical</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>

                  <div className="flex-1 space-y-1.5">
                    <Label htmlFor={`rec-${repo.id}`} className="text-xs text-muted-foreground">
                      Registered User Recipients (comma-separated account emails)
                    </Label>
                    <div className="flex flex-col gap-2 sm:flex-row">
                      <Input
                        id={`rec-${repo.id}`}
                        value={recipientDrafts[repo.id] ?? ""}
                        onChange={(e) =>
                          setRecipientDrafts((prev) => ({
                            ...prev,
                            [repo.id]: e.target.value,
                          }))
                        }
                        className="min-h-11 flex-1"
                        placeholder={defaultEmail}
                      />
                      <Button
                        variant="outline"
                        disabled={savingId === repo.id}
                        className="min-h-11"
                        onClick={() => {
                          const emails = (recipientDrafts[repo.id] ?? "")
                            .split(",")
                            .map((s) => s.trim())
                            .filter(Boolean);
                          void patchRepo(repo.id, { recipientEmails: emails });
                        }}
                      >
                        <Save className="mr-2 h-4 w-4" />
                        Save Recipients
                      </Button>
                    </div>
                  </div>
                </div>
              </CardContent>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}
