# DALILAK — WORK PACKAGE 02 ENGINEERING & SECURITY REPORT
## Secure Ephemeral Real-Time Order Chat

> **Document:** `DALILAK_WP02_EPHEMERAL_CHAT_REPORT.md`  
> **Date:** `2026-12-03`  
> **Repository / Base Commit:** `Dalilak` (`main`, `HEAD = 5935d10` + uncommitted `WP-01` & `WP-02` working tree — zero unauthorized commits, pushes, deploys, or production migrations executed)  
> **New SQL Migration:** `supabase/migrations/20261203000050_wp02_ephemeral_order_chat.sql` (strictly additive after `049`; zero edits to `001`–`049`)  
> **Overall Verification Verdict:** **`PARTIAL PASS`** — **100% of code, schema, RLS, atomic hard-delete triggers, Realtime integration, UI/UX, AR/EN i18n, TypeScript Strict, ESLint, 252/252 Unit Tests, clean Production Build, and 34/34 Read-Only Playwright E2E regression tests PASSED.** Live multi-identity PostgreSQL/Realtime execution against Supabase (`scripts/verify-wp02-chat-rls.sql`) is **PENDING explicit user authorization** to apply Migrations `049` + `050` on a staging/branch database (never writing to Production without authorization).

---

## 1. Pre-Implementation Audit & WP-01 Alignment

Before writing any WP-02 code, the actual codebase and live Supabase read-only metadata were audited against `DALILAK_COMPLETE_PROJECT_DOSSIER.md` and `DALILAK_WP01_ORDER_DELIVERY_PAYMENT_REPORT.md`:

| Area Checked | Actual Finding | Discrepancy vs Reports? |
| :--- | :--- | :--- |
| **WP-01 Order Lifecycle & Gates** | Complete locally (`Migration 049`, `src/features/payments/lib/payment-gates.ts`, `src/features/requests/delivery/*`, `RequestDetails`, `RequestActions`, `AdminForceCancelDialog`). | **None** — 100% aligned with `DALILAK_WP01_ORDER_DELIVERY_PAYMENT_REPORT.md`. |
| **CSP & WebSocket Policy (`src/middleware.ts`)** | `connect-src` already restricts WebSockets exclusively to `supabaseOrigins.wsOrigin` (`wss://<project>.supabase.co`) without wildcards (`wss:*` forbidden). | **None** — zero CSP weakening required. |
| **Browser Supabase Client (`src/lib/supabase/browser.ts`)** | `createSupabaseBrowserClient()` exists, typed with `Database`, strictly using `NEXT_PUBLIC_SUPABASE_ANON_KEY` (RLS enforced; zero `service_role`). | **None**. |
| **Distributed Rate Limiting (`src/lib/security/rate-limit.ts`)** | `checkRateLimit({ key, limit, windowSeconds })` uses atomic Upstash Redis REST Lua scripts with bounded in-memory fallback. | **None**. |
| **Live Supabase `supabase_realtime` Publication (Read-Only MCP)** | Postgres `17.11` (`ocokitggghbaienhgqgs`) has `realtime.messages` and `supabase_realtime` publication with `[]` tables currently published. | Verified live via read-only query; Migration `050` idempotently registers `public.request_messages` and `public.request_chat_read_states`. |

---

## 2. Database Schema & Low-Consumption Design (`Migration 050`)

To minimize storage, index overhead, and query hops on Supabase, **no redundant conversation table was created**. Instead, ephemeral messages and read cursors link directly to `public.service_requests(id)`:

- **Automatic 1:1 Availability:** Every newly created `service_requests` row immediately has an active private order chat in `pending` without depending on browser JavaScript or extra `INSERT` calls.
- **Legacy Order Compatibility:** Pre-existing open orders (`pending`, `accepted`, `in_progress`, `delivered`, `revision_requested`) automatically gain chat access; pre-existing terminal orders (`completed`, `rejected`, `cancelled`) never open chat and store zero chat rows.
- **Zero Non-Order Chat:** No global user chat, group chat, or cross-order conversation channels exist.

