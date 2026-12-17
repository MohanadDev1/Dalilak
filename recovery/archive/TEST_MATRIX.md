# Dalilak — Migration Verification & Test Matrix

> **Baseline Evidence (`b023525`):**
> - `npm run typecheck`: **PASS** (0 errors, 11.1s)
> - `npm run lint`: **PASS** (0 errors / 0 warnings, 29.8s)
> - `npm run test:unit`: **PASS — 477/477 tests** across 136 suites in **44** test files (4.92s)
> - `messages/ar.json` ↔ `messages/en.json` key parity: **PASS — 5,759 / 5,759** exact match across 45 namespaces
> - Playwright E2E suite: **28** spec files (not executed in WP01 to keep live Supabase untouched; reserved for WP09 staging regression)

---

## 1. Test Execution Strategy by Work Package

- **WP02–WP08 (Targeted Stage Verification):** Each WP runs its own Laravel PHPUnit/Pest feature + policy + concurrency tests AND the corresponding Next.js unit tests + `npm run typecheck` + `npm run lint`.
- **WP09 (Full Regression Gate):** Zero `@supabase/*` grep check + full Laravel suite + full Next.js unit suite + `npm run verify` (`typecheck && lint && build`) + full Playwright desktop & mobile E2E (public + authenticated + staging write-path `E2E_ALLOW_WRITES=1`) + performance & security penetration matrix.
- **WP10 (Migration & Cutover Verification):** Encrypted backup/restore test + row-count/checksum reconciliation + 8-bucket file SHA-256 verification + migrated bcrypt login verification + staging cutover & rollback drill.

---

## 2. Acceptance Matrix by Quality Dimension

### 2.1 Functional Parity (`F-001` – `F-074`)

| Test ID | Feature IDs | Acceptance Criteria | Execution Layer | Target WP |
|---|---|---|---|---|
| `T-DB-01..02` | `F-001` | Fresh PostgreSQL 17 migration succeeds cleanly; all 41 tables, `users`, 2 views, 9 enums, 3 sequences, 214 indexes, composite FKs & immutability triggers active | PHPUnit DB Schema | WP02 |
| `T-SYS-01..03` | `F-002..007` | `/time` UTC no-store; `/health/live` 200; `/health/ready` 200/503; BFF client blocks browser import & maps error envelopes | PHPUnit + Node Unit | WP02 |
| `T-AUTH-01..11` | `F-008..015` | Register+terms consent, 4-digit OTP signup/recovery, mailer rollback, bcrypt login (incl. Supabase `$2a$`/`$2b$` fixture), recovery scope restriction, change password, logout across all 4 UI shells, trusted-origin callback | PHPUnit + Next BFF | WP03 |
| `T-USR-01..02` | `F-016..017` | Profile edit, mass-assignment rejection, 2MB avatar upload/replace/remove | PHPUnit + Next BFF | WP03 |
| `T-CAT-01..04`, `T-SRCH-01..02` | `F-018..021` | Homepage aggregates, `/design-system` 404, active categories/locations, operations policy banner/maintenance cache invalidation, `pg_trgm` AR/EN search parity across all filters/sorts/pagination | PHPUnit + Next BFF | WP04 |
| `T-PRV-01..06`, `T-SRV-01..02`, `T-PRT-01`, `T-FAV-01` | `F-022..029` | 8-req Readiness Engine exact matrix, opt-in contact, onboarding draft/publish/terms, qualifications private doc, services readiness/delete guards, portfolio CRUD, strictly private favorites | PHPUnit + Next BFF | WP04 |
| `T-KYC-01..05`, `T-PAY-01..02` | `F-030..034` | KYC EXIF strip + local screening + gated Vision AI fail-closed + retention purge + audited raw-byte stream; payment methods, financial agreement, minor-unit payment gates, atomic receipt approval | PHPUnit + Next BFF | WP05 |
| `T-REQ-01..02`, `T-DEL-01`, `T-DDL-01..02`, `T-CHT-01..02`, `T-RT-01..03`, `T-REV-01`, `T-NTF-01`, `T-DSH-01` | `F-035..043` | 8-state request machine, self-booking block, file/link/attendance delivery + revision + customer-only completion, deadline extensions + dispute timer freeze, ephemeral chat send/paginate/read/purge + Reverb live delivery & reconnect resync, 1 review/completed order, bilingual notifications, dashboards | PHPUnit + Reverb + Playwright | WP06 |
| `T-DSP-01..02`, `T-SAF-01`, `T-TRS-01..03`, `T-JOB-01..03` | `F-044..049` | Disputes (`DSP-`) + evidence + appeals, Safety Reports (`RPT-`), Trust Engine (`TVL-`, min-sample 10, same-day dedup, reversal anti-double-deduction, 6 tiers), 4 scheduled commands idempotency | PHPUnit + Scheduler | WP07 |
| `T-ADM-01..17` | `F-050..065` | All 15 Admin modules, RBAC matrix, immediate session revocation on suspension, last-super-admin protection, atomic category/location swaps, SQL-paginated read-only payments, CSV formula safety, settings audit & auto-cancel execute | PHPUnit + Next BFF | WP08 |
| `T-AI-01..06` | `F-066..069` | OpenRouter client capability downgrade, daily USD budget cap, Customer AI NDJSON streaming + 7 read-only tools + disabled persistence stubs, 5 Provider AI routes (incl. UX10), Recommendations fallback | PHPUnit (mocked OpenRouter HTTP) + Next BFF | WP08 |

