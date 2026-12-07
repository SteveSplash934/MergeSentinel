"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { useTheme, type ThemeMode } from "./theme-provider";

const CYCLE_ORDER: ThemeMode[] = ["light", "dark", "system"];

export function ThemeToggle({
  compact = false,
  className,
}: {
  compact?: boolean;
  className?: string;
}) {
  const { theme, setTheme } = useTheme();

  function cycleTheme() {
    const idx = CYCLE_ORDER.indexOf(theme);
    const next = CYCLE_ORDER[(idx + 1) % CYCLE_ORDER.length];
    setTheme(next);
  }

  const label =
    theme === "light" ? "Light" : theme === "dark" ? "Dark" : "System";

  const Icon = theme === "light" ? Sun : theme === "dark" ? Moon : Monitor;

  return (
    <Button
      type="button"
      variant="outline"
      size={compact ? "icon" : "sm"}
      onClick={cycleTheme}
      title={`Theme: ${label} (click to switch)`}
      aria-label={`Switch theme (current: ${label})`}
      className={cn("min-h-11", compact ? "min-w-11" : "justify-start gap-2", className)}
    >
      <Icon className="h-4 w-4 shrink-0" />
      {!compact && <span className="text-xs">Theme: {label}</span>}
    </Button>
  );
}
