# MergeSentinel v1 — Execution Tasklist (< 30-Minute Build Plan)

> **Execution Rules:**
> - **Toolchain:** Use `bun`, `bun install`, `bun add`, `bunx`, `bun test` ONLY (`bun.cmd` on Windows PowerShell if execution policy blocks `bun.ps1`). Never use `npm`, `npx`, `yarn`, `pnpm`, `vitest`, or `jest`.
> - **Hosted Services Only:** Connect to hosted Supabase dev via `.env.local` (`bunx supabase db push`). Never run `docker` or `supabase start` locally. Container `supabase db lint` / `supabase test db` run in `.github/workflows/ci.yml` only.
> - **Per-Task Git Loop:** `git checkout -b feat/<slug> dev` -> implement & verify (`bunx tsc --noEmit`, `bun test`, `bun run build`) -> `git add -A && git commit -m "<type>: <summary>"` -> `git checkout dev && git merge --no-ff feat/<slug>` -> `git push origin dev` -> `git branch -d feat/<slug>`. Only `main` and `dev` exist on `origin`.
> - **Fail-Fast Env:** Never use dummy credential fallbacks (`local-client-id`, etc.). Throw an explicit configuration error if required env vars are missing.
> - **2-Strike Rule:** Halt immediately and report exact errors if any command or typecheck fails twice.

---

## Stage 0 — Scaffold, Config & UI Theme Foundation

- [x] **Task 0.1 (`feat/app-scaffold`):** Initialize Next.js App Router + TypeScript + Tailwind v4 project with `bun`, install core packages (`better-auth`, `@supabase/supabase-js`, `zod`, `lucide-react`, `@aws-sdk/client-sqs`, `@aws-sdk/client-dynamodb`, `@aws-sdk/client-bedrock-runtime`, `@aws-sdk/client-cloudwatch`, `resend`), initialize shadcn/ui, and apply the locked theme preset (`bunx shadcn@latest add https://tweakcn.com/r/themes/cmxcnxu35000204jgf3fd24oe`).
  - **Files:** `package.json`, `tsconfig.json`, `next.config.ts`, `components.json`, `src/app/globals.css`, `src/app/layout.tsx` (Google Fonts via `next/font/google`), `src/lib/env.ts` (strict fail-fast Zod env loader).
  - **Checks:** `bunx tsc --noEmit`, `bun run build`.
- [x] **Task 0.2 (`feat/api-envelope`):** Implement centralized API handler wrapper `withApiHandler`, UUIDv4 `trace_id` propagation (`X-Trace-Id`), typed `AppError` & stable `UPPER_SNAKE_CASE` error codes, Zod `safeParse` 422 mapping, safe JSON parsing (400), sanitized structured logging (ADR-018), and outbound `AbortSignal` timeout helper.
  - **Files:** `src/lib/api/errors.ts`, `src/lib/api/handler.ts`, `src/lib/api/logger.ts`, `src/lib/api/http.ts`, `tests/api-handler.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/api-handler.test.ts`.

---

## Stage 1 — Supabase Schema, Sequential Migrations & pgTAP RLS Tests (ADR-003, ADR-023..026, ADR-035)

- [x] **Task 1.1 (`feat/db-schema-migrations`):** Initialize Supabase config (`supabase/config.toml`) and author sequential SQL migrations (`0001_better_auth.sql`, `0002_core_tables.sql`, `0003_rls_policies.sql`, `0004_functions_and_indexes.sql`) covering:
  - Better Auth tables (`user`, `session`, `account`, `verification`),
  - `github_installations`, `user_github_installations`, `github_repositories`,
  - `user_repo_subscriptions`, `subscription_recipients (ON DELETE CASCADE)`,
  - `canonical_prs` (unique `(canonical_repo_id, pr_number, head_sha)`, `lifecycle_state`),
  - `pr_reports` (unique `(canonical_pr_id, version)`, `supersedes_report_id`, partial unique index `WHERE is_latest = true`, monotonic latest-pointer RPC),
  - `user_report_access` (`last_accessed_at` per canonical PR), `report_deliveries`, `webhook_deliveries`, `audit_logs`, `deletion_tombstones`,
  - Strict RLS policies revoking default `anon`/`authenticated` access and enforcing active subscriber, historical unsubscribed viewer, and `service_role` boundaries.
  - **Commands:** `bunx supabase link` (if not linked) and `bunx supabase db push`.
  - **Files:** `supabase/config.toml`, `supabase/migrations/0001_better_auth.sql`..`0004_functions_and_indexes.sql`, `src/lib/db/client.ts`, `src/lib/db/types.ts`.
  - **Checks:** `bunx supabase db push` succeeds against hosted dev; `bunx tsc --noEmit`.
