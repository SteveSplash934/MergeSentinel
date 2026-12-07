import { ShieldCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Brand logo component. Uses ShieldCheck vector until custom logo image is placed in public/logo.png.
 */
export function BrandLogo({
  collapsed = false,
  className,
}: {
  collapsed?: boolean;
  className?: string;
}) {
  return (
    <div className={cn("flex items-center gap-2.5", className)}>
      <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
        <ShieldCheck className="h-5 w-5" />
      </div>
      {!collapsed && (
        <span className="truncate text-lg font-semibold tracking-tight">
          MergeSentinel
        </span>
      )}
    </div>
  );
}
