"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  ExternalLink,
  Eye,
  EyeOff,
  LogOut,
  Monitor,
  Moon,
  RefreshCw,
  ShieldAlert,
  Sun,
  Trash2,
} from "lucide-react";
import { signIn, signOut } from "@/lib/auth/client";
import { useTheme, type ThemeMode } from "@/components/theme-provider";
import { Alert, AlertDescription } from "@/components/ui/alert";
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
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

interface SettingsClientProps {
  user: {
    id: string;
    name: string;
    email: string;
  };
  installations: Array<{
    id: string;
    githubInstallationId: number;
    accountLogin: string;
    accountType: string;
    isActive: boolean;
  }>;
}

function maskEmail(email: string): string {
  const atIdx = email.indexOf("@");
  if (atIdx <= 0) {
    return "•".repeat(Math.max(email.length, 6));
  }
  const local = email.slice(0, atIdx);
  const domain = email.slice(atIdx);
  const visibleCount = local.length <= 2 ? 1 : 2;
  const maskedCount = Math.max(local.length - visibleCount, 4);
  return `${local.slice(0, visibleCount)}${"•".repeat(maskedCount)}${domain}`;
}

export function SettingsClient({ user, installations }: SettingsClientProps) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [name, setName] = useState(user.name);
  const [showEmail, setShowEmail] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmation, setConfirmation] = useState("");
  const [deleting, setDeleting] = useState(false);
  const [banner, setBanner] = useState<{ type: "ok" | "err"; text: string } | null>(null);
  const appSlug = process.env.NEXT_PUBLIC_GITHUB_APP_SLUG;

  async function saveProfile(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setBanner(null);
    try {
      const res = await fetch("/api/account", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const json = (await res.json()) as {
        success: boolean;
        message?: string;
        error?: { message: string };
      };
      if (!res.ok || !json.success) {
        setBanner({ type: "err", text: json.error?.message ?? "Failed to update profile." });
      } else {
        setBanner({ type: "ok", text: json.message ?? "Profile updated." });
        router.refresh();
      }
    } catch {
      setBanner({ type: "err", text: "Network error updating profile." });
    } finally {
      setSaving(false);
    }
  }

  async function handleReauth() {
    await signIn.social({
      provider: "github",
      callbackURL: "/settings",
    });
  }

  async function handleSignOut() {
    await signOut();
    router.push("/sign-in");
    router.refresh();
  }

  async function handleDeleteAccount() {
    setDeleting(true);
    setBanner(null);
    try {
      const res = await fetch("/api/account", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirmation }),
      });
      const json = (await res.json()) as {
        success: boolean;
        error?: { message: string };
      };
      if (!res.ok || !json.success) {
        setBanner({
          type: "err",
          text: json.error?.message ?? "Account deletion failed.",
        });
        setDeleting(false);
        return;
      }
      router.push("/sign-in");
      router.refresh();
    } catch {
      setBanner({ type: "err", text: "Network error deleting account." });
      setDeleting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Account Settings</h1>
        <p className="text-sm text-muted-foreground">
          Manage your profile, GitHub App installations, and account lifecycle.
        </p>
      </div>

      {banner && (
        <Alert variant={banner.type === "err" ? "destructive" : "default"}>
          <AlertDescription>{banner.text}</AlertDescription>
        </Alert>
      )}

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Profile</CardTitle>
          <CardDescription>
            Notification recipients use your registered account email.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={saveProfile} className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="acct-email">Email</Label>
              <div className="relative">
                <Input
                  id="acct-email"
                  value={showEmail ? user.email : maskEmail(user.email)}
                  disabled
                  className="min-h-11 pr-11"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setShowEmail((prev) => !prev)}
                  aria-label={showEmail ? "Mask email address" : "Show email address"}
                  aria-pressed={showEmail}
                  title={showEmail ? "Mask email address" : "Show email address"}
                  className="absolute top-1/2 right-1.5 h-8 w-8 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  {showEmail ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </Button>
              </div>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="acct-name">Display Name</Label>
              <Input
                id="acct-name"
                value={name}
                onChange={(e) => setName(e.target.value)}
                className="min-h-11"
              />
            </div>
            <Button
              type="submit"
              disabled={saving}
              className="min-h-11 w-full sm:w-auto"
            >
              {saving ? "Saving..." : "Save Profile"}
            </Button>
          </form>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle className="text-lg">GitHub App Installations</CardTitle>
            <CardDescription>
              Installations verified via your GitHub OAuth account.
            </CardDescription>
          </div>
          <div className="flex w-full flex-col gap-2 sm:w-auto sm:flex-row">
            <Link
              href="/setup/github"
              className={cn(
                buttonVariants({ variant: "outline", size: "sm" }),
                "min-h-11 w-full sm:w-auto",
              )}
            >
              <RefreshCw className="mr-2 h-4 w-4" />
              Sync Installations
            </Link>
            {appSlug && (
              <a
                href={`https://github.com/apps/${appSlug}/installations/new`}
                target="_blank"
                rel="noreferrer"
                className={cn(
                  buttonVariants({
                    variant: installations.length > 0 ? "outline" : "default",
                    size: "sm",
                  }),
                  "min-h-11 w-full sm:w-auto",
                )}
              >
                {installations.length > 0 ? "Add / Configure on GitHub" : "Install on GitHub"}
                <ExternalLink className="ml-2 h-4 w-4" />
              </a>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {installations.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No GitHub App installations linked yet.
            </p>
          ) : (
            <div className="space-y-3">
              {installations.map((inst) => (
                <div
                  key={inst.id}
                  className="flex flex-col justify-between gap-2 rounded-lg border border-border bg-background p-4 sm:flex-row sm:items-center"
                >
                  <div>
                    <p className="font-medium text-foreground">{inst.accountLogin}</p>
                    <p className="font-mono text-xs text-muted-foreground">
                      ID: {inst.githubInstallationId} · {inst.accountType}
                    </p>
                  </div>
                  <Badge variant={inst.isActive ? "outline" : "destructive"}>
                    {inst.isActive ? "Active" : "Inactive / Suspended"}
                  </Badge>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Preferences</CardTitle>
          <CardDescription>
            Choose your appearance theme.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2">
          <Label>Appearance Theme</Label>
          <div className="grid grid-cols-3 gap-2 sm:max-w-sm">
            {(
              [
                { id: "light", label: "Light", icon: Sun },
                { id: "dark", label: "Dark", icon: Moon },
                { id: "system", label: "System", icon: Monitor },
              ] as Array<{ id: ThemeMode; label: string; icon: typeof Sun }>
            ).map((opt) => {
              const Icon = opt.icon;
              const active = theme === opt.id;
              return (
                <Button
                  key={opt.id}
                  type="button"
                  variant={active ? "default" : "outline"}
                  onClick={() => setTheme(opt.id)}
                  className="min-h-11 gap-2"
                >
                  <Icon className="h-4 w-4" />
                  <span>{opt.label}</span>
                </Button>
              );
            })}
          </div>
        </CardContent>
      </Card>

      <Card className="border-border bg-card">
        <CardHeader>
          <CardTitle className="text-lg">Session</CardTitle>
          <CardDescription>
            End your active MergeSentinel session on this device.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            variant="outline"
            onClick={handleSignOut}
            className="min-h-11 w-full gap-2 sm:w-auto"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </Button>
        </CardContent>
      </Card>

      <Card className="border-destructive/40 bg-card">
        <CardHeader>
          <div className="flex items-center gap-2 text-destructive">
            <ShieldAlert className="h-5 w-5" />
            <CardTitle className="text-lg">Danger Zone</CardTitle>
          </div>
          <CardDescription>
            Deleting your account permanently removes your profile, subscriptions, recipient links, and unshared reports while preserving shared reports for other subscribers. Requires fresh authentication within 15 minutes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3 sm:flex-row">
          <Button
            variant="outline"
            onClick={handleReauth}
            className="min-h-11 w-full sm:w-auto"
          >
            Re-authenticate with GitHub
          </Button>

          <Dialog>
            <DialogTrigger
              render={
                <Button
                  variant="destructive"
                  className="min-h-11 w-full sm:w-auto"
                />
              }
            >
              <Trash2 className="mr-2 h-4 w-4" />
              Delete Account
            </DialogTrigger>
            <DialogContent className="border-border bg-card text-foreground">
              <DialogHeader>
                <DialogTitle>Confirm Permanent Account Deletion</DialogTitle>
                <DialogDescription>
                  Type <span className="font-mono font-semibold text-foreground">DELETE MY ACCOUNT</span> below to confirm.
                </DialogDescription>
              </DialogHeader>
              <Input
                value={confirmation}
                onChange={(e) => setConfirmation(e.target.value)}
                placeholder="DELETE MY ACCOUNT"
                className="min-h-11"
              />
              <DialogFooter>
                <Button
                  variant="destructive"
                  disabled={deleting || confirmation !== "DELETE MY ACCOUNT"}
                  onClick={handleDeleteAccount}
                  className="min-h-11 w-full sm:w-auto"
                >
                  {deleting ? "Deleting..." : "Permanently Delete"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </CardContent>
      </Card>
    </div>
  );
}
