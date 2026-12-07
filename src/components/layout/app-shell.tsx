"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CheckCircle2,
  LogOut,
  PlusCircle,
  RefreshCw,
  ShieldCheck,
} from "lucide-react";
import { signOut } from "@/lib/auth/client";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { MobileNavSheet, NAV_ITEMS } from "./mobile-nav-sheet";

export interface AppShellConnectionState {
  connectedInstallationsCount: number;
  eligibleReposCount: number;
  watchedReposCount: number;
}

interface AppShellProps {
  user: {
    name: string;
    email: string;
  };
  connectionState?: AppShellConnectionState;
  children: React.ReactNode;
}

export function AppShell({ user, connectionState, children }: AppShellProps) {
  const pathname = usePathname();
  const router = useRouter();
  const installationsCount = connectionState?.connectedInstallationsCount ?? 0;
  const isConnected = installationsCount > 0;

  async function handleSignOut() {
    await signOut();
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground md:flex-row">
      {/* Desktop Sidebar */}
      <aside className="hidden w-64 shrink-0 flex-col border-r border-border bg-card md:flex">
        <div className="flex items-center gap-2 px-5 py-5">
          <ShieldCheck className="h-6 w-6 text-primary" />
          <span className="text-lg font-semibold tracking-tight">MergeSentinel</span>
        </div>
        <Separator />
        <nav className="flex flex-1 flex-col gap-1 p-3" aria-label="Primary Navigation">
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active =
              item.href === "/"
                ? pathname === "/"
                : pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-muted-foreground hover:bg-muted hover:text-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
        </nav>
        <div className="space-y-2 border-t border-border p-3">
          {isConnected ? (
            <div className="space-y-2 rounded-lg border border-border bg-background p-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs font-medium text-foreground">
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
                  GitHub Connected
                </span>
                <Badge variant="outline" className="text-[10px]">
                  {installationsCount} inst
                </Badge>
              </div>
              <Link
                href="/setup/github"
                className={cn(
                  buttonVariants({ variant: "outline", size: "sm" }),
                  "min-h-11 w-full justify-start text-xs",
                )}
              >
                <RefreshCw className="mr-2 h-3.5 w-3.5" />
                Manage / Sync App
              </Link>
            </div>
          ) : (
            <Link
              href="/setup/github"
              className={cn(
                buttonVariants({ variant: "default" }),
                "min-h-11 w-full justify-start",
              )}
            >
              <PlusCircle className="mr-2 h-4 w-4" />
              Connect GitHub App
            </Link>
          )}
          <div className="px-2 py-1">
            <p className="truncate text-xs font-medium text-foreground">{user.name}</p>
            <p className="truncate text-xs text-muted-foreground">{user.email}</p>
          </div>
          <Button
            variant="ghost"
            onClick={handleSignOut}
            className="min-h-11 w-full justify-start text-muted-foreground hover:text-foreground"
          >
            <LogOut className="mr-2 h-4 w-4" />
            Sign out
          </Button>
        </div>
      </aside>

      {/* Mobile Topbar + Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-card px-4 py-3 md:hidden">
          <div className="flex items-center gap-3">
            <MobileNavSheet
              userName={user.name}
              connectedInstallationsCount={installationsCount}
            />
            <Link href="/" className="flex items-center gap-2 font-semibold">
              <ShieldCheck className="h-5 w-5 text-primary" />
              <span>MergeSentinel</span>
            </Link>
          </div>
          <Link
            href="/setup/github"
            className={cn(
              buttonVariants({ variant: isConnected ? "outline" : "default", size: "sm" }),
              "min-h-11",
            )}
          >
            {isConnected ? "Manage App" : "Connect App"}
          </Link>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
