<p align="center">
  <img src="public/logo.png" alt="MergeSentinel Logo" width="180" />
</p>

# MergeSentinel

**Post-merge GitHub risk watchdog and stakeholder-facing release translator** for startup founders, engineering leads, and small/midsize teams shipping quickly without dedicated QA or release managers.

MergeSentinel ingests verified merged pull-request webhooks, analyzes diffs asynchronously with Amazon Bedrock for six high-signal risk categories, persists versioned reports in Supabase Postgres, and delivers threshold-gated, plain-English release briefs via Resend—all without noisy pre-merge PR comment clutter.

---

## Architecture Overview (Vercel + AWS + Supabase)

MergeSentinel uses a clean **Vercel + AWS split** backed by **Supabase Postgres**:

- **Vercel** hosts the Next.js App Router frontend and `/api/**` Route Handlers (managed via `vercel` CLI).
- **AWS** hosts asynchronous backend infrastructure only (managed via `aws` CLI): SQS analysis/email queues & DLQs, Lambda workers, DynamoDB circuit-breaker state, EventBridge scheduled retention & permission sync jobs, Amazon Bedrock inference, CloudWatch logs/metrics/alarms, and SNS operator alerts.
- **Supabase Postgres** stores Better Auth sessions, GitHub installations, canonical repositories, subscriptions, immutable PR report versions, delivery records, and append-only audit logs.

```mermaid
flowchart LR
    GH["GitHub App & Webhooks"] -->|POST /api/webhooks/github| VEC["Vercel: Next.js App & /api/**"]
    USR["Users / Stakeholders"] -->|HTTPS| VEC
    VEC <-->|Better Auth & App Data| SUPA["Supabase Postgres (RLS)"]
    VEC -->|Enqueue Validated Job| SQS_A["AWS SQS: Analysis Queue + DLQ"]
    SQS_A --> L_ANA["AWS Lambda: Analysis Worker"]
    L_ANA <-->|Circuit Breaker State| DDB["AWS DynamoDB"]
    L_ANA -->|Transient Diff Analysis| BR["Amazon Bedrock"]
    L_ANA -->|Persist Canonical Report| SUPA
    L_ANA -->|Enqueue Email Fan-out| SQS_E["AWS SQS: Email Queue + DLQ"]
    SQS_E --> L_EML["AWS Lambda: Email Worker"]
    L_EML -->|Release Briefs| RES["Resend"]
    L_EML -->|Update Delivery Status| SUPA
    EB["AWS EventBridge (6h Sync / Daily Cleanup)"] --> L_MNT["AWS Lambda: Sync & Retention"]
    L_MNT --> SUPA
    L_ANA & L_EML & L_MNT --> CW["CloudWatch Logs, Metrics & Alarms"]
    CW -->|DLQ / Breaker / Error Rate Alerts| SNS["AWS SNS -> OPERATOR_ALERT_EMAIL"]
```

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Runtime & Package Manager** | Bun (`bun`, `bunx`, `bun test`) |
| **Frontend & API** | Next.js App Router, React, TypeScript, Tailwind CSS, shadcn/ui, Lucide Icons, `next/font/google` |
| **Authentication** | Better Auth (GitHub OAuth + session management) |
| **Database & RLS** | Supabase Postgres (hosted dev/staging/prod, sequential SQL migrations, pgTAP in CI) |
| **Async Workers & Queues** | AWS Lambda, Amazon SQS (+ DLQs), Amazon EventBridge |
| **AI Inference** | Amazon Bedrock (`global.anthropic.claude-haiku-5-5` primary, `amazon.nova-lite-v1:0` fallback) + Zod schema validation |
| **Resilience & Telemetry** | Amazon DynamoDB (circuit breakers), Amazon CloudWatch, Amazon SNS |
| **Email Delivery** | Resend |
| **Deployment & CI/CD** | Vercel CLI (`vercel`), AWS CLI (`aws`), Supabase CLI (`supabase`), GitHub Actions |

---

## Directory Structure

