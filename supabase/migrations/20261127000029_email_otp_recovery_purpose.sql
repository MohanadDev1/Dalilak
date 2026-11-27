-- ============================================================================
-- Dalilak (دليلك) — Extend 4-Digit Email OTP Challenges for Password Recovery
-- ============================================================================
-- Allows `purpose = 'recovery'` in `public.email_otp_challenges` so forgotten
-- passwords are verified via a 4-digit numeric OTP sent to the user's email
-- instead of an external recovery link.
-- ============================================================================

alter table public.email_otp_challenges
  drop constraint if exists email_otp_challenges_purpose_check;

alter table public.email_otp_challenges
  add constraint email_otp_challenges_purpose_check
  check (purpose in ('signup', 'recovery', 'login'));
