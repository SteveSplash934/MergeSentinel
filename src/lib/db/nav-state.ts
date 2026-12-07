import { getPgPool } from "./client";

export interface UserConnectionState {
  connectedInstallationsCount: number;
  eligibleReposCount: number;
  watchedReposCount: number;
}

export async function getUserConnectionState(
  userId: string,
): Promise<UserConnectionState> {
  const pool = getPgPool();
  const { rows } = await pool.query<{
    installations_count: string;
    eligible_repos_count: string;
    watched_repos_count: string;
  }>(
    `SELECT
       (SELECT count(*)::text
        FROM public.user_github_installations ugi
        JOIN public.github_installations gi ON gi.id = ugi.installation_id
        WHERE ugi.user_id = $1 AND gi.is_active = true) AS installations_count,
       (SELECT count(*)::text
        FROM public.user_repo_permissions urp
        JOIN public.github_repositories gr ON gr.id = urp.canonical_repo_id
        WHERE urp.user_id = $1 AND urp.has_admin_access = true AND gr.is_active = true) AS eligible_repos_count,
       (SELECT count(*)::text
        FROM public.user_repo_subscriptions urs
        WHERE urs.user_id = $1 AND urs.enabled = true AND urs.status = 'active') AS watched_repos_count`,
    [userId],
  );

  const row = rows[0];
  return {
    connectedInstallationsCount: Number(row?.installations_count ?? "0"),
    eligibleReposCount: Number(row?.eligible_repos_count ?? "0"),
    watchedReposCount: Number(row?.watched_repos_count ?? "0"),
  };
}
