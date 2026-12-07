## Purpose
<!-- Summarize the goal and linked issue/ADR -->

## Behavior Change
- [ ] Application UI / API
- [ ] Async Worker / AWS Infrastructure
- [ ] Database Migration / RLS Policy

## Test Evidence
- [ ] `bunx tsc --noEmit`
- [ ] `bun run lint`
- [ ] `bun test`
- [ ] `bun run build`

## Migration & Rollback Notes
- Backward-compatible expand/contract migration? (Y/N/NA)
- Rollback impact:

## Security & Privacy Impact
- [ ] Verified zero raw secrets, diffs, or PII in logs/alerts
- [ ] Verified Zod runtime validation & `withApiHandler` envelope
