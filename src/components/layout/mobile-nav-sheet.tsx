"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  CheckCircle2,
  FileWarning,
  FolderGit2,
  LayoutDashboard,
  Menu,
  PlusCircle,
  Settings,
  ShieldCheck,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

export const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: LayoutDashboard },
  { href: "/repositories", label: "Repositories", icon: FolderGit2 },
  { href: "/reports", label: "Reports", icon: FileWarning },
  { href: "/activity", label: "Activity Log", icon: Activity },
  { href: "/settings", label: "Account Settings", icon: Settings },
] as const;

export function MobileNavSheet({
  userName,
  connectedInstallationsCount = 0,
}: {
  userName: string;
  connectedInstallationsCount?: number;
}) {
  const [open, setOpen] = useState(false);
  const pathname = usePathname();
  const isConnected = connectedInstallationsCount > 0;

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        render={
          <Button
            variant="outline"
            size="icon"
            className="min-h-11 min-w-11 md:hidden"
            aria-label="Open navigation menu"
          />
        }
      >
        <Menu className="h-5 w-5" />
      </SheetTrigger>
      <SheetContent side="left" className="w-72 border-border bg-card p-0 text-foreground">
        <SheetHeader className="border-b border-border px-4 py-4">
          <SheetTitle className="flex items-center gap-2 text-base font-semibold">
            <ShieldCheck className="h-5 w-5 text-primary" />
            <span>MergeSentinel</span>
          </SheetTitle>
          <p className="truncate text-left text-xs text-muted-foreground">
            {userName}
          </p>
        </SheetHeader>
        <nav className="flex flex-1 flex-col gap-1 p-3" aria-label="Mobile Navigation">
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
                onClick={() => setOpen(false)}
                className={cn(
                  "flex min-h-11 items-center gap-3 rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  active
                    ? "bg-primary text-primary-foreground"
                    : "text-foreground hover:bg-muted",
                )}
              >
                <Icon className="h-4 w-4 shrink-0" />
                <span>{item.label}</span>
              </Link>
            );
          })}
          <Link
            href="/setup/github"
            onClick={() => setOpen(false)}
            className="mt-2 flex min-h-11 items-center gap-3 rounded-md border border-border px-3 py-2 text-sm font-medium text-foreground hover:bg-muted"
          >
            {isConnected ? (
              <>
                <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <span>Manage GitHub App ({connectedInstallationsCount})</span>
              </>
            ) : (
              <>
                <PlusCircle className="h-4 w-4 shrink-0 text-primary" />
                <span>Connect GitHub App</span>
              </>
            )}
          </Link>
        </nav>
      </SheetContent>
    </Sheet>
  );
}
