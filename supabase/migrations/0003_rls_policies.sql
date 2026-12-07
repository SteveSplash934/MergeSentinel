-- 0003_rls_policies.sql
-- Defense-in-depth Row Level Security (ADR-013, ADR-014, ADR-021, ADR-023)

CREATE OR REPLACE FUNCTION public.current_app_user_id()
RETURNS TEXT
LANGUAGE sql
STABLE
AS $$
  SELECT COALESCE(
    NULLIF(current_setting('request.jwt.claim.sub', true), ''),
    (NULLIF(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')
  );
$$;

-- Revoke default public/anon/authenticated privileges across all tables
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC, anon, authenticated;

-- Enable RLS on every table
ALTER TABLE public."user" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."session" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."account" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public."verification" ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_github_installations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.github_repositories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_repo_permissions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_repo_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.subscription_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.canonical_prs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pr_reports ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_report_access ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.webhook_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.deletion_tombstones ENABLE ROW LEVEL SECURITY;

-- Grant narrow SELECT to authenticated only on user-scoped tables (RLS filters rows)
GRANT USAGE ON SCHEMA public TO authenticated, service_role;
GRANT SELECT ON
  public."user",
  public.github_installations,
  public.user_github_installations,
  public.github_repositories,
  public.user_repo_permissions,
  public.user_repo_subscriptions,
  public.subscription_recipients,
  public.canonical_prs,
  public.pr_reports,
  public.user_report_access,
  public.report_deliveries,
  public.audit_logs
TO authenticated;

GRANT ALL ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL ON ALL SEQUENCES IN SCHEMA public TO service_role;
GRANT ALL ON ALL FUNCTIONS IN SCHEMA public TO service_role;

-- Better Auth user self-read
CREATE POLICY user_select_self ON public."user"
  FOR SELECT TO authenticated
  USING (id = public.current_app_user_id());

-- User-installation links
CREATE POLICY user_installations_select_own ON public.user_github_installations
  FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id());

CREATE POLICY github_installations_select_linked ON public.github_installations
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_github_installations ugi
      WHERE ugi.installation_id = github_installations.id
        AND ugi.user_id = public.current_app_user_id()
    )
  );

-- Repositories: visible if caller has verified permission, active/historical subscription, or linked historical PR access
CREATE POLICY github_repositories_select_scoped ON public.github_repositories
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.user_repo_permissions urp
      WHERE urp.canonical_repo_id = github_repositories.id
        AND urp.user_id = public.current_app_user_id()
        AND urp.has_admin_access = true
    )
    OR EXISTS (
      SELECT 1 FROM public.user_repo_subscriptions urs
      WHERE urs.canonical_repo_id = github_repositories.id
        AND urs.user_id = public.current_app_user_id()
    )
    OR EXISTS (
      SELECT 1
      FROM public.canonical_prs cp
      JOIN public.user_report_access ura ON ura.canonical_pr_id = cp.id
      WHERE cp.canonical_repo_id = github_repositories.id
        AND cp.lifecycle_state <> 'purged'
        AND ura.user_id = public.current_app_user_id()
    )
  );

CREATE POLICY user_repo_permissions_select_own ON public.user_repo_permissions
  FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id());

CREATE POLICY user_repo_subscriptions_select_own ON public.user_repo_subscriptions
  FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id());

CREATE POLICY subscription_recipients_select_own ON public.subscription_recipients
  FOR SELECT TO authenticated
  USING (
    user_id = public.current_app_user_id()
    OR EXISTS (
      SELECT 1 FROM public.user_repo_subscriptions urs
      WHERE urs.id = subscription_recipients.subscription_id
        AND urs.user_id = public.current_app_user_id()
    )
  );

-- Canonical PRs: never expose purged tombstones; allow active subscribers OR linked historical viewers
CREATE POLICY canonical_prs_select_scoped ON public.canonical_prs
  FOR SELECT TO authenticated
  USING (
    lifecycle_state <> 'purged'
    AND (
      EXISTS (
        SELECT 1 FROM public.user_repo_subscriptions urs
        WHERE urs.canonical_repo_id = canonical_prs.canonical_repo_id
          AND urs.user_id = public.current_app_user_id()
          AND urs.enabled = true
          AND urs.status = 'active'
      )
      OR EXISTS (
        SELECT 1 FROM public.user_report_access ura
        WHERE ura.canonical_pr_id = canonical_prs.id
          AND ura.user_id = public.current_app_user_id()
      )
    )
  );

-- PR Reports: inherit canonical PR scope (never purged)
CREATE POLICY pr_reports_select_scoped ON public.pr_reports
  FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.canonical_prs cp
      WHERE cp.id = pr_reports.canonical_pr_id
        AND cp.lifecycle_state <> 'purged'
        AND (
          EXISTS (
            SELECT 1 FROM public.user_repo_subscriptions urs
            WHERE urs.canonical_repo_id = cp.canonical_repo_id
              AND urs.user_id = public.current_app_user_id()
              AND urs.enabled = true
              AND urs.status = 'active'
          )
          OR EXISTS (
            SELECT 1 FROM public.user_report_access ura
            WHERE ura.canonical_pr_id = cp.id
              AND ura.user_id = public.current_app_user_id()
          )
        )
    )
  );

CREATE POLICY user_report_access_select_own ON public.user_report_access
  FOR SELECT TO authenticated
  USING (user_id = public.current_app_user_id());

-- Deliveries: visible to intended recipient or active repository subscriber
CREATE POLICY report_deliveries_select_scoped ON public.report_deliveries
  FOR SELECT TO authenticated
  USING (
    recipient_user_id = public.current_app_user_id()
    OR EXISTS (
      SELECT 1
      FROM public.pr_reports pr
      JOIN public.canonical_prs cp ON cp.id = pr.canonical_pr_id
      JOIN public.user_repo_subscriptions urs ON urs.canonical_repo_id = cp.canonical_repo_id
      WHERE pr.id = report_deliveries.report_id
        AND cp.lifecycle_state <> 'purged'
        AND urs.user_id = public.current_app_user_id()
        AND urs.enabled = true
        AND urs.status = 'active'
    )
  );

-- Audit logs: actor's own actions or permitted repository transitions
CREATE POLICY audit_logs_select_scoped ON public.audit_logs
  FOR SELECT TO authenticated
  USING (
    actor_user_id = public.current_app_user_id()
    OR (
      canonical_repo_id IS NOT NULL
      AND (
        EXISTS (
          SELECT 1 FROM public.user_repo_subscriptions urs
          WHERE urs.canonical_repo_id = audit_logs.canonical_repo_id
            AND urs.user_id = public.current_app_user_id()
            AND urs.enabled = true
            AND urs.status = 'active'
        )
        OR EXISTS (
          SELECT 1 FROM public.user_repo_permissions urp
          WHERE urp.canonical_repo_id = audit_logs.canonical_repo_id
            AND urp.user_id = public.current_app_user_id()
            AND urp.has_admin_access = true
        )
      )
    )
  );
