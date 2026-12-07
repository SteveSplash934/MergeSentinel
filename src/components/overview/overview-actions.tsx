"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { FileWarning, FolderGit2 } from "lucide-react";
import {
  useMobileHeaderActions,
  useScrolledPast,
} from "@/components/layout/mobile-header-actions";
import { buttonVariants } from "@/components/ui/button";
import { cn } from "@/lib/utils";

export function OverviewActions() {
  const containerRef = useRef<HTMLDivElement>(null);
  const scrolledPast = useScrolledPast(containerRef);
  const { setActions } = useMobileHeaderActions();

  useEffect(() => {
    if (scrolledPast) {
      setActions(
        <>
          <Link
            href="/repositories"
            aria-label="Manage Repositories"
            title="Manage Repositories"
            className={cn(
              buttonVariants({ variant: "outline", size: "icon" }),
              "min-h-11 min-w-11 rounded-full",
            )}
          >
            <FolderGit2 className="h-4 w-4" />
          </Link>
          <Link
            href="/reports"
            aria-label="Browse Reports"
            title="Browse Reports"
            className={cn(
              buttonVariants({ variant: "default", size: "icon" }),
              "min-h-11 min-w-11 rounded-full",
            )}
          >
            <FileWarning className="h-4 w-4" />
          </Link>
        </>,
      );
    } else {
      setActions(null);
    }
    return () => setActions(null);
  }, [scrolledPast, setActions]);

  return (
    <div ref={containerRef} className="flex flex-col gap-2 sm:flex-row">
      <Link
        href="/repositories"
        className={cn(
          buttonVariants({ variant: "outline" }),
          "min-h-11 w-full sm:w-auto",
        )}
      >
        Manage Repositories
      </Link>
      <Link
        href="/reports"
        className={cn(
          buttonVariants({ variant: "default" }),
          "min-h-11 w-full sm:w-auto",
        )}
      >
        Browse Reports
      </Link>
    </div>
  );
}
