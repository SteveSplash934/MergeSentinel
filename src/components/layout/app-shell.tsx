"use client";

import { useCallback, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CheckCircle2,
  LogOut,
  PanelLeftClose,
  PanelLeftOpen,
  PlusCircle,
  RefreshCw,
} from "lucide-react";
import { signOut } from "@/lib/auth/client";
import { BrandLogo } from "@/components/brand-logo";
import { ThemeToggle } from "@/components/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";
import { MobileNavSheet, NAV_ITEMS } from "./mobile-nav-sheet";

const SIDEBAR_KEY = "mergesentinel:sidebar-collapsed";
const SIDEBAR_EVENT = "mergesentinel-sidebar-change";

function readCollapsed(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(SIDEBAR_KEY) === "true";
}

function subscribeCollapsed(callback: () => void): () => void {
  const onStorage = (e: StorageEvent) => {
    if (e.key === SIDEBAR_KEY) callback();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(SIDEBAR_EVENT, callback);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(SIDEBAR_EVENT, callback);
  };
}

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
  const collapsed = useSyncExternalStore(
    subscribeCollapsed,
    readCollapsed,
    () => false,
  );

  const toggleCollapsed = useCallback(() => {
    window.localStorage.setItem(SIDEBAR_KEY, String(!collapsed));
    window.dispatchEvent(new Event(SIDEBAR_EVENT));
  }, [collapsed]);

  const installationsCount = connectionState?.connectedInstallationsCount ?? 0;
  const isConnected = installationsCount > 0;

  async function handleSignOut() {
    await signOut();
    router.push("/sign-in");
    router.refresh();
  }

  return (
    <div className="flex min-h-screen w-full flex-col bg-background text-foreground md:flex-row">
      {/* Desktop Sticky Collapsible Sidebar */}
      <aside
        className={cn(
          "hidden shrink-0 flex-col border-r border-sidebar-border bg-sidebar text-sidebar-foreground transition-[width] duration-200 md:sticky md:top-0 md:flex md:h-screen md:overflow-y-auto",
          collapsed ? "w-16" : "w-64",
        )}
      >
        <div
          className={cn(
            "flex items-center px-3 py-4",
            collapsed ? "justify-center" : "justify-between px-4",
          )}
        >
          {!collapsed && (
            <Link href="/" className="min-w-0">
              <BrandLogo />
            </Link>
          )}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            onClick={toggleCollapsed}
            aria-label={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            title={collapsed ? "Expand sidebar" : "Collapse sidebar"}
            className="min-h-11 min-w-11 shrink-0"
          >
            {collapsed ? (
              <PanelLeftOpen className="h-4 w-4" />
            ) : (
              <PanelLeftClose className="h-4 w-4" />
            )}
          </Button>
        </div>

        <Separator className="bg-sidebar-border" />

        <nav className="flex flex-1 flex-col gap-1 p-2" aria-label="Primary Navigation">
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
                title={collapsed ? item.label : undefined}
                aria-label={item.label}
                className={cn(
                  "flex min-h-11 items-center rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  collapsed ? "justify-center px-0" : "gap-3",
                  active
                    ? "bg-sidebar-primary text-sidebar-primary-foreground"
                    : "text-sidebar-foreground/80 hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                {!collapsed && <span className="truncate">{item.label}</span>}
              </Link>
            );
          })}
        </nav>

        <div className="space-y-2 border-t border-sidebar-border p-2">
          {collapsed ? (
            <div className="flex flex-col items-center gap-2">
              <Link
                href="/setup/github"
                title={
                  isConnected
                    ? `GitHub Connected (${installationsCount}) — Manage / Sync App`
                    : "Connect GitHub App"
                }
                aria-label="GitHub App Connection"
                className={cn(
                  buttonVariants({ variant: "outline", size: "icon" }),
                  "min-h-11 min-w-11",
                )}
              >
                {isConnected ? (
                  <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" />
                ) : (
                  <PlusCircle className="h-4 w-4 text-primary" />
                )}
              </Link>
              <ThemeToggle compact />
              <Button
                variant="ghost"
                size="icon"
                onClick={handleSignOut}
                title="Sign out"
                aria-label="Sign out"
                className="min-h-11 min-w-11 text-muted-foreground hover:text-foreground"
              >
                <LogOut className="h-4 w-4" />
              </Button>
            </div>
          ) : (
            <>
              {isConnected ? (
                <div className="space-y-2 rounded-lg border border-sidebar-border bg-background/60 p-2.5">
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

              <ThemeToggle className="w-full" />

              <div className="px-2 py-1">
                <p className="truncate text-xs font-medium text-foreground">
                  {user.name}
                </p>
                <p className="truncate text-xs text-muted-foreground">
                  {user.email}
                </p>
              </div>
              <Button
                variant="ghost"
                onClick={handleSignOut}
                className="min-h-11 w-full justify-start text-muted-foreground hover:text-foreground"
              >
                <LogOut className="mr-2 h-4 w-4" />
                Sign out
              </Button>
            </>
          )}
        </div>
      </aside>

      {/* Mobile Topbar + Main Content */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex items-center justify-between border-b border-border bg-card px-4 py-3 md:hidden">
          <div className="flex items-center gap-2">
            <MobileNavSheet
              userName={user.name}
              connectedInstallationsCount={installationsCount}
            />
            <Link href="/">
              <BrandLogo />
            </Link>
          </div>
          <div className="flex items-center gap-2">
            <ThemeToggle compact />
            <Link
              href="/setup/github"
              className={cn(
                buttonVariants({
                  variant: isConnected ? "outline" : "default",
                  size: "sm",
                }),
                "min-h-11",
              )}
            >
              {isConnected ? "Manage App" : "Connect App"}
            </Link>
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6">
          {children}
        </main>
      </div>
    </div>
  );
}