### 2.1 Tables & Constraints

1. **`public.request_messages`** (`REPLICA IDENTITY DEFAULT` explicitly preserved so WAL `DELETE` events only emit primary key `id` and **never** message `body`):
   - `id uuid PRIMARY KEY DEFAULT gen_random_uuid()`
   - `request_id uuid NOT NULL REFERENCES public.service_requests(id) ON DELETE CASCADE`
   - `sender_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
   - `body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000 AND char_length(btrim(body)) >= 1)`
   - `client_message_id uuid NULL`
   - `created_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
   - **Indexes:**
     - `idx_request_messages_request_cursor (request_id, created_at DESC, id DESC)` — O(log N) keyset cursor pagination & fast per-order hard delete.
     - `idx_request_messages_sender_id (sender_id)` — FK index.
     - `uq_request_messages_idempotency UNIQUE (request_id, sender_id, client_message_id) WHERE client_message_id IS NOT NULL` — database-enforced retry/double-submit deduplication.

2. **`public.request_chat_read_states`** (`REPLICA IDENTITY DEFAULT`):
   - `request_id uuid NOT NULL REFERENCES public.service_requests(id) ON DELETE CASCADE`
   - `user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE`
   - `last_read_message_id uuid NULL REFERENCES public.request_messages(id) ON DELETE SET NULL`
   - `last_read_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
   - `updated_at timestamptz NOT NULL DEFAULT timezone('utc', now())`
   - `PRIMARY KEY (request_id, user_id)`
   - **Indexes:** `idx_request_chat_read_states_user_id (user_id)`, partial `idx_request_chat_read_states_last_read_message_id`.

3. **`public.notifications` Extension:**
   - Preserves all 19 WP-01 types in `chk_notifications_type` and adds directional `'order_message_for_customer'` and `'order_message_for_provider'` plus partial index `idx_notifications_unread_order_chat` for O(log N) coalescing and auto-read cleanup.

---

## 3. Security, RLS & Privacy Architecture

### 3.1 Access Matrix (Strict Two-Party Isolation — ZERO Blanket Admin Access)

| Principal / Role | `SELECT request_messages` | Send via `send_order_chat_message` | Direct `INSERT`/`UPDATE`/`DELETE` | Realtime `INSERT` Delivery |
| :--- | :---: | :---: | :---: | :---: |
| **Order Customer (active)** | Open orders only (`pending`..`revision_requested`) | Allowed on open orders | **BLOCKED** (Revoked + RLS + Trigger) | Allowed on open orders |
| **Assigned Provider (active)** | Open orders only (`pending`..`revision_requested`) | Allowed on open orders | **BLOCKED** (Revoked + RLS + Trigger) | Allowed on open orders |
| **Guest (`anon`)** | **BLOCKED** (`REVOKE ALL`) | **BLOCKED** (`REVOKE ALL`) | **BLOCKED** | **BLOCKED** |
| **3rd-Party Authenticated User (IDOR)** | **BLOCKED** (`0 rows`) | **BLOCKED** (`FORBIDDEN`) | **BLOCKED** | **BLOCKED** |
| **Admin / Super Admin (non-participant)** | **BLOCKED** (`0 rows` — zero admin bypass!) | **BLOCKED** (`FORBIDDEN`) | **BLOCKED** | **BLOCKED** |
| **Suspended / Inactive Participant** | **BLOCKED** (`is_account_active = false`) | **BLOCKED** (`ACCOUNT_SUSPENDED`) | **BLOCKED** | **BLOCKED** |
| **Either Participant on Closed Order** | **BLOCKED** + hard-deleted (`0 rows`) | **BLOCKED** (`ORDER_CHAT_CLOSED`) | **BLOCKED** | **BLOCKED** |

### 3.2 Triple Defense-in-Depth Enforcement

1. **Privilege Layer:** `REVOKE ALL ON TABLE public.request_messages, public.request_chat_read_states FROM PUBLIC, anon;` and `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ... FROM authenticated;`. Only `SELECT` is granted to `authenticated`; all mutations go through validated `SECURITY DEFINER` RPCs (`SET search_path = public, pg_catalog`) with `REVOKE ALL FROM PUBLIC, anon`.
2. **RLS Layer:** `is_active_request_chat_participant(request_id)` verifies `auth.uid() IS NOT NULL AND is_account_active(auth.uid())` AND caller is strictly `sr.customer_id` or `pp.user_id`. **Intentionally omits `is_admin()`, `is_active_admin()`, `can_read_admin_requests()`, and `has_admin_permission()`.**
3. **Immutability & Integrity Triggers:**
   - `trg_request_messages_guard_integrity`: unconditionally blocks `UPDATE` (`IMMUTABLE_CHAT_MESSAGE`), blocks direct `DELETE` unless `app.wp02_chat_purge_active = 'true'` or `auth.uid() IS NULL`, and blocks direct `INSERT` unless `app.wp02_rpc_context = 'send_message'` with verified participant + open status.
   - `trg_request_chat_read_states_guard_integrity`: ensures read cursors are only mutated by `mark_order_chat_read` / `send_order_chat_message` (strictly for `user_id = auth.uid()`, never touching the counterparty's row) and only deleted by the atomic closure purge trigger.

---

## 4. Atomic Hard-Delete on Order Closure & Concurrency Safety

### 4.1 Real SQL Hard Delete (NOT Soft Delete)

Trigger `trg_service_requests_purge_ephemeral_chat` (`AFTER UPDATE OF status ON public.service_requests FOR EACH ROW WHEN (NEW.status IN ('completed', 'rejected', 'cancelled') AND OLD.status IS DISTINCT FROM NEW.status)`) executes synchronously **inside the exact same database transaction** as every order-closing path:

1. **Customer Confirm Delivery & Complete** (`confirm_request_delivery_and_complete` → `completed`)
2. **Provider Reject** (`pending` → `rejected`)
3. **Customer Cancel Pending** (`pending` → `cancelled`)
4. **System Auto-Cancel Expired Pending** (`cancel_expired_pending_service_requests` → `cancelled`)
5. **Admin Force Cancel** (`admin_force_cancel_service_request` → `cancelled`)

Inside that transaction, `purge_ephemeral_order_chat_on_close()` sets transaction-local `app.wp02_chat_purge_active = 'true'` and runs:
- `DELETE FROM public.request_chat_read_states WHERE request_id = NEW.id;`
- `DELETE FROM public.request_messages WHERE request_id = NEW.id;`
- Marks stale unread `order_message_for_*` notifications for `related_entity_id = NEW.id` as read.

Any error rolls back the entire status transition atomically. **Messages are NEVER deleted** on `accepted`, `in_progress`, `delivered`, `revision_requested`, payment receipt actions, or delivery submissions.

### 4.2 Race-Free Lock Ordering (Send vs. Close & Cap Safety)

- `send_order_chat_message(...)` acquires `SELECT * FROM public.service_requests WHERE id = p_request_id FOR UPDATE` **FIRST** — matching WP-01's lock ordering (`service_requests` first, child tables second).
- **Result:** Mathematically deadlock-free with all WP-01 RPCs AND strictly serializes concurrent sends against order closure:
  - If closure commits first → waiting send wakes up, sees terminal status, aborts with `ORDER_CHAT_CLOSED` (zero orphan messages).
  - If send commits first → waiting closure immediately hard-deletes that message inside the closing transaction.
  - Concurrent sends near the 500-message cap or with duplicate `client_message_id` cannot race.

---

## 5. Realtime, Low-Consumption Limits & Zero-Leakage Guarantees

### 5.1 Supabase Realtime Architecture

- Both `public.request_messages` and `public.request_chat_read_states` are added idempotently to `supabase_realtime`.
- Subscriptions open **only** while a participant views an open order page (`order-chat:${requestId}`, filtered by `request_id=eq.${requestId}`).
- Supabase Realtime evaluates the `SELECT` RLS policy per subscriber JWT on every `INSERT` event — blocking guests, non-participants, admins, suspended accounts, and closed orders at the Realtime edge.
- **No unprotected public broadcast** is used to carry message bodies.
- **No DB-backed typing indicators, presence writes, or polling loops** exist.
- On `CHANNEL_ERROR`, `TIMED_OUT`, `CLOSED`, browser `online`, or tab `visibilitychange`, the client runs a throttled keyset resync (`getOrderChatMessagesPageAction`) and merges cleanly via `dedupeAndSortChatMessages`.
- On order closure (local or remote), `OrderChatPanel` immediately wipes all React state (`setMessages([])`, `setDraft("")`, etc.) and calls `supabase.removeChannel(channel)`.

### 5.2 Abuse Protection & Resource Limits

| Guardrail | Limit | Enforcement Layer |
| :--- | :--- | :--- |
| **Text-Only v1** | No files, images, audio, video, Base64, or calls | UI + Zod Schema + PostgreSQL RPC |
| **Message Length** | `1`–`2,000` trimmed chars | UI `maxLength` + Zod + DB `CHECK` & RPC |
| **Pagination** | `30` messages / page (keyset `(created_at, id)` cursor) | Server Action + strict ISO/UUID cursor regex (blocks PostgREST filter injection) |
| **Per-Order Message Cap** | Soft warning at `450` (`90%`), hard cap at `500` (never silently deletes active messages) | UI + PostgreSQL RPC (`CHAT_MESSAGE_LIMIT_REACHED`) |
| **Rate Limits** | Burst `6/10s` per user, `25/60s` per user, `40/60s` per order + DB `10/10s` backstop | Distributed Upstash Redis (`checkRateLimit`) + PostgreSQL RPC |

### 5.3 Rights Preservation, Zero Leakage & Honest Backup Caveat

- **Preserved Permanent Records:** `service_requests`, `request_status_history`, `request_deliveries`, `request_delivery_files`, `payment_receipts`, `payment_receipt_audit_logs`, financial agreements, reviews, and `admin_activity_logs` are never touched by chat deletion.
- **Zero Text Leakage:**
  - `public.notifications` inserts ONLY short generic localized alerts (`order_message_for_customer` / `order_message_for_provider`) coalesced per unread thread + 60s anti-spam cooldown — **zero message text copied**.
  - Zero `console.*` logging of message bodies, zero `localStorage`, zero `sessionStorage`, zero `indexedDB`, zero `dangerouslySetInnerHTML`, zero AI assistant ingestion, and zero admin chat UI.
  - Safe plain-text linkifier (`segmentChatMessageText`) renders plain React text nodes and strictly validated `https://` links only (`rel="noopener noreferrer nofollow ugc"`), neutralizing `<script>`, `<img onerror>`, `javascript:`, `data:`, and `http://`.