```text
MergeSentinel/
├── .github/
│   ├── CODEOWNERS
│   ├── pull_request_template.md
│   ├── ISSUE_TEMPLATE/
│   └── workflows/
│       ├── ci.yml                 # Lint, tsc, bun test, supabase db lint/test db (pgTAP), build
│       ├── deploy-staging.yml
│       └── deploy-production.yml
├── aws/
│   ├── lambdas/
│   │   ├── analysis-worker/       # SQS -> GitHub diff -> Bedrock -> Supabase -> Email SQS
│   │   ├── email-worker/          # SQS -> Resend per-recipient delivery
│   │   ├── permission-sync/       # EventBridge 6h GitHub permission & repo sync
│   │   └── retention-cleanup/     # EventBridge active/archive/purge + audit cleanup
│   └── scripts/                   # AWS CLI provisioning & alarm setup scripts
├── src/
│   ├── app/
│   │   ├── (auth)/                # Sign-in and GitHub App setup (/setup/github)
│   │   ├── (dashboard)/           # Overview, Repositories, Reports, Activity, Settings
│   │   └── api/                   # Next.js Route Handlers (/api/**)
│   ├── components/                # shadcn/ui primitives & domain components (375px+ mobile-first)
│   └── lib/
│       ├── api/                   # withApiHandler, AppError, trace_id, Zod envelopes
│       ├── auth/                  # Better Auth config & fail-fast env validation
│       ├── aws/                   # SQS client, DynamoDB circuit breaker, CloudWatch metrics
│       ├── github/                # GitHub App JWT, installation tokens, HMAC verification
│       ├── analysis/              # Diff prioritization, XML prompt wrapping, Zod report schema
│       └── db/                    # Supabase server/browser clients & typed queries
├── supabase/
│   ├── config.toml
│   ├── migrations/                # Sequential, backward-compatible SQL migrations & RLS
│   └── tests/                     # pgTAP RLS & lifecycle tests (executed in CI)
├── tests/                         # Bun unit & integration tests
├── .env.example
├── LICENSE
├── README.md
├── package.json
└── tasklist.md
```

---

## Environment Variables Reference

All required variables are declared in [`.env.example`](.env.example). Application startup and integration modules **fail fast** if required secrets are missing—no dummy fallback credentials are permitted.

| Variable | Required | Default / Example | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | Yes | — | Hosted Supabase Postgres connection string |
| `NEXT_PUBLIC_SUPABASE_URL` | Yes | — | Hosted Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Yes | — | Supabase public anon key (subject to RLS) |
| `SUPABASE_SERVICE_ROLE_KEY` | Yes (Server/Lambda) | — | Server-only elevated key (never exposed to browser) |
| `BETTER_AUTH_SECRET` | Yes | — | Better Auth session signing secret |
| `BETTER_AUTH_URL` | Yes | `http://localhost:3000` | Base URL for Better Auth callbacks |
| `NEXT_PUBLIC_APP_URL` | Yes | `http://localhost:3000` | Public web origin |
| `GITHUB_APP_ID` | Yes | — | GitHub App numeric ID |
| `NEXT_PUBLIC_GITHUB_APP_SLUG` | Yes | — | GitHub App URL slug for `/setup/github` install flow |
| `GITHUB_APP_PRIVATE_KEY` | Yes | — | PEM private key for minting short-lived installation tokens |
| `GITHUB_WEBHOOK_SECRET` | Yes | — | HMAC-SHA256 secret for `X-Hub-Signature-256` |
| `GITHUB_CLIENT_ID` | Yes | — | GitHub App OAuth client ID for Better Auth |
| `GITHUB_CLIENT_SECRET` | Yes | — | GitHub App OAuth client secret for Better Auth |
| `ENCRYPTION_KEY` | Yes | — | 32-byte AES-256-GCM key for encrypting persisted OAuth tokens |
| `AWS_REGION` | Yes | `us-east-1` | Target AWS region for SQS, Lambda, DynamoDB, Bedrock, SNS |
| `BEDROCK_MODEL_ID` | Yes | `global.anthropic.claude-haiku-5-5` | Primary Amazon Bedrock model ID |
| `BEDROCK_FALLBACK_MODEL_ID` | Optional | `amazon.nova-lite-v1:0` | Fallback Amazon Bedrock model ID |
| `PROMPT_SCHEMA_VERSION` | Yes | `v1` | Version identifier for structured Bedrock JSON Zod schema |
| `AWS_SQS_ANALYSIS_QUEUE_URL` | Yes | — | SQS URL for merged PR analysis jobs |
| `AWS_SQS_EMAIL_QUEUE_URL` | Yes | — | SQS URL for independent Resend email delivery |
| `AWS_DYNAMODB_CIRCUIT_BREAKER_TABLE` | Yes | `mergesentinel-circuit-breakers-dev` | DynamoDB table for GitHub/Bedrock circuit-breaker state |
| `AWS_SNS_ALERTS_TOPIC_ARN` | Yes | — | SNS topic ARN for operator alerts |
| `RESEND_API_KEY` | Yes | — | Resend API key for stakeholder release emails |
| `RESEND_FROM_EMAIL` | Yes | — | Verified sender address in Resend |
| `OPERATOR_ALERT_EMAIL` | Yes | — | Destination email for CloudWatch/SNS operational alarms |
| `REPORT_ACTIVE_DAYS` | Yes | `30` | Days a canonical PR remains in `active` state |
| `REPORT_ARCHIVE_DAYS` | Yes | `90` | Days before archived evaluation |
| `REPORT_PURGE_INACTIVE_DAYS` | Yes | `90` | Inactivity days before permanent report purge (tombstone kept) |
| `AUDIT_LOG_RETENTION_DAYS` | Yes | `365` | Days before scheduled audit log purge |
| `PERMISSION_SYNC_INTERVAL_HOURS` | Yes | `6` | EventBridge schedule interval for permission sync |
| `MAX_DIFF_BYTES` | Yes | `524288` | Maximum diff byte budget per PR analysis |
| `MAX_INPUT_TOKENS_PER_PR` | Yes | `60000` | Maximum input token budget before `partial` truncation |
| `MAX_ANALYSES_PER_REPO_DAY` | Yes | `25` | Daily per-repo analysis cap (excess deferred as `delayed`) |
| `MAX_RERUNS_PER_PR` | Yes | `2` | Maximum manual reruns per canonical PR |
| `RERUN_COOLDOWN_MINUTES` | Yes | `15` | Cooldown window between manual reruns |
| `MAX_RERUNS_PER_USER_DAY` | Yes | `5` | Rolling 24-hour per-user manual rerun cap |

