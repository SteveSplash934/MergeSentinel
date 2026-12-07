import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { SettingsClient } from "@/components/settings/settings-client";

export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in?next=/settings");
  }

  const pool = getPgPool();
  const { rows } = await pool.query<{
    id: string;
    github_installation_id: string;
    account_login: string;
    account_type: string;
    is_active: boolean;
  }>(
    `SELECT
       gi.id,
       gi.github_installation_id::text,
       gi.account_login,
       gi.account_type,
       gi.is_active
     FROM public.user_github_installations ugi
     JOIN public.github_installations gi ON gi.id = ugi.installation_id
     WHERE ugi.user_id = $1
     ORDER BY ugi.linked_at DESC`,
    [session.user.id],
  );

  const connectionState = await getUserConnectionState(session.user.id);

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <SettingsClient
        user={session.user}
        installations={rows.map((r) => ({
          id: r.id,
          githubInstallationId: Number(r.github_installation_id),
          accountLogin: r.account_login,
          accountType: r.account_type,
          isActive: r.is_active,
        }))}
      />
    </AppShell>
  );
}
