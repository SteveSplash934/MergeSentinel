-- supabase/tests/rls_and_lifecycle.test.sql
-- pgTAP suite executed in CI (`supabase test db`).
-- Covers anon, authenticated (active subscriber, unsubscribed historical viewer, unrelated user),
-- service_role, active/archived/purged states, monotonic is_latest, and purge tombstones.

BEGIN;
SELECT plan(25);

-- 1. Verify RLS is enabled on all 17 tables
SELECT is(
  (SELECT count(*)::int FROM pg_tables t
   JOIN pg_class c ON c.relname = t.tablename
   JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = t.schemaname
   WHERE t.schemaname = 'public'
     AND c.relrowsecurity = true
     AND t.tablename IN (
       'user','session','account','verification',
       'github_installations','user_github_installations','github_repositories',
       'user_repo_permissions','user_repo_subscriptions','subscription_recipients',
       'canonical_prs','pr_reports','user_report_access','report_deliveries',
       'webhook_deliveries','audit_logs','deletion_tombstones'
     )),
  17,
  'RLS must be enabled on all 17 public tables'
);

-- Seed test fixtures as superuser/service_role
INSERT INTO public."user" (id, name, email, "emailVerified") VALUES
  ('user-active', 'Active User', 'active@example.com', true),
  ('user-hist', 'Historical User', 'hist@example.com', true),
  ('user-other', 'Unrelated User', 'other@example.com', true);

INSERT INTO public.github_installations (id, github_installation_id, account_login, account_type) VALUES
  ('10000000-0000-4000-8000-000000000001', 9001, 'acme-org', 'Organization');

INSERT INTO public.user_github_installations (user_id, installation_id) VALUES
  ('user-active', '10000000-0000-4000-8000-000000000001');

INSERT INTO public.github_repositories (id, github_repo_id, installation_id, owner, name, full_name, visibility, is_active, webhook_registered, active_subscriber_count) VALUES
  ('20000000-0000-4000-8000-000000000001', 8001, '10000000-0000-4000-8000-000000000001', 'acme-org', 'core-api', 'acme-org/core-api', 'private', true, true, 1);

INSERT INTO public.user_repo_permissions (user_id, canonical_repo_id, role, has_admin_access) VALUES
  ('user-active', '20000000-0000-4000-8000-000000000001', 'admin', true),
  ('user-hist', '20000000-0000-4000-8000-000000000001', 'read', false);

INSERT INTO public.user_repo_subscriptions (id, user_id, canonical_repo_id, enabled, status, email_enabled, min_risk_level) VALUES
  ('30000000-0000-4000-8000-000000000001', 'user-active', '20000000-0000-4000-8000-000000000001', true, 'active', true, 'Medium'),
  ('30000000-0000-4000-8000-000000000002', 'user-hist', '20000000-0000-4000-8000-000000000001', false, 'inactive', false, 'High');

INSERT INTO public.subscription_recipients (subscription_id, user_id) VALUES
  ('30000000-0000-4000-8000-000000000001', 'user-active');

-- Historical PR (linked to user-hist before unsubscribe) + newer PR (not linked to user-hist) + archived PR
INSERT INTO public.canonical_prs (id, canonical_repo_id, pr_number, title, html_url, base_branch, head_branch, head_sha, author_github_login, merged_at, lifecycle_state) VALUES
  ('40000000-0000-4000-8000-000000000001', '20000000-0000-4000-8000-000000000001', 101, 'Historical PR', 'https://github.com/acme-org/core-api/pull/101', 'main', 'feat/old', 'sha101', 'dev1', now() - interval '40 days', 'archived'),
  ('40000000-0000-4000-8000-000000000002', '20000000-0000-4000-8000-000000000001', 102, 'New PR', 'https://github.com/acme-org/core-api/pull/102', 'main', 'feat/new', 'sha102', 'dev1', now(), 'active');

INSERT INTO public.user_report_access (user_id, canonical_pr_id) VALUES
  ('user-active', '40000000-0000-4000-8000-000000000001'),
  ('user-active', '40000000-0000-4000-8000-000000000002'),
  ('user-hist', '40000000-0000-4000-8000-000000000001');

INSERT INTO public.pr_reports (id, canonical_pr_id, version, is_latest, supersedes_report_id, status, overall_risk) VALUES
  ('50000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000001', 1, true, NULL, 'completed', 'Low'),
  ('50000000-0000-4000-8000-000000000002', '40000000-0000-4000-8000-000000000002', 1, false, NULL, 'completed', 'High'),
  ('50000000-0000-4000-8000-000000000003', '40000000-0000-4000-8000-000000000002', 2, true, '50000000-0000-4000-8000-000000000002', 'completed', 'Critical');

INSERT INTO public.report_deliveries (report_id, recipient_user_id, status) VALUES
  ('50000000-0000-4000-8000-000000000003', 'user-active', 'sent');

INSERT INTO public.webhook_deliveries (github_delivery_id, event_type, action, canonical_repo_id, canonical_pr_id, outcome) VALUES
  ('deliv-102', 'pull_request', 'closed', '20000000-0000-4000-8000-000000000001', '40000000-0000-4000-8000-000000000002', 'queued');