### 2.2 Security & Authorization Acceptance Criteria (`T-SEC-01` – `T-SEC-26`)

| Category | Mandatory Negative / Adversarial Tests | Pass Criteria |
|---|---|---|
| **BOLA / IDOR** | Cross-user access attempts on `profiles`, `provider_favorites`, `service_requests`, `payment_receipts`, `request_deliveries`, `request_messages`, `request_disputes`, `notifications`, `trust_violation_ledger` | Strict HTTP `403` / `404` on every cross-tenant request; zero data leakage in payload or error messages |
| **Privilege Escalation** | User sends `role: "admin"`, `is_active: true`, `verification_status: "verified"`, `service_creation_restricted: false` in JSON payloads | Rejected (`422`) or stripped; DB values strictly unchanged |
| **Admin RBAC Fail-Closed** | Deactivated `admin_roles` row with `profiles.role = 'admin'`; generic `admin` calling `roles:manage`, `identity:review`, `disputes:resolve`, `trust:approve`; `support_admin` suspending an admin; self-suspension; demoting last `super_admin` | 100% denied (`403`); verified in both Laravel middleware/policies and Next.js proxy |
| **Session & Suspension Revocation** | Admin suspends active user -> user immediately sends next page load, Server Action, API call, and Reverb channel auth | Next request immediately returns `403 ACCOUNT_DEACTIVATED`, clears `dalilak_session` cookie, redirects to login |
| **Private Storage Isolation** | Unauthenticated HTTP GET to all 5 private storage paths; non-participant signed URL attempt; admin without `identity:review` requesting KYC doc; direct `DELETE` on committed KYC/receipt/evidence file | 100% blocked (`401`/`403`); KYC preview writes `document_previewed` audit BEFORE bytes & sets `CSP: default-src 'none'; sandbox` + `no-store` |
| **Upload & URL Security** | Spoofed MIME headers, MZ/ELF/Mach-O/shebang headers, double extensions (`a.php.jpg`, `a.html.pdf`), zip without `[Content_Types].xml` claiming `.docx`, HTML/SVG/PHP polyglots in `.txt`, `http://`/RFC1918/localhost/`169.254.169.254` external delivery URLs | 100% rejected (`422`); zero malicious bytes persisted on disk |
| **CSRF & Secrets** | Cross-site `Origin`, `Sec-Fetch-Site: cross-site`, `text/plain` POST on `/api/ai/*` and `/api/realtime/auth`; inspect HTML & `/_next/static/*.js` bundles for backend tokens/secrets | 100% blocked (`403`/`400`); 0 privileged secrets or `dalilak_session` tokens readable from browser JS or bundles |
| **Chat & Favorites Privacy** | Active `super_admin` attempts to query order chat messages, subscribe to `private-order-chat.{id}`, or read another user's `provider_favorites` | Strict `403` — zero admin access to private ephemeral chat or favorites |
| **AI Prompt Isolation & Redaction** | Prompt injection payloads, client-supplied `contextSummary` smuggling, forced upstream errors with API keys in headers/traces | Injection blocked; `contextSummary` never injected into system prompt; `AI_API_KEY` & `IDENTITY_AI_API_KEY` redacted in logs/Sentry |

### 2.3 Concurrency & Race-Condition Tests (`T-CONC-01` – `T-CONC-05`)

