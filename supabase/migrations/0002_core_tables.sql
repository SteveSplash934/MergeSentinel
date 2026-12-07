-- 0002_core_tables.sql
-- MergeSentinel canonical repository, subscription, PR report, delivery, webhook, and audit tables.

CREATE TABLE IF NOT EXISTS public.github_installations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  github_installation_id BIGINT NOT NULL UNIQUE,
  account_login TEXT NOT NULL,
  account_type TEXT NOT NULL CHECK (account_type IN ('User', 'Organization')),
  is_active BOOLEAN NOT NULL DEFAULT true,
  suspended_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_github_installations (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  installation_id UUID NOT NULL REFERENCES public.github_installations(id) ON DELETE CASCADE,
  linked_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, installation_id)
);

CREATE TABLE IF NOT EXISTS public.github_repositories (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  github_repo_id BIGINT NOT NULL UNIQUE,
  installation_id UUID NOT NULL REFERENCES public.github_installations(id) ON DELETE CASCADE,
  owner TEXT NOT NULL,
  name TEXT NOT NULL,
  full_name TEXT NOT NULL,
  visibility TEXT NOT NULL CHECK (visibility IN ('public', 'private', 'internal')),
  default_branch TEXT NOT NULL DEFAULT 'main',
  is_active BOOLEAN NOT NULL DEFAULT true,
  webhook_registered BOOLEAN NOT NULL DEFAULT false,
  active_subscriber_count INTEGER NOT NULL DEFAULT 0 CHECK (active_subscriber_count >= 0),
  last_synced_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.user_repo_permissions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  canonical_repo_id UUID NOT NULL REFERENCES public.github_repositories(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'maintain', 'write', 'read', 'none')),
  has_admin_access BOOLEAN NOT NULL DEFAULT false,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, canonical_repo_id)
);

CREATE TABLE IF NOT EXISTS public.user_repo_subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  canonical_repo_id UUID NOT NULL REFERENCES public.github_repositories(id) ON DELETE CASCADE,
  enabled BOOLEAN NOT NULL DEFAULT false,
  status TEXT NOT NULL DEFAULT 'inactive' CHECK (status IN ('active', 'inactive', 'permission_lost', 'installation_removed')),
  email_enabled BOOLEAN NOT NULL DEFAULT true,
  min_risk_level TEXT NOT NULL DEFAULT 'Low' CHECK (min_risk_level IN ('Low', 'Medium', 'High', 'Critical')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, canonical_repo_id)
);

CREATE TABLE IF NOT EXISTS public.subscription_recipients (
  subscription_id UUID NOT NULL REFERENCES public.user_repo_subscriptions(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, user_id)
);

CREATE TABLE IF NOT EXISTS public.canonical_prs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_repo_id UUID NOT NULL REFERENCES public.github_repositories(id) ON DELETE CASCADE,
  pr_number INTEGER NOT NULL CHECK (pr_number > 0),
  title TEXT NOT NULL,
  html_url TEXT NOT NULL,
  base_branch TEXT NOT NULL,
  head_branch TEXT NOT NULL,
  head_sha TEXT NOT NULL,
  author_github_login TEXT NOT NULL,
  merged_by_github_login TEXT,
  merged_at TIMESTAMPTZ NOT NULL,
  lifecycle_state TEXT NOT NULL DEFAULT 'active' CHECK (lifecycle_state IN ('active', 'archived', 'purged')),
  purged_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (canonical_repo_id, pr_number, head_sha)
);

CREATE TABLE IF NOT EXISTS public.pr_reports (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  canonical_pr_id UUID NOT NULL REFERENCES public.canonical_prs(id) ON DELETE CASCADE,
  version INTEGER NOT NULL CHECK (version >= 1),
  is_latest BOOLEAN NOT NULL DEFAULT false,
  supersedes_report_id UUID REFERENCES public.pr_reports(id) ON DELETE SET NULL,
  triggered_by_user_id TEXT REFERENCES public."user"(id) ON DELETE SET NULL,
  status TEXT NOT NULL CHECK (status IN ('queued', 'analyzing', 'delayed', 'completed', 'partial', 'failed')),
  overall_risk TEXT CHECK (overall_risk IN ('Low', 'Medium', 'High', 'Critical')),
  report_payload JSONB,
  partial_metadata JSONB,
  model_id TEXT,
  prompt_version TEXT,
  input_tokens INTEGER,
  output_tokens INTEGER,
  error_code TEXT,
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (canonical_pr_id, version)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_pr_reports_one_latest
  ON public.pr_reports (canonical_pr_id)
  WHERE is_latest = true;

CREATE TABLE IF NOT EXISTS public.user_report_access (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  canonical_pr_id UUID NOT NULL REFERENCES public.canonical_prs(id) ON DELETE CASCADE,
  last_accessed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (user_id, canonical_pr_id)
);

CREATE TABLE IF NOT EXISTS public.report_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  report_id UUID NOT NULL REFERENCES public.pr_reports(id) ON DELETE CASCADE,
  recipient_user_id TEXT NOT NULL REFERENCES public."user"(id) ON DELETE CASCADE,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sent', 'failed')),
  attempt_count INTEGER NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
  last_error_code TEXT,
  sent_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (report_id, recipient_user_id)
);

CREATE TABLE IF NOT EXISTS public.webhook_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  github_delivery_id TEXT NOT NULL UNIQUE,
  event_type TEXT NOT NULL,
  action TEXT,
  canonical_repo_id UUID REFERENCES public.github_repositories(id) ON DELETE SET NULL,
  canonical_pr_id UUID REFERENCES public.canonical_prs(id) ON DELETE SET NULL,
  outcome TEXT NOT NULL CHECK (outcome IN ('queued', 'duplicate', 'ignored_noop', 'tombstone_noop', 'lifecycle_processed', 'failed')),
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.audit_logs (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  actor_user_id TEXT REFERENCES public."user"(id) ON DELETE SET NULL,
  canonical_repo_id UUID REFERENCES public.github_repositories(id) ON DELETE SET NULL,
  action TEXT NOT NULL,
  resource_type TEXT NOT NULL,
  resource_id TEXT NOT NULL,
  metadata JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deletion_tombstones (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id_hash TEXT NOT NULL,
  deleted_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  purge_after TIMESTAMPTZ NOT NULL
);