- [x] **Task 1.2 (`feat/pgtap-rls-tests`):** Author comprehensive pgTAP SQL tests verifying allowed and denied (zero-row/rejected) paths across every table under `anon`, `authenticated` (active subscriber, unsubscribed historical viewer, unrelated user), and `service_role` across `active`, `archived`, and `purged` states, plus monotonic `is_latest` and tombstone idempotency. (Executed in CI via `supabase test db`.)
  - **Files:** `supabase/tests/rls_and_lifecycle.test.sql`.
  - **Checks:** SQL syntax/migration review and `bunx tsc --noEmit`.

---

## Stage 2 — Better Auth, AES-256-GCM Token Crypto & GitHub App Integration (ADR-001, ADR-008, ADR-010)

- [x] **Task 2.1 (`feat/better-auth-crypto`):** Configure Better Auth with Postgres adapter (`DATABASE_URL`), GitHub OAuth provider (`GITHUB_CLIENT_ID`/`GITHUB_CLIENT_SECRET`, fail-fast if missing), session helpers, fresh re-authentication verification, and AES-256-GCM encryption/decryption module (`ENCRYPTION_KEY`) for any persisted OAuth tokens.
  - **Files:** `src/lib/crypto/aes.ts`, `src/lib/auth/better-auth.ts`, `src/lib/auth/session.ts`, `src/app/api/auth/[...all]/route.ts`, `tests/crypto.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/crypto.test.ts`.
- [x] **Task 2.2 (`feat/github-app-sync`):** Implement GitHub App JWT minting (`GITHUB_APP_ID`, `GITHUB_APP_PRIVATE_KEY`), on-demand short-lived installation token minting, HMAC-SHA256 webhook signature verification (`crypto.timingSafeEqual`), installation ownership verification via `GET /user/installations`, repo admin/maintainer permission checks, `/setup/github` callback page, and `POST /api/installations/sync`.
  - **Files:** `src/lib/github/app-auth.ts`, `src/lib/github/webhook-verify.ts`, `src/lib/github/client.ts`, `src/lib/github/sync-service.ts`, `src/app/setup/github/page.tsx`, `src/app/api/installations/sync/route.ts`, `tests/github-verify.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/github-verify.test.ts`, `bun run build`.

---

## Stage 3 — Webhook Ingestion, AWS Async Infrastructure & Bedrock Analysis Worker (ADR-002, ADR-005, ADR-012, ADR-017, ADR-020, ADR-027..029)

- [x] **Task 3.1 (`feat/aws-infra-cli`):** Provision AWS async resources via `aws` CLI script (idempotent): SQS analysis queue + DLQ, SQS email queue + DLQ, DynamoDB `mergesentinel-circuit-breakers-<stage>` table, SNS alerts topic (`OPERATOR_ALERT_EMAIL`), and least-privilege IAM roles/policies for Lambda + Bedrock (`InvokeModel` on primary/fallback models). Sync generated URLs/ARNs to `.env.local` and Vercel env.
  - **Files:** `aws/scripts/provision-infra.ps1`, `aws/scripts/iam-policies.json`, `src/lib/aws/sqs.ts`, `src/lib/aws/circuit-breaker.ts`, `src/lib/aws/metrics.ts`, `tests/circuit-breaker.test.ts`.
  - **Checks:** `aws sqs list-queues`, `aws dynamodb describe-table`, `bun test tests/circuit-breaker.test.ts`, `bunx tsc --noEmit`.
- [x] **Task 3.2 (`feat/webhook-ingestion`):** Implement `POST /api/webhooks/github` reading raw bytes for HMAC-SHA256 verification (401 on invalid), event allowlist (`pull_request` `closed`+`merged=true`, `installation`, `installation_repositories`, `member`, `team`, `repository`; `200` no-op for other verified events), `X-GitHub-Delivery` + `(github_repo_id, pr_number, head_sha)` idempotency + purged tombstone check, durable DB write + SQS enqueue before `202` (`503` on failure), and reactive permission/installation deactivation handlers.
  - **Files:** `src/app/api/webhooks/github/route.ts`, `src/lib/github/webhook-handlers.ts`, `tests/webhook.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/webhook.test.ts`.
