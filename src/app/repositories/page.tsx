import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { ReposClient } from "@/components/repos/repos-client";

export const dynamic = "force-dynamic";

export default async function RepositoriesPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in?next=/repositories");
  }

  const pool = getPgPool();
  const { rows } = await pool.query<{
    id: string;
    github_repo_id: string;
    full_name: string;
    visibility: string;
    default_branch: string;
    webhook_registered: boolean;
    active_subscriber_count: number;
    role: string;
    enabled: boolean | null;
    subscription_status: string | null;
    email_enabled: boolean | null;
    min_risk_level: "Low" | "Medium" | "High" | "Critical" | null;
    recipients: Array<{ userId: string; email: string; name: string }> | null;
  }>(
    `SELECT
       gr.id,
       gr.github_repo_id::text,
       gr.full_name,
       gr.visibility,
       gr.default_branch,
       gr.webhook_registered,
       gr.active_subscriber_count,
       urp.role,
       urs.enabled,
       urs.status AS subscription_status,
       urs.email_enabled,
       urs.min_risk_level,
       COALESCE(
         (
           SELECT json_agg(json_build_object('userId', u.id, 'email', u.email, 'name', u.name))
           FROM public.subscription_recipients sr
           JOIN public."user" u ON u.id = sr.user_id
           WHERE sr.subscription_id = urs.id
         ),
         '[]'::json
       ) AS recipients
     FROM public.github_repositories gr
     JOIN public.user_repo_permissions urp
       ON urp.canonical_repo_id = gr.id
      AND urp.user_id = $1
      AND urp.has_admin_access = true
     LEFT JOIN public.user_repo_subscriptions urs
       ON urs.canonical_repo_id = gr.id
      AND urs.user_id = $1
     WHERE gr.is_active = true
     ORDER BY gr.full_name ASC`,
    [session.user.id],
  );

  const initialRepos = rows.map((r) => ({
    id: r.id,
    githubRepoId: Number(r.github_repo_id),
    fullName: r.full_name,
    visibility: r.visibility,
    defaultBranch: r.default_branch,
    webhookRegistered: r.webhook_registered,
    activeSubscriberCount: r.active_subscriber_count,
    role: r.role,
    subscription: {
      enabled: r.enabled ?? false,
      status: r.subscription_status ?? "inactive",
      emailEnabled: r.email_enabled ?? true,
      minRiskLevel: r.min_risk_level ?? "Low",
      recipients: r.recipients ?? [],
    },
  }));

  const connectionState = await getUserConnectionState(session.user.id);

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <ReposClient
        initialRepos={initialRepos}
        defaultEmail={session.user.email}
      />
    </AppShell>
  );
}