| Test ID | Scenario | Expected Result |
|---|---|---|
| `T-CONC-01` | 10 parallel wrong 4-digit OTP verification requests against 1 challenge (`max_attempts = 5`) | Row-locked atomic increment stops strictly at attempt 5 and locks challenge; zero TOCTOU bypass |
| `T-CONC-02` | 5 parallel customer receipt uploads on same request while 0 pending receipts exist | PostgreSQL `pg_advisory_xact_lock` permits exactly 1 pending receipt; remaining 4 fail deterministically with `409` |
| `T-CONC-03` | 5 parallel `POST /api/v1/requests` for same `(customer, service)` | PostgreSQL `pg_advisory_xact_lock` creates exactly 1 active request; remaining 4 fail with `409` |
| `T-CONC-04` | Parallel receipt review + execution start + customer completion | Row locking (`SELECT ... FOR UPDATE`) ensures consistent minor-unit payment gate totals and valid state transitions |
| `T-CONC-05` | Overlapping executions of `requests:cancel-expired` & `identity:process-screening` | `FOR UPDATE SKIP LOCKED` + Laravel `withoutOverlapping()` produces zero duplicate cancellations, history entries, or notifications |

### 2.4 Data & File Migration Tests (`T-MIG-01` – `T-MIG-05` — WP10)

| Test ID | Criterion | Verification Method |
|---|---|---|
| `T-MIG-01` | Encrypted backup restoreability | Decrypt backup into isolated PG 17 container; verify 0 errors & valid FK/constraint integrity |
| `T-MIG-02` | Lossless relational fidelity | 100% exact row-count match across `auth.users`→`public.users` + all 41 `public.*` tables; SHA-256 deterministic row-set checksum match; all 3 sequences (`DSP`, `RPT`, `TVL`) strictly `> MAX(existing)` |
| `T-MIG-03` | Zero-reset credential compatibility | Migrated test accounts authenticate against Laravel with original pre-migration plaintext passwords via native bcrypt verification |
| `T-MIG-04` | 8-bucket file integrity & URL rewrite | 100% object count, byte-size & SHA-256 match across all 8 buckets; 0 remaining `*.supabase.co` URLs in `profiles.avatar_url`, `services.image_urls`, `portfolio_items.image_url` |
| `T-MIG-05` | Post-migration private bucket verification | All 5 private buckets return 401/403 to anonymous HTTP requests; authorized previews work end-to-end |

### 2.5 UI/UX, Localization & Performance Parity (`T-UI-01`, `T-PERF-01..03` — WP09)

| Test ID | Criterion | Target Threshold |
|---|---|---|
| `T-UI-01` | Playwright `desktop-chromium` (`1280×800`) & `mobile-chromium` (`Pixel 5` / `360×800`) across `/ar` (RTL) & `/en` (LTR) | 0 horizontal overflow, 0 broken images, 0 console/runtime errors, 5,759/5,759 i18n parity, Light/Dark & Cairo font & SkipToContent intact |
| `T-PERF-01` | Public search & catalog p95 latency (`GET /api/search`, `/api/v1/public/home`) on warmed Redis cache | p95 < 250 ms (cached) / < 600 ms (cold `pg_trgm` query) |
| `T-PERF-02` | Authenticated BFF middleware overhead (`GET /api/v1/auth/session`) | Single round-trip p95 < 60 ms; 0 calls for anonymous public page loads |
| `T-PERF-03` | Reverb ephemeral chat end-to-end delivery latency & reconnect resync | Broadcast delivery p95 < 300 ms; reconnect recovers 100% missed messages |

---

## 3. Legacy Test Transition Policy (44 Unit Files + 28 E2E Specs + 8 SQL Scripts)

Several of the 44 existing Next.js unit tests statically inspect `supabase/migrations/*.sql` or `@supabase/*` helper files (e.g., `admin-permissions.test.ts`, `wp05-dispute-resolution.test.ts`, `wp06-trust-engine.test.ts`, `wp07-security-integration-audit.test.ts`). **Rule:**
1. Never delete any security assertion to make tests green.
2. During WP02–WP08, port every static SQL/Supabase invariant into a **behavioral Laravel PHPUnit/Pest test** executing against real PostgreSQL 17.
3. In WP09, update Next.js unit tests to assert against the Next.js BFF/Laravel boundary (while retaining all pure-domain TS unit tests for Zod schemas, readiness engine, file security, AI prompt isolation, i18n parity, UX01–UX10) and convert the 8 `scripts/verify-*.sql` audits into automated PHPUnit security suites.