- [x] **Task 3.3 (`feat/bedrock-analysis-worker`):** Implement diff filtering/prioritization (`MAX_DIFF_BYTES`, `MAX_INPUT_TOKENS_PER_PR`), XML-delimited prompt-injection defense, versioned Zod output schema (`PROMPT_SCHEMA_VERSION`, 6 categories, 4 severities, `uncertain` flag, zero raw code excerpts, valid diff path/line validation), daily repo cap (`MAX_ANALYSES_PER_REPO_DAY=25` -> `delayed` backoff), monotonic `is_latest` commit + `user_report_access` fan-out, and AWS Lambda analysis worker (`aws/lambdas/analysis-worker/index.ts`) deployed via `aws lambda`.
  - **Files:** `src/lib/analysis/diff-filter.ts`, `src/lib/analysis/prompt.ts`, `src/lib/analysis/schema.ts`, `src/lib/analysis/bedrock-client.ts`, `aws/lambdas/analysis-worker/index.ts`, `tests/analysis-schema.test.ts`, `tests/diff-filter.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/analysis-schema.test.ts tests/diff-filter.test.ts`.

---

## Stage 4 — REST APIs & Mobile-First Dashboard UI (ADR-013..016, ADR-019, ADR-021..023)

- [x] **Task 4.1 (`feat/rest-apis`):** Implement remaining `/api/**` Route Handlers with `withApiHandler`, Zod validation, keyset pagination `(created_at DESC, id DESC)`, live GitHub admin/maintainer permission checks, rerun quotas (`MAX_RERUNS_PER_PR=2`, `RERUN_COOLDOWN_MINUTES=15`, `MAX_RERUNS_PER_USER_DAY=5`), canonical access link `last_accessed_at` updates, and re-authenticated account deletion cascade (`DELETE MY ACCOUNT`):
  - `GET /api/repos`, `PATCH /api/repos/[repoId]/subscription`
  - `GET /api/reports`, `GET /api/reports/[reportId]`, `POST /api/reports/[reportId]/rerun`
  - `GET /api/audit-logs`, `GET/PATCH/DELETE /api/account`
  - **Files:** `src/app/api/repos/route.ts`, `src/app/api/repos/[repoId]/subscription/route.ts`, `src/app/api/reports/route.ts`, `src/app/api/reports/[reportId]/route.ts`, `src/app/api/reports/[reportId]/rerun/route.ts`, `src/app/api/audit-logs/route.ts`, `src/app/api/account/route.ts`, `tests/api-contracts.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/api-contracts.test.ts`, `bun run build`.
- [x] **Task 4.2 (`feat/dashboard-shell-overview`):** Build authentication UI (`/sign-in`) and responsive dashboard layout shell using semantic tokens (`bg-background`, `text-foreground`, `bg-card`, `border-border`, `text-muted-foreground`, `bg-primary`), desktop sidebar + mobile `Sheet` drawer (`< md`), >= 44px touch targets, and the **Overview** page (30-day metrics, high-risk alerts, delayed/failed analysis & email warnings).
  - **Files:** `src/app/(auth)/sign-in/page.tsx`, `src/components/layout/app-shell.tsx`, `src/components/layout/mobile-nav-sheet.tsx`, `src/app/(dashboard)/page.tsx`.
  - **Checks:** `bunx tsc --noEmit`, `bun run build`, verify at `375px` viewport (no horizontal overflow, working drawer).
- [ ] **Task 4.3 (`feat/dashboard-repos-reports`):** Build **Repositories** (sync button, monitoring toggle, email enablement, `min_risk_level`, registered-user recipient selector), **Reports** (URL-synced `flex-col sm:flex-row` filters, keyset pagination, `partial` badges), and **Report Detail** (6 risk categories, severity badges, `uncertain` markers, stakeholder release notes, immutable version switcher with `Latest` badge, admin-gated Rerun button, delivery status table, `break-all` paths/SHAs/trace IDs).
  - **Files:** `src/app/(dashboard)/repositories/page.tsx`, `src/app/(dashboard)/reports/page.tsx`, `src/app/(dashboard)/reports/[reportId]/page.tsx`, `src/components/reports/*.tsx`, `src/components/repos/*.tsx`.
  - **Checks:** `bunx tsc --noEmit`, `bun run build`, verify at `375px` viewport.
