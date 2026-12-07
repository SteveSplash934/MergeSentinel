import { redirect } from "next/navigation";
import { getOptionalSession } from "@/lib/auth/session";
import { AppShell } from "@/components/layout/app-shell";
import { ActivityClient } from "@/components/activity/activity-client";

export const dynamic = "force-dynamic";

export default async function ActivityPage() {
  const session = await getOptionalSession();
  if (!session) {
    redirect("/sign-in?next=/activity");
  }

  return (
    <AppShell user={session.user}>
      <ActivityClient />
    </AppShell>
  );
}
