-- ============================================================================
-- Migration: 051_wp03_provider_favorites
-- Work Package: WP-03 — Secure Provider Favorites & Personal Saved List
--
-- Purpose:
--   Adds personal, account-scoped provider favorites (`public.provider_favorites`)
--   with strict least-privilege RLS, zero duplicate profile storage, zero admin
--   blanket read access, zero provider notification leakage, and full protection
--   against self-favoriting, unpublished/suspended provider favoriting, and
--   cross-user IDOR.
--
-- Security & Privacy Guarantees:
--   1. Composite PRIMARY KEY (user_id, provider_id) guarantees idempotency and
--      prevents duplicate favorites at the database level.
--   2. ON DELETE CASCADE on both `profiles(id)` and `provider_profiles(id)`
--      keeps referential integrity clean when accounts or provider profiles
--      are permanently deleted.
--   3. RLS strictly allows active authenticated users (`is_account_active`) to
--      SELECT, INSERT, and DELETE ONLY their own records (`user_id = auth.uid()`).
--   4. Direct UPDATE is revoked and blocked by trigger; guests (`anon`) have
--      zero privileges; admins receive NO blanket SELECT policy.
--   5. INSERT strictly requires target provider to be published (`is_published`),
--      owned by an active account (`app_private.is_account_active`), and NOT
--      owned by the caller (`pp.user_id <> auth.uid()`).
--   6. No notification trigger is attached — providers are never notified and
--      cannot enumerate who favorited them.
-- ============================================================================

BEGIN;

-- ============================================================================
-- 1. Create `public.provider_favorites` Table & Indexes
-- ============================================================================
CREATE TABLE IF NOT EXISTS public.provider_favorites (
  user_id uuid NOT NULL,
  provider_id uuid NOT NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  PRIMARY KEY (user_id, provider_id),

  CONSTRAINT fk_provider_favorites_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_provider_favorites_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE
);

COMMENT ON TABLE public.provider_favorites IS
  'WP-03 personal saved list of published service providers per authenticated user account. Stores only the relationship (no duplicated provider profile snapshots).';

COMMENT ON COLUMN public.provider_favorites.user_id IS
  'Owner account ID (auth.uid() -> public.profiles.id). Strictly private to this user.';

COMMENT ON COLUMN public.provider_favorites.provider_id IS
  'Saved public.provider_profiles.id reference.';

COMMENT ON COLUMN public.provider_favorites.created_at IS
  'Server-side UTC timestamp when the provider was added to favorites.';

-- Chronological listing index for `/customer/favorites` pagination (O(log N))
CREATE INDEX IF NOT EXISTS idx_provider_favorites_user_created
  ON public.provider_favorites (user_id, created_at DESC, provider_id);

-- Foreign key maintenance index for ON DELETE CASCADE on `provider_profiles`
CREATE INDEX IF NOT EXISTS idx_provider_favorites_provider_id
  ON public.provider_favorites (provider_id);

-- ============================================================================
-- 2. Strict Row-Level Security & Least-Privilege Grants
--    - Guests (`anon`): ZERO privileges, ZERO policies.
--    - `authenticated`: SELECT, INSERT, DELETE on own rows ONLY (UPDATE revoked).
--    - Admins: NO blanket read policy over personal saved lists.
--    - Providers: NO read policy to see who favorited them.
-- ============================================================================
ALTER TABLE public.provider_favorites ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE public.provider_favorites FROM PUBLIC, anon;
REVOKE UPDATE, TRUNCATE ON TABLE public.provider_favorites FROM authenticated;
GRANT SELECT, INSERT, DELETE ON TABLE public.provider_favorites TO authenticated;

DROP POLICY IF EXISTS "provider_favorites_select_own" ON public.provider_favorites;
CREATE POLICY "provider_favorites_select_own"
  ON public.provider_favorites
  FOR SELECT
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND public.is_account_active((select auth.uid()))
  );

DROP POLICY IF EXISTS "provider_favorites_insert_own_eligible_provider" ON public.provider_favorites;
CREATE POLICY "provider_favorites_insert_own_eligible_provider"
  ON public.provider_favorites
  FOR INSERT
  TO authenticated
  WITH CHECK (
    user_id = (select auth.uid())
    AND public.is_account_active((select auth.uid()))
    AND EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = provider_favorites.provider_id
        AND pp.is_published = true
        AND pp.user_id <> (select auth.uid())
        AND app_private.is_account_active(pp.user_id)
    )
  );

DROP POLICY IF EXISTS "provider_favorites_delete_own" ON public.provider_favorites;
CREATE POLICY "provider_favorites_delete_own"
  ON public.provider_favorites
  FOR DELETE
  TO authenticated
  USING (
    user_id = (select auth.uid())
    AND public.is_account_active((select auth.uid()))
  );

-- ============================================================================
-- 3. Defense-in-Depth Integrity Trigger
--    - Unconditionally blocks direct UPDATE mutations.
--    - Enforces server-controlled `created_at` and prevents `user_id` spoofing
--      and excessive per-user abuse (>500 favorites).
-- ============================================================================
CREATE OR REPLACE FUNCTION public.guard_provider_favorites_integrity()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_catalog
AS $$
DECLARE
  v_uid uuid := auth.uid();
  v_existing_count integer := 0;
  v_max_favorites_per_user constant integer := 500;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'IMMUTABLE_FAVORITE_RECORD: Provider favorites cannot be updated directly.';
  END IF;

  -- TG_OP = 'INSERT'
  IF v_uid IS NOT NULL THEN
    IF NEW.user_id IS DISTINCT FROM v_uid THEN
      RAISE EXCEPTION 'FORBIDDEN: Cannot add favorites on behalf of another user.';
    END IF;

    IF NOT public.is_account_active(v_uid) THEN
      RAISE EXCEPTION 'ACCOUNT_SUSPENDED: Inactive accounts cannot modify favorites.';
    END IF;
  END IF;

  -- Always stamp authoritative server time
  NEW.created_at := timezone('utc', now());

  -- Allow idempotent `INSERT ... ON CONFLICT DO NOTHING` retries even at cap
  IF EXISTS (
    SELECT 1
    FROM public.provider_favorites pf
    WHERE pf.user_id = NEW.user_id
      AND pf.provider_id = NEW.provider_id
  ) THEN
    RETURN NEW;
  END IF;

  -- Enforce reasonable per-user cap for genuinely new favorites
  SELECT count(*)::integer
  INTO v_existing_count
  FROM public.provider_favorites pf
  WHERE pf.user_id = NEW.user_id;

  IF v_existing_count >= v_max_favorites_per_user THEN
    RAISE EXCEPTION 'FAVORITES_LIMIT_REACHED: Maximum saved providers limit (%) reached.', v_max_favorites_per_user;
  END IF;

  RETURN NEW;
END;
$$;

REVOKE ALL ON FUNCTION public.guard_provider_favorites_integrity() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_provider_favorites_guard_integrity ON public.provider_favorites;
CREATE TRIGGER trg_provider_favorites_guard_integrity
  BEFORE INSERT OR UPDATE ON public.provider_favorites
  FOR EACH ROW
  EXECUTE FUNCTION public.guard_provider_favorites_integrity();

COMMIT;
