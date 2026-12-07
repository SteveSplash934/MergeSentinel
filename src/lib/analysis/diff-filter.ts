export interface DiffFileSection {
  path: string;
  content: string;
  bytes: number;
  estimatedTokens: number;
  priority: number;
}

export interface PartialMetadata {
  analyzedCount: number;
  skippedCount: number;
  skippedPaths: string[];
  reason: "budget_exceeded" | "filtered_noise";
}

export interface FilteredDiffResult {
  diffText: string;
  analyzedPaths: string[];
  skippedPaths: string[];
  isPartial: boolean;
  partialMetadata: PartialMetadata | null;
  totalBytes: number;
  estimatedTokens: number;
}

const IGNORED_PATH_PATTERNS = [
  /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lock|bun\.lockb|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock)$/i,
  /(^|\/)(dist|build|out|\.next|coverage|node_modules|vendor)\//i,
  /\.min\.(js|css)$/i,
  /\.(map|snap|png|jpg|jpeg|gif|svg|ico|woff2?|ttf|eot|pdf|zip)$/i,
];

export function isLowSignalPath(filePath: string): boolean {
  return IGNORED_PATH_PATTERNS.some((pattern) => pattern.test(filePath));
}

export function scoreFilePriority(filePath: string): number {
  const lower = filePath.toLowerCase();
  if (
    lower.includes("migration") ||
    lower.endsWith(".sql") ||
    lower.includes("schema") ||
    lower.includes("prisma")
  ) {
    return 100;
  }
  if (
    lower.includes("auth") ||
    lower.includes("rls") ||
    lower.includes("security") ||
    lower.includes("permission") ||
    lower.includes("middleware") ||
    lower.includes("webhook") ||
    lower.includes(".env") ||
    lower.includes("iam")
  ) {
    return 90;
  }
  if (
    lower.startsWith("src/app/api/") ||
    lower.includes("config") ||
    lower.endsWith("package.json") ||
    lower.endsWith("dockerfile")
  ) {
    return 80;
  }
  if (lower.includes("test") || lower.endsWith(".md")) {
    return 20;
  }
  return 50;
}

export function splitUnifiedDiff(rawDiff: string): DiffFileSection[] {
  const chunks = rawDiff.split(/^diff --git /m).filter((c) => c.trim().length > 0);
  const sections: DiffFileSection[] = [];

  for (const chunk of chunks) {
    const fullChunk = `diff --git ${chunk}`;
    const firstLineEnd = fullChunk.indexOf("\n");
    const header = firstLineEnd >= 0 ? fullChunk.slice(0, firstLineEnd) : fullChunk;
    const match = header.match(/^diff --git a\/(.+?) b\/(.+)$/);
    const filePath = match ? match[2].trim() : "unknown";
    const bytes = Buffer.byteLength(fullChunk, "utf8");
    sections.push({
      path: filePath,
      content: fullChunk,
      bytes,
      estimatedTokens: Math.ceil(fullChunk.length / 4),
      priority: scoreFilePriority(filePath),
    });
  }

  return sections;
}

export function filterAndBudgetDiff(
  rawDiff: string,
  maxDiffBytes: number,
  maxInputTokens: number,
): FilteredDiffResult {
  const allSections = splitUnifiedDiff(rawDiff);
  const skippedPaths: string[] = [];
  const candidates: DiffFileSection[] = [];

  for (const section of allSections) {
    if (isLowSignalPath(section.path)) {
      skippedPaths.push(section.path);
    } else {
      candidates.push(section);
    }
  }

  candidates.sort((a, b) => b.priority - a.priority || a.bytes - b.bytes);

  const selected: DiffFileSection[] = [];
  let usedBytes = 0;
  let usedTokens = 0;
  let budgetTruncated = false;

  for (const sec of candidates) {
    if (
      usedBytes + sec.bytes <= maxDiffBytes &&
      usedTokens + sec.estimatedTokens <= maxInputTokens
    ) {
      selected.push(sec);
      usedBytes += sec.bytes;
      usedTokens += sec.estimatedTokens;
    } else {
      budgetTruncated = true;
      skippedPaths.push(sec.path);
    }
  }

  const isPartial = budgetTruncated;
  const analyzedPaths = selected.map((s) => s.path);

  return {
    diffText: selected.map((s) => s.content).join("\n"),
    analyzedPaths,
    skippedPaths,
    isPartial,
    partialMetadata: isPartial
      ? {
          analyzedCount: analyzedPaths.length,
          skippedCount: skippedPaths.length,
          skippedPaths: skippedPaths.slice(0, 100),
          reason: "budget_exceeded",
        }
      : null,
    totalBytes: usedBytes,
    estimatedTokens: usedTokens,
  };
}