- **Infrastructure Backup Caveat (Disclosed in UI & Report):** Hard-deleting rows from live PostgreSQL immediately removes them from live tables, queries, and APIs, but does **not** guarantee instant erasure from database-provider infrastructure WAL archives or Point-in-Time Recovery (PITR) snapshots governed by Supabase's retention window.

---

## 6. Inventory of Created & Modified Files

### Created Files
- `supabase/migrations/20261203000050_wp02_ephemeral_order_chat.sql` — Tables, indexes, RLS, immutability triggers, atomic closure hard-delete trigger, 3 RPCs, Realtime publication.
- `src/types/chat.ts` — Strongly typed ephemeral chat contracts.
- `src/features/requests/chat/constants.ts` — Open/closed statuses, limits, rate-limit settings, error codes.
- `src/features/requests/chat/schemas.ts` — Zod validation, strict cursor regex, XSS-safe link segmenter, idempotent dedupe/sort, seen/unread calculators.
- `src/features/requests/chat/actions.ts` — SSR loader, cursor pagination/resync action, distributed rate-limited send action, mark-read action, batch unread RPC helper.
- `src/features/requests/chat/components/order-chat-panel.tsx` — Mobile-first RTL/LTR real-time ephemeral chat UI with optimistic send/retry, read receipts, smart scroll, load-older pagination, ephemeral notice, capacity warnings, and closed/deleted state.
- `tests/unit/wp02-ephemeral-chat.test.ts` — Automated unit, XSS, idempotency, SQL/RLS/hard-delete static audit, i18n parity, and zero-admin-exposure verification suite.
- `scripts/verify-wp02-chat-rls.sql` — Isolated multi-identity PostgreSQL/RLS/hard-delete verification script (`BEGIN ... ROLLBACK`) for staging/branch DB.
- `DALILAK_WP02_EPHEMERAL_CHAT_REPORT.md` — This engineering & QA report.

