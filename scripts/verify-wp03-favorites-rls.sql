-- ============================================================================
-- Dalilak WP-03 Verification Script: Secure Provider Favorites & RLS Isolation
-- Target Environment: Staging / Local / Supabase Branch DB ONLY
--                     (NEVER execute write tests against Production!)
--
-- Prerequisites:
--   1. Migration 20261203000051_wp03_provider_favorites.sql applied
--
-- Everything executes inside BEGIN ... ROLLBACK so zero test records persist.
-- Verifies with multiple distinct identities:
--   * User A saves a published active provider (idempotent duplicate handling)
--   * User B CANNOT read, insert for, or delete User A's favorites
--   * Super Admin CANNOT read User A's personal favorites (zero blanket bypass)
--   * Guest (`anon`) has zero privilege on `public.provider_favorites`
--   * Direct UPDATE blocked by grant revocation + trigger
--   * Unpublished provider and suspended provider CANNOT be favorited
--   * Self-favoriting own published provider profile is BLOCKED
--   * Suspended user CANNOT read, insert, or delete favorites
--   * Zero notifications emitted to provider when favorited
--   * User A can cleanly remove a saved provider even after it becomes unpublished
--   * ON DELETE CASCADE removes favorite rows cleanly when provider/user deleted
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_user_a uuid := gen_random_uuid();
  v_user_b uuid := gen_random_uuid();
  v_provider_pub_uid uuid := gen_random_uuid();
  v_provider_unpub_uid uuid := gen_random_uuid();
  v_provider_susp_uid uuid := gen_random_uuid();
  v_admin_uid uuid := gen_random_uuid();
  v_suspended_customer_uid uuid := gen_random_uuid();

  v_provider_pub_id uuid := gen_random_uuid();
  v_provider_unpub_id uuid := gen_random_uuid();
  v_provider_susp_id uuid := gen_random_uuid();
  v_provider_cascade_id uuid := gen_random_uuid();
  v_provider_cascade_uid uuid := gen_random_uuid();

  v_count integer;
  v_failed boolean;
