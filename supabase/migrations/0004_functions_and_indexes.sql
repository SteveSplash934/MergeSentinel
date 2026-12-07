-- 0004_functions_and_indexes.sql
-- Supporting indexes and transactional helpers for monotonic latest pointer, access tracking, and purge tombstones.

CREATE INDEX IF NOT EXISTS idx_user_github_installations_user ON public.user_github_installations (user_id);
CREATE INDEX IF NOT EXISTS idx_github_repositories_install ON public.github_repositories (installation_id);
CREATE INDEX IF NOT EXISTS idx_user_repo_subs_repo_active ON public.user_repo_subscriptions (canonical_repo_id) WHERE enabled = true AND status = 'active';
CREATE INDEX IF NOT EXISTS idx_canonical_prs_repo_lifecycle ON public.canonical_prs (canonical_repo_id, lifecycle_state);
CREATE INDEX IF NOT EXISTS idx_pr_reports_pagination ON public.pr_reports (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_pr_reports_canonical_version ON public.pr_reports (canonical_pr_id, version DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_pagination ON public.audit_logs (created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_audit_logs_repo ON public.audit_logs (canonical_repo_id, created_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS idx_report_deliveries_report ON public.report_deliveries (report_id);
CREATE INDEX IF NOT EXISTS idx_user_report_access_pr ON public.user_report_access (canonical_pr_id, last_accessed_at DESC);

-- Monotonic latest-report completion (ADR-024)
-- Only moves is_latest=true to p_report_id if its version is strictly greater than any current latest version.
CREATE OR REPLACE FUNCTION public.commit_report_completion(
  p_report_id UUID,
  p_status TEXT,
  p_overall_risk TEXT,
  p_report_payload JSONB,
  p_partial_metadata JSONB,
  p_model_id TEXT,
  p_prompt_version TEXT,
  p_input_tokens INTEGER,
  p_output_tokens INTEGER,
  p_error_code TEXT
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_canonical_pr_id UUID;
  v_version INTEGER;
  v_current_latest_version INTEGER;
  v_became_latest BOOLEAN := false;
BEGIN
  SELECT canonical_pr_id, version
    INTO v_canonical_pr_id, v_version
  FROM public.pr_reports
  WHERE id = p_report_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'pr_reports row % not found', p_report_id;
  END IF;

  -- Lock canonical PR row to serialize latest-pointer updates
  PERFORM 1 FROM public.canonical_prs WHERE id = v_canonical_pr_id FOR UPDATE;

  SELECT version INTO v_current_latest_version
  FROM public.pr_reports
  WHERE canonical_pr_id = v_canonical_pr_id
    AND is_latest = true
  LIMIT 1;

  IF p_status IN ('completed', 'partial', 'failed') THEN
    IF v_current_latest_version IS NULL OR v_version > v_current_latest_version THEN
      UPDATE public.pr_reports
      SET is_latest = false
      WHERE canonical_pr_id = v_canonical_pr_id
        AND is_latest = true
        AND id <> p_report_id;

      v_became_latest := true;
    END IF;
  END IF;

  UPDATE public.pr_reports
  SET status = p_status,
      overall_risk = p_overall_risk,
      report_payload = p_report_payload,
      partial_metadata = p_partial_metadata,
      model_id = p_model_id,
      prompt_version = p_prompt_version,
      input_tokens = p_input_tokens,
      output_tokens = p_output_tokens,
      error_code = p_error_code,
      completed_at = CASE WHEN p_status IN ('completed', 'partial', 'failed') THEN now() ELSE completed_at END,
      is_latest = CASE WHEN v_became_latest THEN true ELSE is_latest END
  WHERE id = p_report_id;

  RETURN v_became_latest;
END;
$$;

-- Touch canonical PR access link on report view (ADR-023)
CREATE OR REPLACE FUNCTION public.touch_report_access(
  p_user_id TEXT,
  p_canonical_pr_id UUID
)
RETURNS VOID
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
  INSERT INTO public.user_report_access (user_id, canonical_pr_id, last_accessed_at)
  VALUES (p_user_id, p_canonical_pr_id, now())
  ON CONFLICT (user_id, canonical_pr_id)
  DO UPDATE SET last_accessed_at = now();
$$;

-- Purge canonical PR reports/deliveries/access while leaving scrubbed tombstone (ADR-026)
CREATE OR REPLACE FUNCTION public.purge_canonical_pr(
  p_canonical_pr_id UUID
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  DELETE FROM public.report_deliveries rd
  USING public.pr_reports pr
  WHERE rd.report_id = pr.id
    AND pr.canonical_pr_id = p_canonical_pr_id;

  DELETE FROM public.pr_reports
  WHERE canonical_pr_id = p_canonical_pr_id;

  DELETE FROM public.user_report_access
  WHERE canonical_pr_id = p_canonical_pr_id;

  UPDATE public.canonical_prs
  SET title = '[purged]',
      html_url = 'https://github.com',
      author_github_login = 'purged',
      merged_by_github_login = NULL,
      lifecycle_state = 'purged',
      purged_at = now()
  WHERE id = p_canonical_pr_id;
END;
$$;
