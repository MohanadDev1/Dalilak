# Dalilak — Production Cutover, Rehearsal & Rollback Runbook (WP10)

> **Golden Rule:** Never execute production data dumps, schema writes, DNS changes, or traffic switches without explicit project owner authorization and a passed staging dry-run rehearsal. Keep the original Supabase + Vercel production stack completely intact in standby throughout the rollback observation window.

---

## 1. Mandatory Pre-Cutover Prerequisites (Must All Be Green Before T-0)

1. **WP09 Full Regression Gate Passed:** Zero `@supabase/*` dependencies in `migration/laravel-backend`, all Laravel PHPUnit/Pest tests, Next.js unit tests, `npm run verify`, Playwright E2E (desktop/mobile AR/EN + staging write-path), security tests, and performance benchmarks passed.
2. **Production Target Infrastructure Provisioned & Hardened:**
   - Independent Laravel 13 runtime (PHP 8.4 FPM + Nginx/Caddy TLS, Supervisor queue workers, Laravel Scheduler cron `* * * * * php artisan schedule:run`, Laravel Reverb `wss://` server).
   - Dedicated PostgreSQL 17 instance (`pgcrypto`, `pg_trgm` enabled, automated daily encrypted backups + WAL/PITR enabled).
   - Dedicated Redis 7.4 (or Valkey 8) with password authentication & private network binding.
   - Separated Public (`public_media`) and Private (`private_vault`, Block Public Access ON) S3-compatible object storage (or encrypted non-webroot volume) with TLS and access logs.
   - All production secrets set outside Git (`APP_KEY`, `DB_PASSWORD`, `REDIS_PASSWORD`, `BFF_SESSION_COOKIE_SECRET`, `OTP_HASH_SECRET`, `CRON_SECRET`, `REVERB_APP_KEY`/`SECRET`, `AI_API_KEY`, SMTP/Resend credentials, `SENTRY_DSN`).
3. **Authorized Source Access Ready:**
   - Direct read-only PostgreSQL connection string (`SUPABASE_DIRECT_DB_URL` — session mode, NOT transaction pooler) and Supabase Service Role / S3 storage export credentials held strictly in an ephemeral encrypted ops environment (never committed to repo).
   - Encryption keypair (`age` or GPG / AES-256-GCM passphrase) stored in owner's password manager.

---

## 2. Encrypted Backup & Isolated Restore Verification (Pre-Rehearsal & Pre-Cutover)

1. **Create Encrypted PostgreSQL Backup (Outside Repo, e.g. Secure Ops Host):**
   - Run `pg_dump --format=custom --no-owner --no-privileges --schema=public --schema=auth --file=dalilak_pre_cutover.dump "$SUPABASE_DIRECT_DB_URL"` (read-only snapshot; zero writes to Supabase).
   - Capture source row counts & deterministic table checksums into `source_manifest.json` (metadata only, zero PII).
   - Encrypt dump immediately: `age -r <OWNER_PUBLIC_KEY> -o dalilak_pre_cutover.dump.age dalilak_pre_cutover.dump` (or `openssl enc -aes-256-cbc -pbkdf2 -iter 600000`) and securely shred unencrypted temp dump.
2. **Create Encrypted Storage Backup:**
   - Mirror all 8 buckets (`avatars`, `service-images`, `portfolio`, `provider-documents`, `payment-receipts`, `request-deliveries`, `provider-identity-documents`, `dispute-evidence`) into encrypted staging archive with per-object SHA-256 manifest.
3. **Verify Isolated Restore Capability:**
   - Decrypt dump into an isolated ephemeral PostgreSQL 17 container (`postgres:17-alpine`).
   - Run `pg_restore` and verify zero fatal errors, intact row counts across `auth.users` + all 41 `public.*` tables, and bcrypt hash prefix audit (`SELECT left(encrypted_password, 4), count(*) FROM auth.users GROUP BY 1`) + non-email OAuth identity audit (`SELECT provider, count(*) FROM auth.identities GROUP BY 1`).

---

## 3. Staging Dry-Run Rehearsal (Mandatory Gate)

Execute the exact cutover procedure against a staging Laravel + PG 17 + Staging Next.js environment using a sanitized/isolated clone of the encrypted backup:
1. Run `php artisan migrate --force` on clean staging PostgreSQL 17.
2. Run idempotent WP10 data import script:
   - Map `auth.users` → `public.users` preserving exact UUID `id`, lowercase `email`, bcrypt `password`, `email_verified_at`, `banned_until`, `last_sign_in_at`, timestamps.
   - Import all 41 `public.*` tables in topological FK order with triggers temporarily reconciled safely (keeping audit immutability active post-load).
   - Advance all 3 sequences (`dispute_case_number_seq`, `safety_report_number_seq`, `trust_violation_code_seq`) to `MAX(parsed_number) + 1`.
3. Run WP10 8-bucket storage sync tool & verify 100% object count + byte size + SHA-256 parity.
4. Run idempotent public URL rewrite SQL for `profiles.avatar_url`, `services.image_urls`, `portfolio_items.image_url` (`https://<old-ref>.supabase.co/storage/v1/object/public/<bucket>/...` → `https://<new-public-media-origin>/<bucket>/...`). Verify `0` remaining `*.supabase.co` URLs.
5. Run automated reconciliation script (`T-MIG-01..05`) + staging Playwright smoke + test login with existing account bcrypt password + private bucket anonymous denial check + Reverb live chat check.
6. Rehearse rollback procedure and measure exact rollback duration (target: **< 15 minutes**).

