import { Errors } from "@/lib/api/errors";
import { getUserGitHubAccessToken } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { mintInstallationToken } from "./app-auth";
import {
  checkUserRepoAdminAccess,
  fetchInstallationRepositories,
  fetchUserInstallations,
} from "./client";

export interface SyncResult {
  installationsCount: number;
  repositoriesCount: number;
  syncedAt: string;
}

/**
 * Verifies installation ownership via GET /user/installations and synchronizes
 * eligible repositories and caller admin/maintainer permissions (ADR-001, ADR-008).
 */
export async function syncUserInstallationsAndRepos(
  userId: string,
  hintInstallationId?: number,
): Promise<SyncResult> {
  const userToken = await getUserGitHubAccessToken(userId);
  if (!userToken) {
    throw Errors.unauthorized(
      "GitHub OAuth token unavailable. Please sign in with GitHub again.",
    );
  }

  const installations = await fetchUserInstallations(userToken);

  if (
    hintInstallationId !== undefined &&
    !installations.some((inst) => inst.id === hintInstallationId)
  ) {
    throw Errors.forbidden(
      "You do not have verified ownership or access to the requested GitHub installation.",
    );
  }

  const pool = getPgPool();
  const client = await pool.connect();
  let repoCount = 0;

  try {
    await client.query("BEGIN");

    for (const inst of installations) {
      const instRow = await client.query<{ id: string }>(
        `INSERT INTO public.github_installations (
           github_installation_id, account_login, account_type, is_active, suspended_at, updated_at
         )
         VALUES ($1, $2, $3, $4, $5, now())
         ON CONFLICT (github_installation_id) DO UPDATE SET
           account_login = EXCLUDED.account_login,
           account_type = EXCLUDED.account_type,
           is_active = EXCLUDED.is_active,
           suspended_at = EXCLUDED.suspended_at,
           updated_at = now()
         RETURNING id`,
        [
          inst.id,
          inst.account.login,
          inst.account.type,
          inst.suspended_at === null,
          inst.suspended_at,
        ],
      );

      const canonicalInstId = instRow.rows[0].id;

      await client.query(
        `INSERT INTO public.user_github_installations (user_id, installation_id)
         VALUES ($1, $2)
         ON CONFLICT (user_id, installation_id) DO NOTHING`,
        [userId, canonicalInstId],
      );

      if (inst.suspended_at !== null) {
        continue;
      }

      const instToken = await mintInstallationToken(inst.id);
      const repos = await fetchInstallationRepositories(instToken);

      for (const repo of repos) {
        const visibility =
          repo.visibility ?? (repo.private ? "private" : "public");

        const repoRes = await client.query<{ id: string }>(
          `INSERT INTO public.github_repositories (
             github_repo_id, installation_id, owner, name, full_name,
             visibility, default_branch, is_active, last_synced_at, updated_at
           )
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, now(), now())
           ON CONFLICT (github_repo_id) DO UPDATE SET
             installation_id = EXCLUDED.installation_id,
             owner = EXCLUDED.owner,
             name = EXCLUDED.name,
             full_name = EXCLUDED.full_name,
             visibility = EXCLUDED.visibility,
             default_branch = EXCLUDED.default_branch,
             is_active = true,
             last_synced_at = now(),
             updated_at = now()
           RETURNING id`,
          [
            repo.id,
            canonicalInstId,
            repo.owner.login,
            repo.name,
            repo.full_name,
            visibility,
            repo.default_branch,
          ],
        );

        const canonicalRepoId = repoRes.rows[0].id;
        const perm = await checkUserRepoAdminAccess(
          userToken,
          repo.owner.login,
          repo.name,
        );

        await client.query(
          `INSERT INTO public.user_repo_permissions (
             user_id, canonical_repo_id, role, has_admin_access, verified_at
           )
           VALUES ($1, $2, $3, $4, now())
           ON CONFLICT (user_id, canonical_repo_id) DO UPDATE SET
             role = EXCLUDED.role,
             has_admin_access = EXCLUDED.has_admin_access,
             verified_at = now()`,
          [userId, canonicalRepoId, perm.role, perm.hasAdminAccess],
        );

        if (perm.hasAdminAccess) {
          repoCount += 1;
        }
      }
    }

    await client.query(
      `INSERT INTO public.audit_logs (actor_user_id, action, resource_type, resource_id, metadata)
       VALUES ($1, 'installations.synced', 'user', $1, $2::jsonb)`,
      [
        userId,
        JSON.stringify({
          installations_count: installations.length,
          eligible_repositories_count: repoCount,
        }),
      ],
    );

    await client.query("COMMIT");
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }

  return {
    installationsCount: installations.length,
    repositoriesCount: repoCount,
    syncedAt: new Date().toISOString(),
  };
}
