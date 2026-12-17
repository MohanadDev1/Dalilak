# Dalilak — Laravel Migration Progress & Stage Handoffs

> **Branch:** `migration/laravel-backend` (branched cleanly from `main` @ `b023525`)  
> **Last Updated:** 2026-12-12  
> **Production Status:** Original Vercel + Supabase production remains untouched and operational.

---

## 1. Work-Package Status Board

| WP | Title | Status | Checkpoint Commit | Evidence Summary |
|---|---|---|---|---|
| **WP01** | Discovery, Architecture, Migration Registry & Safety Baseline | **COMPLETED** | `migration/laravel-backend` (WP01 checkpoint, base `b023525`) | 659 `src/` files, 141 Supabase files, 54 SQL migrations, 41 tables, 2 views, 99 RPCs, 8 buckets, 4 crons, 74 feature IDs (`F-001`–`F-074`) classified with 0 unclassified items; baseline `typecheck` PASS, `lint` PASS, `test:unit` 477/477 PASS, i18n 5,759/5,759 parity; all 8 docs under `docs/migration/` created & validated. |
| **WP02** | Laravel 13 Core, PostgreSQL 17 Schema & Infra Baseline | **PENDING (PREREQ: Start Docker / PHP 8.4)** | — | Blocked only on starting Docker Desktop engine (or installing PHP 8.4 + Composer 2.8+ + PG 17 + Redis 7.4). |
| **WP03** | Auth, 4-Digit OTP, Profiles, Sessions & Next.js BFF | **PENDING** | — | Depends on WP02. |
| **WP04** | Catalog, Providers, Readiness, Services, Portfolio, Favorites & Search | **PENDING** | — | Depends on WP03. |
| **WP05** | Identity Verification (KYC) & Local Payments | **PENDING** | — | Depends on WP04. |
| **WP06** | Requests, Delivery, Deadlines, Chat (Reverb/Echo), Reviews & Notifications | **PENDING** | — | Depends on WP05. |
| **WP07** | Disputes, Safety Reports, Trust Engine & Laravel Scheduler | **PENDING** | — | Depends on WP06. |
| **WP08** | Admin Console (15 Modules), RBAC & OpenRouter AI Ecosystem | **PENDING** | — | Depends on WP07. |
| **WP09** | Complete Supabase Removal & Full Regression Verification | **PENDING** | — | Depends on WP08. |
| **WP10** | Encrypted Backup/Restore, Data/File Migration, Rehearsal & Cutover | **BLOCKED (BACKUP ACCESS)** | — | Depends on WP09 + owner-authorized Supabase `DATABASE_URL` / storage export access + encryption key + target production server. |

---

## 2. Active Blockers & Environmental Prerequisites

| ID | Blocker / Prerequisite | Impacted WPs | Current State | Resolution Required |
|---|---|---|---|---|
| **BLK-01** | **Local PHP 8.4 / Docker Engine Unavailable** | WP02–WP09 | Host has only XAMPP `PHP 8.0.30` (EOL); `composer`, `psql`, `pg_dump`, `redis-cli` not in PATH; Docker Desktop 29.10.1 installed but daemon stopped (`pipe/dockerDesktopLinuxEngine` not running). | Start Docker Desktop (Linux containers) to run `php:8.4-fpm-alpine`, `postgres:17-alpine`, `redis:7.4-alpine`, and Reverb locally, OR install PHP 8.4 + Composer 2.8+ + PG 17 + Redis locally. |
| **BLK-02** | **Missing Direct Supabase Production DB & Storage Backup Access** | WP01 (live schema verify), WP10 | `.env.local` has Supabase Cloud REST URL/keys only (no `DATABASE_URL` / DB password); `supabase` CLI & `pg_dump` not installed; `supabase_mcp` plugin not signed in; `openssl`/`age` not installed. | Owner to provide authorized read-only direct PG dump access (or sign into `supabase_mcp` / run `pg_dump` in secure ops environment) + encryption key before WP10 rehearsal/cutover. |
| **BLK-03** | **Production Hosting & External MCPs Unverified** | WP10 | `vercel-plugin_vercel` & `sentry_sentry` MCPs not signed in; target Laravel production VPS/cloud host, PG 17 host, Redis host, S3/R2 bucket, and domain DNS topology not yet provisioned. | Owner to specify/provision target Laravel production hosting & DNS topology prior to WP10. |

---

## 3. Concise Implementation Handoff for WP02

Before writing code in **WP02**, the executing engineer/agent MUST:
1. Read `docs/migration/MIGRATION_MASTER.md`, `docs/migration/DATA_MAPPING.md`, `docs/migration/API_CONTRACT.yaml`, and the `WP02` section of `docs/migration/DEPENDENCY_MAP.json`.
2. Ensure **BLK-01** is resolved (start Docker Desktop or confirm PHP 8.4 + Composer + PG 17 + Redis 7.4).
3. Scaffold `backend/` with **Laravel `^13.0`**, **PHP `8.4`**, **Sanctum `^4.3`**, **Reverb `^1.6`**, **Flysystem S3 `^3.0`**, **Intervention Image `^3.11`**, **Sentry Laravel `^4.13`**, and `docker-compose.yml` (`postgres:17-alpine`, `redis:7.4-alpine`, `php:8.4`, `reverb`, `minio`, `mailpit`).
4. Implement Feature IDs **`F-001` through `F-007`**:
   - Port all 41 `public.*` tables, `public.users` (UUID PK replacing `auth.users`), 2 views, 9 native PG enums, 3 sequences, 214 indexes, retained `pg_trgm` search functions (`search_marketplace` + `app_private.*` helpers), immutability triggers, and advisory-lock guards (`062`/`063`).
   - Implement `/api/v1/health/live`, `/api/v1/health/ready`, `/api/v1/time`, unified JSON error envelope, localized `Accept-Language` (`ar`/`en`), Redis rate limiter + trusted proxy IP extraction, and Sentry PII scrubbing.
   - Create server-only Next.js BFF client (`src/lib/backend/client.ts`) and cookie-sealing utilities (`BFF_SESSION_COOKIE_SECRET`).
5. Run targeted WP02 PHPUnit schema/health/rate-limit tests + Next.js `typecheck` & `lint`, update `FEATURE_PARITY.csv` & `PROGRESS.md`, and create a clean local Git checkpoint on `migration/laravel-backend`.