INSERT INTO public.audit_logs (actor_user_id, canonical_repo_id, action, resource_type, resource_id) VALUES
  ('user-active', '20000000-0000-4000-8000-000000000001', 'monitoring.enabled', 'repository', '20000000-0000-4000-8000-000000000001');

INSERT INTO public.deletion_tombstones (user_id_hash, purge_after) VALUES
  ('hash-deleted-user', now() + interval '365 days');

-- 2. Monotonic latest pointer test (ADR-024): out-of-order completion of v1 must NOT replace v2
SELECT is(
  public.commit_report_completion(
    '50000000-0000-4000-8000-000000000002',
    'completed', 'High', '{}'::jsonb, NULL, 'model-a', 'v1', 100, 50, NULL
  ),
  false,
  'Out-of-order v1 completion cannot replace v2 as latest'
);

SELECT is(
  (SELECT version FROM public.pr_reports WHERE canonical_pr_id = '40000000-0000-4000-8000-000000000002' AND is_latest = true),
  2,
  'v2 remains the sole latest report'
);

-- 3. ANON access tests (all rejected)
SET LOCAL ROLE anon;
SELECT throws_ok('SELECT count(*) FROM public."user"', '42501', NULL, 'anon denied on user');
SELECT throws_ok('SELECT count(*) FROM public.github_installations', '42501', NULL, 'anon denied on github_installations');
SELECT throws_ok('SELECT count(*) FROM public.github_repositories', '42501', NULL, 'anon denied on github_repositories');
SELECT throws_ok('SELECT count(*) FROM public.user_repo_subscriptions', '42501', NULL, 'anon denied on user_repo_subscriptions');
SELECT throws_ok('SELECT count(*) FROM public.canonical_prs', '42501', NULL, 'anon denied on canonical_prs');
SELECT throws_ok('SELECT count(*) FROM public.pr_reports', '42501', NULL, 'anon denied on pr_reports');
SELECT throws_ok('SELECT count(*) FROM public.report_deliveries', '42501', NULL, 'anon denied on report_deliveries');
SELECT throws_ok('SELECT count(*) FROM public.webhook_deliveries', '42501', NULL, 'anon denied on webhook_deliveries');
SELECT throws_ok('SELECT count(*) FROM public.audit_logs', '42501', NULL, 'anon denied on audit_logs');
SELECT throws_ok('SELECT count(*) FROM public.deletion_tombstones', '42501', NULL, 'anon denied on deletion_tombstones');
RESET ROLE;

-- 4. AUTHENTICATED: Active subscriber
SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'user-active', true);
SELECT is((SELECT count(*)::int FROM public.canonical_prs), 2, 'Active subscriber sees active and archived PRs');
SELECT is((SELECT count(*)::int FROM public.pr_reports), 3, 'Active subscriber sees all report versions');
SELECT is((SELECT count(*)::int FROM public.audit_logs), 1, 'Active subscriber sees repo audit log');
SELECT throws_ok('SELECT count(*) FROM public.webhook_deliveries', '42501', NULL, 'authenticated denied on webhook_deliveries');
SELECT throws_ok('SELECT count(*) FROM public.deletion_tombstones', '42501', NULL, 'authenticated denied on deletion_tombstones');

-- 5. AUTHENTICATED: Unsubscribed historical viewer
SELECT set_config('request.jwt.claim.sub', 'user-hist', true);
SELECT is((SELECT count(*)::int FROM public.canonical_prs), 1, 'Historical viewer sees only linked historical PR');
SELECT is((SELECT count(*)::int FROM public.pr_reports), 1, 'Historical viewer sees only linked PR reports');

-- 6. AUTHENTICATED: Unrelated user
SELECT set_config('request.jwt.claim.sub', 'user-other', true);
SELECT is((SELECT count(*)::int FROM public.canonical_prs), 0, 'Unrelated user sees 0 PRs');
SELECT is((SELECT count(*)::int FROM public.pr_reports), 0, 'Unrelated user sees 0 reports');
SELECT is((SELECT count(*)::int FROM public.audit_logs), 0, 'Unrelated user sees 0 audit logs');
RESET ROLE;

-- 7. PURGE lifecycle test (ADR-026)
SELECT public.purge_canonical_pr('40000000-0000-4000-8000-000000000001');

SET LOCAL ROLE authenticated;
SELECT set_config('request.jwt.claim.sub', 'user-hist', true);
SELECT is((SELECT count(*)::int FROM public.canonical_prs), 0, 'Purged tombstone hidden from historical viewer');
RESET ROLE;

-- 8. SERVICE_ROLE sees tombstone
SET LOCAL ROLE service_role;
SELECT is(
  (SELECT lifecycle_state FROM public.canonical_prs WHERE id = '40000000-0000-4000-8000-000000000001'),
  'purged',
  'service_role retains purged canonical tombstone for webhook idempotency'
);
RESET ROLE;

SELECT * FROM finish();
ROLLBACK;
