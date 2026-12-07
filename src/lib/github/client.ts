import { fetchWithTimeout } from "@/lib/api/http";
import { Errors } from "@/lib/api/errors";

export interface GitHubInstallationSummary {
  id: number;
  account: {
    login: string;
    type: "User" | "Organization";
  };
  suspended_at: string | null;
}

export interface GitHubRepoSummary {
  id: number;
  name: string;
  full_name: string;
  private: boolean;
  visibility?: "public" | "private" | "internal";
  default_branch: string;
  owner: {
    login: string;
  };
  permissions?: {
    admin?: boolean;
    maintain?: boolean;
    push?: boolean;
    pull?: boolean;
  };
}

function githubHeaders(token: string, accept = "application/vnd.github+json") {
  return {
    Authorization: `Bearer ${token}`,
    Accept: accept,
    "X-GitHub-Api-Version": "2022-11-28",
    "User-Agent": "MergeSentinel",
  };
}

/**
 * Verifies which installations the authenticated user personally has access to (ADR-001).
 */
export async function fetchUserInstallations(
  userAccessToken: string,
): Promise<GitHubInstallationSummary[]> {
  const res = await fetchWithTimeout(
    "https://api.github.com/user/installations?per_page=100",
    { headers: githubHeaders(userAccessToken) },
    10_000,
  );

  if (res.status === 401 || res.status === 403) {
    throw Errors.unauthorized(
      "GitHub OAuth token expired or revoked. Please sign in again.",
    );
  }
  if (!res.ok) {
    throw Errors.serviceUnavailable("Unable to query GitHub installations.");
  }

  const body = (await res.json()) as {
    installations?: GitHubInstallationSummary[];
  };
  return body.installations ?? [];
}

/**
 * Fetches repositories accessible to a specific installation.
 */
export async function fetchInstallationRepositories(
  installationToken: string,
): Promise<GitHubRepoSummary[]> {
  const repos: GitHubRepoSummary[] = [];
  let page = 1;

  while (page <= 10) {
    const res = await fetchWithTimeout(
      `https://api.github.com/installation/repositories?per_page=100&page=${page}`,
      { headers: githubHeaders(installationToken) },
      10_000,
    );
    if (!res.ok) {
      throw Errors.serviceUnavailable(
        "Unable to fetch GitHub installation repositories.",
      );
    }
    const body = (await res.json()) as {
      repositories?: GitHubRepoSummary[];
    };
    const batch = body.repositories ?? [];
    repos.push(...batch);
    if (batch.length < 100) break;
    page += 1;
  }

  return repos;
}

/**
 * Live-checks whether the authenticated user currently holds admin or maintain access on a repository (ADR-016).
 */
export async function checkUserRepoAdminAccess(
  userAccessToken: string,
  owner: string,
  repo: string,
): Promise<{ role: "admin" | "maintain" | "write" | "read" | "none"; hasAdminAccess: boolean }> {
  const res = await fetchWithTimeout(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}`,
    { headers: githubHeaders(userAccessToken) },
    10_000,
  );

  if (res.status === 404 || res.status === 403) {
    return { role: "none", hasAdminAccess: false };
  }
  if (!res.ok) {
    throw Errors.serviceUnavailable("Unable to verify live repository permissions with GitHub.");
  }

  const data = (await res.json()) as GitHubRepoSummary;
  const perms = data.permissions ?? {};
  if (perms.admin) return { role: "admin", hasAdminAccess: true };
  if (perms.maintain) return { role: "maintain", hasAdminAccess: true };
  if (perms.push) return { role: "write", hasAdminAccess: false };
  if (perms.pull) return { role: "read", hasAdminAccess: false };
  return { role: "none", hasAdminAccess: false };
}

/**
 * Fetches unified PR diff transiently into memory for Bedrock analysis (ADR-010).
 */
export async function fetchPullRequestDiff(
  installationToken: string,
  owner: string,
  repo: string,
  prNumber: number,
): Promise<string> {
  const res = await fetchWithTimeout(
    `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repo)}/pulls/${prNumber}`,
    {
      headers: githubHeaders(installationToken, "application/vnd.github.v3.diff"),
    },
    15_000,
  );

  if (res.status === 403 || res.status === 429) {
    throw Errors.serviceUnavailable("GitHub rate limit or access restriction encountered.");
  }
  if (!res.ok) {
    throw Errors.serviceUnavailable("Failed to fetch PR diff from GitHub.");
  }

  return res.text();
}
