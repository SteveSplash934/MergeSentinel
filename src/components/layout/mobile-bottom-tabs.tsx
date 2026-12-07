"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  Activity,
  FileWarning,
  FolderGit2,
  LayoutDashboard,
  Settings,
} from "lucide-react";
import { cn } from "@/lib/utils";

const MOBILE_TABS = [
  { href: "/", label: "Overview", title: "Overview", icon: LayoutDashboard },
  { href: "/repositories", label: "Repos", title: "Repositories", icon: FolderGit2 },
  { href: "/reports", label: "Reports", title: "Reports", icon: FileWarning },
  { href: "/activity", label: "Activity", title: "Activity Log", icon: Activity },
  { href: "/settings", label: "Settings", title: "Account Settings", icon: Settings },
] as const;

export function MobileBottomTabs() {
  const pathname = usePathname();

  return (
    <nav
      aria-label="Mobile Bottom Navigation"
      className="fixed inset-x-3 bottom-3 z-40 rounded-full border border-border/50 bg-background/60 p-1.5 shadow-xl backdrop-blur-2xl backdrop-saturate-150 supports-[backdrop-filter]:bg-background/55 md:hidden"
    >
      <div className="grid grid-cols-5 gap-1">
        {MOBILE_TABS.map((tab) => {
          const Icon = tab.icon;
          const active =
            tab.href === "/"
              ? pathname === "/"
              : pathname.startsWith(tab.href);

          return (
            <Link
              key={tab.href}
              href={tab.href}
              title={tab.title}
              aria-label={tab.title}
              className={cn(
                "flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1.5 text-[10px] font-medium transition-colors",
                active
                  ? "bg-primary/15 text-primary shadow-xs"
                  : "text-muted-foreground hover:bg-muted/60 hover:text-foreground",
              )}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span className="truncate leading-tight">{tab.label}</span>
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
