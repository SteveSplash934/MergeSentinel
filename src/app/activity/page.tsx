import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { getUserConnectionState } from "@/lib/db/nav-state";
import { AppShell } from "@/components/layout/app-shell";
import { ActivityClient } from "@/components/activity/activity-client";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in?next=/activity");
  }

  const connectionState = await getUserConnectionState(session.user.id);

  return (
    <AppShell user={session.user} connectionState={connectionState}>
      <ActivityClient />
    </AppShell>
  );
}