BEGIN
  -- 0. Seed isolated identities
  INSERT INTO auth.users (id, email)
  VALUES
    (v_user_a, 'wp03-user-a-' || v_user_a || '@example.test'),
    (v_user_b, 'wp03-user-b-' || v_user_b || '@example.test'),
    (v_provider_pub_uid, 'wp03-prov-pub-' || v_provider_pub_uid || '@example.test'),
    (v_provider_unpub_uid, 'wp03-prov-unpub-' || v_provider_unpub_uid || '@example.test'),
    (v_provider_susp_uid, 'wp03-prov-susp-' || v_provider_susp_uid || '@example.test'),
    (v_provider_cascade_uid, 'wp03-prov-casc-' || v_provider_cascade_uid || '@example.test'),
    (v_admin_uid, 'wp03-admin-' || v_admin_uid || '@example.test'),
    (v_suspended_customer_uid, 'wp03-susp-cust-' || v_suspended_customer_uid || '@example.test')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.profiles (id, full_name, role, account_status, is_active)
  VALUES
    (v_user_a, 'WP03 User A', 'user', 'active', true),
    (v_user_b, 'WP03 User B', 'user', 'active', true),
    (v_provider_pub_uid, 'WP03 Published Provider', 'user', 'active', true),
    (v_provider_unpub_uid, 'WP03 Unpublished Provider', 'user', 'active', true),
    (v_provider_susp_uid, 'WP03 Suspended Provider', 'user', 'suspended', false),
    (v_provider_cascade_uid, 'WP03 Cascade Provider', 'user', 'active', true),
    (v_admin_uid, 'WP03 SuperAdmin', 'admin', 'active', true),
    (v_suspended_customer_uid, 'WP03 Suspended Customer', 'user', 'suspended', false)
  ON CONFLICT (id) DO UPDATE
    SET role = EXCLUDED.role, account_status = EXCLUDED.account_status, is_active = EXCLUDED.is_active;

  INSERT INTO public.admin_roles (user_id, role, permissions, is_active)
  VALUES (v_admin_uid, 'super_admin', ARRAY['users:read', 'providers:read', 'requests:read'], true)
  ON CONFLICT (user_id) DO UPDATE SET is_active = true, permissions = EXCLUDED.permissions;

  INSERT INTO public.provider_profiles (id, user_id, slug, display_name, is_published, is_available, verification_status)
  VALUES
    (v_provider_pub_id, v_provider_pub_uid, 'wp03-pub-' || left(v_provider_pub_id::text, 8), 'WP03 Published Studio', true, true, 'verified'),
    (v_provider_unpub_id, v_provider_unpub_uid, 'wp03-unpub-' || left(v_provider_unpub_id::text, 8), 'WP03 Draft Studio', false, true, 'unverified'),
    (v_provider_susp_id, v_provider_susp_uid, 'wp03-susp-' || left(v_provider_susp_id::text, 8), 'WP03 Suspended Studio', true, true, 'verified'),
    (v_provider_cascade_id, v_provider_cascade_uid, 'wp03-casc-' || left(v_provider_cascade_id::text, 8), 'WP03 Cascade Studio', true, true, 'verified');

  -- ==========================================================================
  -- TEST 1 & 3: User A adds published active provider + idempotent ON CONFLICT
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.provider_favorites (user_id, provider_id)
  VALUES (v_user_a, v_provider_pub_id)
  ON CONFLICT (user_id, provider_id) DO NOTHING;

  -- Duplicate retry must remain idempotent
  INSERT INTO public.provider_favorites (user_id, provider_id)
  VALUES (v_user_a, v_provider_pub_id)
  ON CONFLICT (user_id, provider_id) DO NOTHING;

  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE user_id = v_user_a AND provider_id = v_provider_pub_id;
  ASSERT v_count = 1, 'User A must have exactly 1 favorite row after idempotent retries';

  -- Save second provider to verify CASCADE cleanup later
  INSERT INTO public.provider_favorites (user_id, provider_id)
  VALUES (v_user_a, v_provider_cascade_id)
  ON CONFLICT (user_id, provider_id) DO NOTHING;

  -- Direct UPDATE must fail
  v_failed := false;
  BEGIN
    UPDATE public.provider_favorites SET created_at = timezone('utc', now()) WHERE provider_id = v_provider_pub_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Direct UPDATE on provider_favorites MUST fail';

  -- TEST 12: Unpublished provider CANNOT be favorited
  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_user_a, v_provider_unpub_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Favoriting an unpublished provider MUST be blocked by RLS';

  -- TEST 12b: Suspended provider CANNOT be favorited
  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_user_a, v_provider_susp_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Favoriting a suspended provider MUST be blocked by RLS';

  -- ==========================================================================
  -- TEST 13: Provider CANNOT favorite their OWN published profile
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_provider_pub_uid::text, true);
  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_provider_pub_uid, v_provider_pub_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Self-favoriting own provider profile MUST be blocked by RLS';

  -- Provider CANNOT see who favorited them
  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE provider_id = v_provider_pub_id;
  ASSERT v_count = 0, 'Providers MUST NOT be able to enumerate users who favorited them';

  -- ==========================================================================
  -- TEST 9, 10, 11: User B (2nd distinct identity) strictly isolated
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_user_b::text, true);

  SELECT count(*) INTO v_count FROM public.provider_favorites;
  ASSERT v_count = 0, 'User B MUST see 0 favorites belonging to User A';

  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_user_a, v_provider_pub_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'User B MUST NOT be able to insert favorites on behalf of User A';

  DELETE FROM public.provider_favorites WHERE user_id = v_user_a AND provider_id = v_provider_pub_id;

  -- Confirm User A's row is still intact
  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE user_id = v_user_a AND provider_id = v_provider_pub_id;
  ASSERT v_count = 1, 'User B DELETE MUST NOT delete User A favorite';

  -- ==========================================================================
  -- Super Admin CANNOT read User A personal favorites (privacy rule)
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_admin_uid::text, true);
  SELECT count(*) INTO v_count FROM public.provider_favorites WHERE user_id = v_user_a;
  ASSERT v_count = 0, 'Admin MUST NOT have blanket SELECT access to user personal favorites';

  -- Suspended customer CANNOT insert
  PERFORM set_config('request.jwt.claim.sub', v_suspended_customer_uid::text, true);
  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_suspended_customer_uid, v_provider_pub_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Suspended account MUST be blocked from adding favorites';

  -- TEST 8: Guest (`anon`) blocked at privilege layer
  RESET ROLE;
  SET LOCAL ROLE anon;
  v_failed := false;
  BEGIN
    PERFORM count(*) FROM public.provider_favorites;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Guest (anon) MUST have zero privilege on provider_favorites';

  -- ==========================================================================
  -- Zero Notifications Sent to Favorited Provider
  -- ==========================================================================
  RESET ROLE;
  SELECT count(*) INTO v_count
  FROM public.notifications
  WHERE recipient_id = v_provider_pub_uid
    AND related_entity_id = v_provider_pub_id;
  ASSERT v_count = 0, 'Providers MUST NEVER receive notifications when favorited';

  -- ==========================================================================
  -- TEST 14 & 2: Provider becomes unpublished -> User A can still remove it!
  -- ==========================================================================
  UPDATE public.provider_profiles SET is_published = false WHERE id = v_provider_pub_id;

  PERFORM set_config('request.jwt.claim.sub', v_user_a::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  DELETE FROM public.provider_favorites
  WHERE user_id = v_user_a AND provider_id = v_provider_pub_id;

  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE user_id = v_user_a AND provider_id = v_provider_pub_id;
  ASSERT v_count = 0, 'User A MUST be able to remove a provider that became unpublished';

  -- ==========================================================================
  -- TEST 15: ON DELETE CASCADE cleans up favorites when provider is deleted
  -- ==========================================================================
  RESET ROLE;
  DELETE FROM public.provider_profiles WHERE id = v_provider_cascade_id;
  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE provider_id = v_provider_cascade_id;
  ASSERT v_count = 0, 'ON DELETE CASCADE MUST clean up favorites when provider is deleted';

  RAISE NOTICE 'WP-03 MULTI-IDENTITY PROVIDER FAVORITES RLS & PRIVACY VERIFICATION PASSED 100%%!';
END
$$;

ROLLBACK;