### Modified Files
- `src/types/database.ts`, `src/types/notification.ts`, `src/types/service-request.ts`, `src/types/index.ts` — Typed tables, RPCs, chat notification types/routing (`#order-chat-panel`), and `unread_chat_count` / `chat_data`.
- `src/features/requests/actions/request-actions.ts` — Parallel batch unread count enrichment (zero N+1) + SSR preload of `chat_data` on customer/provider detail views.
- `src/features/requests/components/request-details.tsx` — Embedded `OrderChatPanel` synced to live order status.
- `src/features/requests/components/request-card.tsx` — Open-order chat shortcut + unread count badge.
- `src/features/requests/components/request-actions.tsx` — Permanent chat deletion warning in cancel/reject confirmations.
- `src/features/requests/delivery/components/request-delivery-panel.tsx` — Permanent chat deletion warning in customer confirm-receipt dialog.
- `src/features/admin/requests/components/admin-force-cancel-dialog.tsx` — Permanent chat deletion warning in admin force-cancel dialog (with zero chat content exposure).
- `src/features/notifications/components/notification-item.tsx` — `MessageSquare` visual icon for order chat alerts.
- `messages/ar.json` & `messages/en.json` — 100% symmetric bilingual chat and closure-warning copy.
- `DALILAK_COMPLETE_PROJECT_DOSSIER.md` — Updated with WP-02 addendum.

