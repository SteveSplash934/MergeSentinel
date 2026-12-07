"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronRight,
  LayoutList,
  RefreshCw,
  Rows3,
  Save,
  Search,
  ShieldAlert,
} from "lucide-react";
import {
  useMobileHeaderActions,
  useScrolledPast,
} from "@/components/layout/mobile-header-actions";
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
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";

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
  const [mobileStyle, setMobileStyle] = useState<"compact" | "cards">("compact");
  const [activeRepoId, setActiveRepoId] = useState<string | null>(null);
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

  const controlsRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const scrolledPast = useScrolledPast(controlsRef);
  const { setActions } = useMobileHeaderActions();

  const refreshRepos = useCallback(
    async (q?: string) => {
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
    },
    [defaultEmail],
  );

  useEffect(() => {
    const timer = setTimeout(() => {
      void refreshRepos(search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [search, refreshRepos]);

  const handleSync = useCallback(async () => {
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
  }, [refreshRepos, search]);

  useEffect(() => {
    if (scrolledPast) {
      setActions(
        <>
          <Button
            type="button"
            variant="outline"
            size="icon"
            disabled={syncing}
            onClick={() => void handleSync()}
            aria-label="Sync Installations"
            title="Sync Installations"
            className="min-h-11 min-w-11 rounded-full"
          >
            <RefreshCw className={`h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
          </Button>
          <Button
            type="button"
            variant="default"
            size="icon"
            onClick={() => {
              window.scrollTo({ top: 0, behavior: "smooth" });
              setTimeout(() => searchInputRef.current?.focus(), 300);
            }}
            aria-label="Search Repositories"
            title="Search Repositories"
            className="min-h-11 min-w-11 rounded-full"
          >
            <Search className="h-4 w-4" />
          </Button>
        </>,
      );
    } else {
      setActions(null);
    }
    return () => setActions(null);
  }, [scrolledPast, syncing, handleSync, setActions]);

  async function patchRepo(repoId: string, payload: Record<string, unknown>) {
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

  function renderRepoControls(repo: RepoItem, idPrefix: string) {
    return (
      <div className="space-y-4">
        {repo.subscription.status !== "active" &&
          repo.subscription.status !== "inactive" && (
            <Alert variant="destructive">
              <ShieldAlert className="h-4 w-4" />
              <AlertDescription>
                Subscription status: {repo.subscription.status}. Re-verify GitHub permissions and re-enable monitoring.
              </AlertDescription>
            </Alert>
          )}

        <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-background/60 p-3">
          <div>
            <Label htmlFor={`${idPrefix}-toggle-${repo.id}`} className="text-sm font-medium">
              Monitor PRs
            </Label>
            <p className="text-xs text-muted-foreground">
              Analyze merged pull requests automatically
            </p>
          </div>
          <Switch
            id={`${idPrefix}-toggle-${repo.id}`}
            checked={repo.subscription.enabled}
            disabled={savingId === repo.id}
            onCheckedChange={(checked) =>
              void patchRepo(repo.id, { enabled: checked })
            }
          />
        </div>

        <div className="flex flex-col gap-4 lg:flex-row lg:items-end">
          <div className="flex min-h-11 items-center justify-between gap-3 rounded-lg border border-border bg-background/60 px-3 py-2 lg:justify-start lg:border-0 lg:bg-transparent lg:p-0">
            <Label htmlFor={`${idPrefix}-email-${repo.id}`} className="text-sm">
              Email Release Briefs
            </Label>
            <Switch
              id={`${idPrefix}-email-${repo.id}`}
              checked={repo.subscription.emailEnabled}
              disabled={savingId === repo.id}
              onCheckedChange={(checked) =>
                void patchRepo(repo.id, { emailEnabled: checked })
              }
            />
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
            <Label
              htmlFor={`${idPrefix}-rec-${repo.id}`}
              className="text-xs text-muted-foreground"
            >
              Registered User Recipients (comma-separated account emails)
            </Label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <Input
                id={`${idPrefix}-rec-${repo.id}`}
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
                className="min-h-11 w-full sm:w-auto"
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
      </div>
    );
  }

  const activeRepo = repos.find((r) => r.id === activeRepoId) ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Repositories</h1>
          <p className="text-sm text-muted-foreground">
            Repositories where you hold GitHub admin or maintainer access.
          </p>
        </div>
        <div ref={controlsRef} className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <Button
            onClick={() => void handleSync()}
            disabled={syncing}
            className="min-h-11 w-full sm:w-auto"
          >
            <RefreshCw className={`mr-2 h-4 w-4 ${syncing ? "animate-spin" : ""}`} />
            {syncing ? "Syncing GitHub..." : "Sync Installations"}
          </Button>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <Input
          ref={searchInputRef}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Search owner/repo..."
          className="min-h-11 sm:max-w-sm"
          aria-label="Search repositories"
        />

        {/* Mobile-only 2-style listing switcher */}
        <div className="grid grid-cols-2 gap-2 md:hidden" role="group" aria-label="Repository View Style">
          <Button
            type="button"
            variant={mobileStyle === "compact" ? "default" : "outline"}
            size="sm"
            onClick={() => setMobileStyle("compact")}
            className="min-h-11 gap-2"
          >
            <LayoutList className="h-4 w-4" />
            Compact
          </Button>
          <Button
            type="button"
            variant={mobileStyle === "cards" ? "default" : "outline"}
            size="sm"
            onClick={() => setMobileStyle("cards")}
            className="min-h-11 gap-2"
          >
            <Rows3 className="h-4 w-4" />
            Cards
          </Button>
        </div>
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
        <>
          {/* Mobile Style 2: Compact List + Configuration Drawer */}
          {mobileStyle === "compact" && (
            <div className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card md:hidden">
              {repos.map((repo) => (
                <button
                  key={repo.id}
                  type="button"
                  onClick={() => setActiveRepoId(repo.id)}
                  className="flex min-h-14 w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/40"
                >
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="truncate text-sm font-semibold text-foreground">
                      {repo.fullName}
                    </p>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <span
                        className={cn(
                          "inline-block h-2 w-2 rounded-full",
                          repo.subscription.enabled
                            ? "bg-emerald-500"
                            : "bg-muted-foreground/40",
                        )}
                      />
                      <span>
                        {repo.subscription.enabled ? "Monitoring" : "Not monitoring"}
                      </span>
                      <span>·</span>
                      <span>{repo.visibility}</span>
                    </div>
                  </div>
                  <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
                </button>
              ))}
            </div>
          )}

          {/* Full Cards (Always shown on md+; shown on mobile when mobileStyle === "cards") */}
          <div
            className={cn(
              "space-y-4",
              mobileStyle === "compact" ? "hidden md:block" : "block",
            )}
          >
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
                    <Badge
                      variant={repo.subscription.enabled ? "default" : "outline"}
                      className="w-fit"
                    >
                      {repo.subscription.enabled ? "Monitoring Active" : "Paused"}
                    </Badge>
                  </div>
                </CardHeader>

                <CardContent className="border-t border-border pt-4">
                  {renderRepoControls(repo, "card")}
                </CardContent>
              </Card>
            ))}
          </div>
        </>
      )}

      {/* Mobile Configuration Drawer for Compact List */}
      <Sheet
        open={activeRepo !== null}
        onOpenChange={(open) => {
          if (!open) setActiveRepoId(null);
        }}
      >
        <SheetContent
          side="bottom"
          className="max-h-[85vh] overflow-y-auto rounded-t-2xl border-border bg-card pb-8 text-foreground"
        >
          {activeRepo && (
            <>
              <SheetHeader className="border-b border-border pb-3 text-left">
                <SheetTitle className="break-all pr-8 text-base">
                  {activeRepo.fullName}
                </SheetTitle>
                <SheetDescription className="flex flex-wrap items-center gap-2 text-xs">
                  <Badge variant="outline">{activeRepo.visibility}</Badge>
                  <Badge variant="outline">{activeRepo.role}</Badge>
                  <span>branch: {activeRepo.defaultBranch}</span>
                  <span>subscribers: {activeRepo.activeSubscriberCount}</span>
                </SheetDescription>
              </SheetHeader>
              <div className="p-4">
                {renderRepoControls(activeRepo, "drawer")}
              </div>
            </>
          )}
        </SheetContent>
      </Sheet>
    </div>
  );
}