---

## 4. Production Cutover Sequence (Zero-Data-Loss Window)

Target maintenance window: **30–60 minutes** during low-traffic hours (e.g., 02:00–03:00 Asia/Aden, 23:00–00:00 UTC).

| Step | Time | Action | Verification / Gate |
|---|---|---|---|
| **T-24h** | Pre-sync | Run initial bulk storage copy of all 8 buckets to target `public_media` & `private_vault` disks (online, zero impact). | Object manifest baseline recorded. |
| **T-15m** | Announce | Enable announcement banner via `/admin/settings` warning of scheduled maintenance; verify standby team & rollback readiness. | Banner visible on `/ar` & `/en`. |
| **T-0** | **Writer Freeze** | Enable `maintenanceMode = true` in `/admin/settings` (blocking all customer/provider writes); pause all 4 Vercel Crons (or temporarily set maintenance guard). Confirm 0 active write queries on Supabase PG (`pg_stat_activity`). | Public site displays maintenance notice; 0 new writes in 60s. |
| **T+5m** | Final Backup & Delta Sync | 1. Take final encrypted `pg_dump` snapshot of Supabase.<br>2. Run final incremental storage delta sync across all 8 buckets.<br>3. Import final PostgreSQL data into production Laravel PG 17, advance sequences (`DSP`/`RPT`/`TVL`), rewrite public media URLs. | 100% row-count & SHA-256 table/object checksum match; 0 remaining `*.supabase.co` URLs. |
| **T+20m** | Dark Verification | Against dark Laravel + Next.js preview URL (before public traffic switch):<br>- Verify `GET /api/v1/health/ready` = 200<br>- Verify `/ar` & `/en` homepage, search, service & provider pages<br>- Verify existing test account login (bcrypt hash)<br>- Verify all 5 private buckets return 401/403 unauthenticated<br>- Verify audited KYC preview writes `document_previewed` log<br>- Verify Reverb order chat WebSocket auth & message delivery | All dark checks green; if ANY check fails → **ABORT** (disable maintenance mode on Supabase production, zero user impact). |
| **T+30m** | **Traffic Cutover** | 1. Deploy/promote Next.js `migration/laravel-backend` build pointing to production Laravel API + Reverb + public media origin.<br>2. Enable Laravel Scheduler (`schedule:run`) & Supervisor queue/Reverb workers.<br>3. Disable `maintenanceMode = false` on Laravel `/admin/settings`.<br>4. Keep original Supabase project **strictly intact & read-only** (do NOT delete data or project!). | Live production serving from Laravel; zero 5xx errors in Sentry/logs. |
| **T+40m** | Post-Cutover Smoke | Execute read-only Playwright smoke suite (`security`, `accessibility-responsive`, `provider-discovery`, `service-details`, `admin-access`) + verify live OTP email delivery (SMTP/Resend), OpenRouter AI chat, and search p95 latency. | All smoke checks pass; error rate < 0.1%. |
| **T+40m → T+72h** | Observation Window | Monitor Sentry, HTTP 4xx/5xx, PostgreSQL slow queries/locks, Redis memory, queue depth/failed jobs, Reverb connections, and all 4 scheduled job executions. | 72 hours clean stability before owner authorizes Supabase decommission. |

---

## 5. Fast Rollback Procedure (< 15 Minutes)

Trigger rollback immediately upon any **P0 incident**: authentication/session failure, data corruption, broken payment gate, private storage exposure, sustained 5xx > 2%, or critical order/dispute workflow failure.

1. **Freeze New Writes on Laravel:** Set `maintenanceMode = true` in Laravel `/admin/settings` (or return 503 via reverse proxy) to prevent split-brain writes.
2. **Stop Laravel Scheduler & Queues:** `supervisorctl stop dalilak-worker:*` and pause cron `schedule:run`.
3. **Restore Previous Production Frontend:** In Vercel → Deployments → promote the last verified pre-cutover `main` (`b023525` or latest pre-cutover commit) deployment to Production (instant atomic switch back to Supabase).
4. **Re-enable Supabase Production:** Disable `maintenanceMode = false` on Supabase `/admin/settings` and re-enable Vercel Crons.
5. **Reconcile Delta (if cutover was live > 0 minutes):** Export any post-cutover rows written during the brief Laravel window from Laravel PG 17 for audited reconciliation before re-attempting cutover.
6. **Verify Rollback:** Run read-only Playwright smoke checks on live URL; confirm Sentry error rate returns to baseline.

---

## 6. Incident Response & Decommissioning Policy

- **Severity Matrix:**
  - **SEV-1 (Security / Data Exposure / Auth Outage):** Immediate rollback (Section 5), rotate any suspect secrets, preserve logs/audit trail, notify project owner immediately.
  - **SEV-2 (Single Non-Critical Feature Degraded, e.g., AI or Reverb Reconnect):** Mitigate forward (graceful fallback / worker restart); do not roll back if data integrity is unaffected.
  - **SEV-3 (UI/Latency/Minor Bug):** Fix forward on branch with targeted tests.
- **Supabase Decommission Rule:** Original Supabase project and encrypted pre-cutover backups remain preserved for at least **14–30 days** post-cutover and may ONLY be deleted with explicit written approval from the project owner.