---

## API Endpoints (`/api/**`)

All application routes are Next.js App Router Route Handlers wrapped in `withApiHandler` with UUID `trace_id` headers/envelopes, Zod `safeParse` validation, and sanitized `UPPER_SNAKE_CASE` error codes.

| Method | Path | Auth | Contract |
| --- | --- | --- | --- |
| `ALL` | `/api/auth/[...all]` | Public / Session | Better Auth sign-in, OAuth callback, session, and re-auth endpoints |
| `POST` | `/api/webhooks/github` | HMAC-SHA256 | Verify `X-Hub-Signature-256`, deduplicate `X-GitHub-Delivery`, persist idempotency + enqueue SQS -> `202` (or `503` on failure; `200` no-op for unhandled verified events) |
| `POST` | `/api/installations/sync` | Better Auth | Verify caller's installation ownership via `GET /user/installations` and sync eligible repos |
| `GET` | `/api/repos` | Better Auth | List repositories where caller has admin/maintainer access with subscription state |
| `PATCH` | `/api/repos/[repoId]/subscription` | Better Auth | Update monitoring toggle, `email_enabled`, `min_risk_level`, and active-user recipients |
| `GET` | `/api/reports` | Better Auth | Filter accessible reports (repo, date, risk, status, PR search) with `(created_at DESC, id DESC)` keyset pagination |
| `GET` | `/api/reports/[reportId]` | Better Auth | Fetch immutable report version; transactionally updates caller's canonical PR `last_accessed_at` |
| `POST` | `/api/reports/[reportId]/rerun` | Better Auth | Live GitHub admin/maintainer check, enforce rerun quotas/cooldown, enqueue version `n+1` -> `202` |
| `GET` | `/api/audit-logs` | Better Auth | Caller-scoped append-only activity log with keyset pagination |
| `GET/PATCH/DELETE` | `/api/account` | Better Auth | Read/update profile; `DELETE` requires fresh re-auth + `DELETE MY ACCOUNT` confirmation |

---

## Local Setup

> **Zero Local Docker:** MergeSentinel connects directly to a dedicated hosted Supabase dev project via `.env.local`. Never run `docker` or `supabase start` locally.

1. **Install dependencies with Bun:**
   ```bash
   bun install
   ```
2. **Configure `.env.local`:**
   Populate all required keys in `.env.local` (Supabase dev project, Better Auth, GitHub App credentials, `ENCRYPTION_KEY`, AWS queues/tables, Bedrock, Resend).
3. **Push database migrations to hosted Supabase dev:**
   ```bash
   bunx supabase link --project-ref <dev-project-ref>
   bunx supabase db push
   ```
4. **Run the development server:**
   ```bash
   bun run dev
   ```

---

## Testing

- **Unit & Integration Tests (Bun Test):**
  ```bash
  bun test
  ```
- **Typecheck & Lint & Production Build:**
  ```bash
  bunx tsc --noEmit
  bun run lint
  bun run build
  ```
- **Database Lint & pgTAP RLS Tests (GitHub Actions CI only):**
  Container-based `supabase db lint` and `supabase test db` run automatically in `.github/workflows/ci.yml` on pull requests and pushes.

---

## Deployment Guide

1. **Supabase Schema Migrations (Hosted Stage/Prod):**
   ```bash
   bunx supabase db push
   ```
2. **AWS Async Infrastructure (SQS/DLQ, DynamoDB, Lambda, EventBridge, CloudWatch, SNS):**
   Provision and deploy workers via the scripts in `aws/scripts/` using the authenticated `aws` CLI.
3. **Vercel Frontend & `/api/**` Route Handlers:**
   ```bash
   vercel env pull
   vercel --prod
   ```
   Rollback any Vercel release via `vercel rollback` (all SQL migrations remain backward-compatible expand/contract changes).

---

## License

MIT — see [LICENSE](LICENSE).