- [ ] **Task 4.4 (`feat/dashboard-activity-settings`):** Build **Activity / Audit Log** (scoped events, keyset pagination) and **Account Settings** (connected GitHub installations, disconnect, fresh re-auth + `DELETE MY ACCOUNT` confirmation modal).
  - **Files:** `src/app/(dashboard)/activity/page.tsx`, `src/app/(dashboard)/settings/page.tsx`.
  - **Checks:** `bunx tsc --noEmit`, `bun run build`, verify at `375px` viewport.

---

## Stage 5 — Decoupled Email Fan-out via Resend (ADR-005, ADR-009, ADR-015, ADR-017)

- [ ] **Task 5.1 (`feat/email-worker-resend`):** Implement SQS email fan-out producer (triggered only after report commit, targeting merge-time active subscriptions meeting `email_enabled` and `Low < Medium < High < Critical` threshold), sanitized Resend HTML/text release-brief template (zero raw code excerpts), and AWS Lambda email worker tracking per-recipient `pending|sent|failed` in `report_deliveries` with bounded retries (never rerunning analysis).
  - **Files:** `src/lib/email/template.ts`, `src/lib/email/resend-client.ts`, `aws/lambdas/email-worker/index.ts`, `tests/email-threshold.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/email-threshold.test.ts`, deploy Lambda via `aws lambda`.

---

## Stage 6 — EventBridge Jobs, CloudWatch/SNS Alarms & GitHub CI/CD (ADR-007, ADR-008, ADR-025, ADR-032, ADR-034)

- [ ] **Task 6.1 (`feat/eventbridge-alarms`):** Implement and deploy EventBridge-scheduled Lambdas (`permission-sync` every `PERMISSION_SYNC_INTERVAL_HOURS=6`; `retention-cleanup` daily for `REPORT_ACTIVE_DAYS=30`, `REPORT_ARCHIVE_DAYS=90`, `REPORT_PURGE_INACTIVE_DAYS=90` with scrubbed canonical tombstone, `AUDIT_LOG_RETENTION_DAYS=365`), plus CloudWatch Alarms -> SNS (`DLQ > 0`, circuit breaker `OPEN`, scheduled job failure, worker error rate > 5% / 15m) and CloudWatch Logs Data Protection masking.
  - **Files:** `aws/lambdas/permission-sync/index.ts`, `aws/lambdas/retention-cleanup/index.ts`, `aws/scripts/deploy-workers-and-alarms.ps1`, `tests/retention.test.ts`.
  - **Checks:** `bunx tsc --noEmit`, `bun test tests/retention.test.ts`, verify alarms in AWS CLI.
- [ ] **Task 6.2 (`feat/github-governance-ci`):** Create `.github/CODEOWNERS`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/{bug_report,feature_request}.md`, and GitHub Actions workflows (`.github/workflows/ci.yml` running ESLint, `tsc --noEmit`, `bun test`, container-based `supabase db lint`, `supabase test db` pgTAP, migration sequence validation, and `next build`; plus `deploy-staging.yml` and `deploy-production.yml`).
  - **Files:** `.github/CODEOWNERS`, `.github/pull_request_template.md`, `.github/ISSUE_TEMPLATE/bug_report.md`, `.github/ISSUE_TEMPLATE/feature_request.md`, `.github/workflows/ci.yml`, `.github/workflows/deploy-staging.yml`, `.github/workflows/deploy-production.yml`.
  - **Checks:** Validate YAML/migration check scripts and `bun run build`.

---

## Stage 7 — Deployment, Metadata & End-to-End Verification (ADR-030, ADR-031, ADR-033, ADR-035)

- [ ] **Task 7.1 (`feat/vercel-deploy-verify`):** Deploy Next.js frontend and `/api/**` Route Handlers via `vercel` CLI (`vercel env` sync + `vercel --prod`), update GitHub repo description, live Vercel About URL, and topics via `gh repo edit`, verify mobile 375px + desktop UI flows against live URL, merge `dev` -> `main` at release gate, and push `main` + `dev` only.
  - **Commands:** `vercel deploy --prod`, `gh repo edit --description ... --homepage ... --add-topic ...`, `git checkout main && git merge --no-ff dev && git push origin main`.
  - **Checks:** Live `/api/auth`, `/`, `/repositories`, `/reports`, `/activity`, `/settings` verified; GitHub webhook -> SQS -> Bedrock -> Supabase -> Dashboard -> Resend flow validated.
