import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { getPgPool } from "@/lib/db/client";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { ReportsClient } from "@/components/reports/reports-client";

export const dynamic = "force-dynamic";

export default async function ReportsPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in?next=/reports");
  }

  const pool = getPgPool();
  const { rows } = await pool.query<{ id: string; full_name: string }>(
    `SELECT DISTINCT gr.id, gr.full_name
     FROM public.github_repositories gr
     WHERE EXISTS (
       SELECT 1 FROM public.user_repo_subscriptions urs
       WHERE urs.canonical_repo_id = gr.id AND urs.user_id = $1
     )
     OR EXISTS (
       SELECT 1 FROM public.canonical_prs cp
       JOIN public.user_report_access ura ON ura.canonical_pr_id = cp.id
       WHERE cp.canonical_repo_id = gr.id AND ura.user_id = $1
     )
     ORDER BY gr.full_name ASC`,
    [session.user.id],
  );

  const connectionState = await getUserConnectionState(session.user.id);

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <Suspense fallback={<div className="text-sm text-muted-foreground">Loading...</div>}>
        <ReportsClient
          repos={rows.map((r) => ({ id: r.id, fullName: r.full_name }))}
        />
      </Suspense>
    </AppShell>
  );
}
