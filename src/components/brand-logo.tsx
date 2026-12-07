import Image from "next/image";
import { cn } from "@/lib/utils";

/**
 * Brand logo component rendering /logo.png across header, sidebar, auth, and landing views.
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
      <Image
        src="/logo.png"
        alt="MergeSentinel"
        width={collapsed ? 32 : 36}
        height={collapsed ? 32 : 36}
        className={cn(
          "shrink-0 rounded-lg object-cover",
          collapsed ? "h-8 w-8" : "h-9 w-9",
        )}
        priority
      />
      {!collapsed && (
        <span className="truncate text-lg font-semibold tracking-tight">
          MergeSentinel
        </span>
      )}
    </div>
  );
}