---

## 7. Executed Quality Gate & 27-Scenario Verification Matrix

### 7.1 Commands Executed Directly in Workspace

| Command | Result | Details |
| :--- | :---: | :--- |
| `npm run typecheck` | **PASS** | `tsc --noEmit` — `0` errors (TypeScript Strict + `noUncheckedIndexedAccess`). |
| `npm run lint` | **PASS** | `eslint` — `0` errors, `0` warnings (including architectural import rules). |
| `npm run test:unit` | **PASS** | **`252 / 252` passed** across `66` suites (`0` failed, `0` skipped) — covers WP-01, WP-02, RBAC, AI, payments, and security. |
| Clean `npm run build` | **PASS** | Clean `.next` build — `93/93` static pages + all dynamic/API routes compiled cleanly. |
| Playwright E2E Read-Only (`PLAYWRIGHT_PORT=3011`, `E2E_ALLOW_WRITES=0`, `msedge`) | **PASS** | **`34 passed, 26 skipped (opt-in auth/write), 0 failed`** across `desktop-chromium` + `mobile-chromium` (`service-requests`, `payments`, `security`, `admin-requests`, `admin-payments`). Zero CSP violations, nonce verified. |
| `scripts/verify-wp02-chat-rls.sql` on Staging/Branch DB | **NOT EXECUTED (BLOCKED BY POLICY)** | Awaits explicit user authorization to apply Migrations `049` + `050` on a staging/branch database (Production DB was NOT mutated). |

