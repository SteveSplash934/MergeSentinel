import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

export function RiskBadge({ risk }: { risk: string | null | undefined }) {
  const level = risk ?? "Pending";
  const styleMap: Record<string, string> = {
    Low: "border-border bg-muted text-foreground",
    Medium: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    High: "border-orange-500/40 bg-orange-500/15 text-orange-700 dark:text-orange-300",
    Critical: "border-destructive/50 bg-destructive/15 text-destructive",
  };
  return (
    <Badge
      variant="outline"
      className={cn("font-medium", styleMap[level] ?? "border-border text-muted-foreground")}
    >
      {level}
    </Badge>
  );
}

export function AnalysisStatusBadge({ status }: { status: string }) {
  const styleMap: Record<string, string> = {
    queued: "border-border bg-muted text-muted-foreground",
    analyzing: "border-primary/40 bg-primary/10 text-primary",
    delayed: "border-amber-500/40 bg-amber-500/10 text-amber-700 dark:text-amber-300",
    completed: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    partial: "border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300",
    failed: "border-destructive/50 bg-destructive/15 text-destructive",
  };
  return (
    <Badge
      variant="outline"
      className={cn("capitalize", styleMap[status] ?? "border-border text-muted-foreground")}
    >
      {status}
    </Badge>
  );
}

export function DeliveryStatusBadge({ status }: { status: string }) {
  const styleMap: Record<string, string> = {
    pending: "border-border bg-muted text-muted-foreground",
    sent: "border-emerald-500/40 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
    failed: "border-destructive/50 bg-destructive/15 text-destructive",
  };
  return (
    <Badge
      variant="outline"
      className={cn("capitalize", styleMap[status] ?? "border-border text-muted-foreground")}
    >
      {status}
    </Badge>
  );
}
