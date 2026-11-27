-- ============================================================================
-- Dalilak (دليلك) — Server-Only 4-Digit Email OTP Challenges
-- ============================================================================
-- Supports cryptographically hashed 4-digit email OTP verification backed by
-- genuine Supabase Auth sessions (admin.generateLink -> SSR verifyOtp).
--
-- Security invariants:
-- 1. Only salted HMAC-SHA256 hashes are stored — never plaintext OTP digits.
-- 2. Strict RLS enabled with zero permissive policies AND all privileges revoked
--    from PUBLIC, anon, and authenticated roles (service_role only).
-- 3. Short expiry (5 minutes), max 5 verification attempts per challenge,
--    and single-use atomic consumption (`consumed_at`).
-- ============================================================================

create table if not exists public.email_otp_challenges (
  id uuid primary key default gen_random_uuid(),
  email text not null,
  purpose text not null check (purpose in ('login', 'signup')),
  code_hash text not null,
  salt text not null,
  attempts smallint not null default 0 check (attempts >= 0),
  max_attempts smallint not null default 5 check (max_attempts > 0),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists idx_email_otp_challenges_email_purpose_created
  on public.email_otp_challenges (email, purpose, created_at desc);

create index if not exists idx_email_otp_challenges_active_expires
  on public.email_otp_challenges (expires_at)
  where consumed_at is null;

alter table public.email_otp_challenges enable row level security;

revoke all on table public.email_otp_challenges from public, anon, authenticated;
grant select, insert, update, delete on table public.email_otp_challenges to service_role;

-- Server-only lookup helper for resolving an auth.users record by normalized email
-- without listing all users. Revoked from PUBLIC/anon/authenticated; service_role only.
create or replace function public.get_auth_user_for_otp(p_email text)
returns table (
  user_id uuid,
  email text,
  email_confirmed_at timestamptz
)
language sql
security definer
set search_path = ''
as $$
  select u.id as user_id, u.email::text, u.email_confirmed_at
  from auth.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;
$$;

revoke all on function public.get_auth_user_for_otp(text) from public, anon, authenticated;
grant execute on function public.get_auth_user_for_otp(text) to service_role;