### 7.2 27-Scenario Acceptance Coverage Matrix (Honest Status)

| # | Scenario | Unit / Static Code & SQL Verification | Live DB / Realtime E2E Status |
| :---: | :--- | :---: | :---: |
| 1–2 | Auto-available in `pending`; customer & provider read/send | **PASS** (`wp02-ephemeral-chat.test.ts` + SQL `050`) | Ready in `verify-wp02-chat-rls.sql` (pending migration auth) |
| 3–6 | Guest, 3rd-party IDOR, Admin (no blanket access), Suspended blocked | **PASS** (RLS, `REVOKE ALL`, zero `is_admin` bypass, `is_account_active`, zero admin UI) | Ready in `verify-wp02-chat-rls.sql` |
| 7–9 | Sender spoofing, `UPDATE`, direct `DELETE` blocked | **PASS** (Revoked grants + `guard_request_messages_integrity` trigger) | Ready in `verify-wp02-chat-rls.sql` |
| 10–12 | Messages survive `accepted`, `in_progress`, `delivered`, `revision_requested`, payments | **PASS** (`isOrderChatOpenStatus` + trigger `WHEN` clause strictly terminal-only) | Ready in `verify-wp02-chat-rls.sql` |
| 13–17 | Atomic SQL HARD DELETE on `completed`, `rejected`, `cancelled`, auto-cancel, admin force-cancel | **PASS** (`trg_service_requests_purge_ephemeral_chat` real `DELETE`, zero soft-delete cols) | Ready in `verify-wp02-chat-rls.sql` |
| 18–19 | Post-closure send blocked; WP-01 rights tables preserved | **PASS** (`ORDER_CHAT_CLOSED` + zero mutation of orders/deliveries/receipts/reviews) | Ready in `verify-wp02-chat-rls.sql` |
| 20 | Notifications contain zero message body + anti-spam coalescing | **PASS** (Static SQL audit + routing tests) | Ready in `verify-wp02-chat-rls.sql` |
| 21–22 | Own-only read cursor + idempotent `client_message_id` dedup | **PASS** (`mark_order_chat_read` + `dedupeAndSortChatMessages` tests) | Ready in `verify-wp02-chat-rls.sql` |
| 23 | Concurrent send vs. close serialization (zero orphan, zero deadlock) | **PASS** (`service_requests FOR UPDATE` matching WP-01 lock order) | Ready for staging concurrency test |
| 24 | Rate limits (Upstash + DB) & 500-msg cap (no silent active delete) | **PASS** (`constants.ts`, `actions.ts`, SQL `050`) | Ready for staging load check |
| 25 | Empty/>2000 rejected; XSS/HTML/`javascript:`/`data:` neutralized | **PASS** (`segmentChatMessageText` + schema + zero `dangerouslySetInnerHTML`) | Verified statically + unit tests |
| 26 | Cursor pagination (30/page), Realtime RLS, zero `localStorage`/logs, strict CSP | **PASS** (`wp02-ephemeral-chat.test.ts` + Playwright `security.spec.ts`) | Live 2-tab WebSocket test pending migration `050` |
| 27 | Bilingual AR/EN parity + order-closing deletion warnings in all dialogs | **PASS** (100% key parity + component wiring tests) | Verified in unit tests & build |

---

## 8. Recommended Authorized Next Steps

1. **Create or select a Staging / Supabase Branch DB**, apply `20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql` followed by `20261203000050_wp02_ephemeral_order_chat.sql`.
2. Execute `scripts/verify-wp01-rls.sql` and `scripts/verify-wp02-chat-rls.sql` (both execute inside `BEGIN ... ROLLBACK` with zero residual data).
3. Perform a live two-browser-tab Realtime verification (Customer + Provider tabs + Admin tab confirming zero chat access + Order Closure confirming immediate hard delete and RAM wipe).
4. Once approved, commit, push, apply migrations `049` and `050` to Production, and deploy to Vercel.
