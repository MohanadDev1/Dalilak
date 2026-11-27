# Environment Variables

Reference for every environment variable Dalilak reads. The template lives in
[`.env.example`](../.env.example); real values go in `.env.local` (local) or in
**Vercel → Project → Settings → Environment Variables** (deployed). `.env*`
files are git-ignored except `.env.example`.

## Application variables

| Variable | Scope | Required | Purpose |
|---|---|---|---|
| `NEXT_PUBLIC_SITE_URL` | Browser + server | Yes (defaults to `http://localhost:3000`) | Canonical site origin used for SEO metadata and auth e-mail callback links. **Must equal the production origin in production.** No trailing slash (it is normalised). |
| `NEXT_PUBLIC_SUPABASE_URL` | Browser + server | Yes | Supabase project URL (`https://<project-ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Browser + server | Yes | Supabase **anon/public** key. Safe to expose; all data access it grants is constrained by Row Level Security. |
| `SUPABASE_SERVICE_ROLE_KEY` | **Server only** | No (see note) | Supabase service-role secret. Bypasses RLS. |

> **Note on the service-role key.** `src/lib/env.ts` exposes
> `getServerServiceRoleKey()`, but at the time of T-029 **no application code
> calls it** (verified by searching `src/` for `SERVICE_ROLE` /
> `getServerServiceRoleKey`; only `src/lib/env.ts` references it). All data access
> uses the anon key plus the signed-in user's session under RLS. You can therefore
> deploy **without** setting this variable. If you set it, never prefix it with
> `NEXT_PUBLIC_`.

### Built-in guards

- `src/lib/env.ts` throws at import time if `NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY`
  exists, preventing accidental exposure through a `NEXT_PUBLIC_` prefix.
- `getServerServiceRoleKey()` throws if called in a browser context and rejects
  placeholder values (`your-service-role-key-here`, `changeme`, …).
- `isSupabaseConfigured()` rejects empty values, placeholders and non-HTTP(S)
  URLs, so a misconfigured deployment fails closed (admin routes redirect to
  login; data queries return empty results).
- The `security.spec.ts` Playwright test scans the client bundles and rendered
  HTML for the real service-role key, `sb_secret_` keys and any JWT whose
  `role` claim is `service_role`.

### Where to find the values

1. Supabase Dashboard → **Project Settings → API**.
2. `Project URL` → `NEXT_PUBLIC_SUPABASE_URL`.
3. `anon` / `public` key → `NEXT_PUBLIC_SUPABASE_ANON_KEY`.
4. `service_role` key → `SUPABASE_SERVICE_ROLE_KEY` (only if you decide to use it; treat as a password).

## Per-environment guidance (Vercel)

| Environment | `NEXT_PUBLIC_SITE_URL` | Supabase project |
|---|---|---|
| Production | `https://<your-production-domain>` | Production project |
| Preview | The preview URL (or a stable staging domain) | **Separate** staging project — never point previews at production data |
| Development | `http://localhost:3000` | Local CLI stack or a dev project |

`NEXT_PUBLIC_*` variables are inlined **at build time**. After changing one in
Vercel you must **redeploy** (not just restart) for it to take effect.

## Testing-only variables (Playwright)

Never set these in Vercel production. They belong in a git-ignored `.env.e2e`
file or your shell. Full usage is in [TESTING.md](./TESTING.md).

| Variable | Purpose |
|---|---|
| `PLAYWRIGHT_BASE_URL` | Run the suite against an existing site instead of starting `next start`. |
| `PLAYWRIGHT_PORT` | Port for the locally started production server (default `3000`). |
| `E2E_CUSTOMER_EMAIL` / `E2E_CUSTOMER_PASSWORD` | Dedicated customer test account. |
| `E2E_PROVIDER_EMAIL` / `E2E_PROVIDER_PASSWORD` | Dedicated provider test account. |
| `E2E_ADMIN_EMAIL` / `E2E_ADMIN_PASSWORD` | Dedicated administrator test account. |
| `E2E_SERVICE_ID` | A published service owned by the E2E provider account (for request tests). |
| `E2E_ALLOW_WRITES` | Set to `1` to allow tests that create requests/reviews in the connected database. |

## Rotation and incident handling

- If a service-role key or any secret is ever committed, pasted in a ticket, or
  shown in a build log: **rotate it immediately** in Supabase (Project Settings →
  API → regenerate), update Vercel, and redeploy.
- Rotating the anon key invalidates all deployed builds that embedded it; redeploy
  after rotation.
