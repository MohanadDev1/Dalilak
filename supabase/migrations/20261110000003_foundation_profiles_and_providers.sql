-- ============================================================================
-- Migration: 20261110000003_foundation_profiles_and_providers.sql
-- Purpose:   Implement shared user identity (`profiles`) separated from
--            professional provider identity (`provider_profiles`) so a single
--            account can act as both service seeker and service provider.
-- ============================================================================

BEGIN;

-- Ensure `auth` schema and `auth.users` reference table exist when running in
-- standalone PostgreSQL validation environments outside Supabase Cloud.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'auth') THEN
    CREATE SCHEMA auth;
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'auth' AND table_name = 'users'
  ) THEN
    CREATE TABLE auth.users (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text UNIQUE,
      raw_user_meta_data jsonb NOT NULL DEFAULT '{}'::jsonb,
      created_at timestamptz NOT NULL DEFAULT timezone('utc', now())
    );
  END IF;
END
$$;

-- 1. General User Profiles (Shared Identity 1:1 with `auth.users`)
CREATE TABLE IF NOT EXISTS public.profiles (
  id uuid PRIMARY KEY,
  full_name text NOT NULL,
  avatar_url text NULL,
  phone text NULL,
  location_id uuid NULL,
  role public.platform_role NOT NULL DEFAULT 'user',
  preferred_locale text NOT NULL DEFAULT 'ar',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_profiles_auth_user
    FOREIGN KEY (id)
    REFERENCES auth.users (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_profiles_location
    FOREIGN KEY (location_id)
    REFERENCES public.locations (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_profiles_full_name_length
    CHECK (char_length(btrim(full_name)) BETWEEN 2 AND 120),
  CONSTRAINT chk_profiles_preferred_locale
    CHECK (preferred_locale IN ('ar', 'en')),
  CONSTRAINT chk_profiles_phone_format
    CHECK (phone IS NULL OR phone ~ '^\+?[0-9]{7,15}$')
);

CREATE INDEX IF NOT EXISTS idx_profiles_location_id
  ON public.profiles (location_id);

CREATE INDEX IF NOT EXISTS idx_profiles_role
  ON public.profiles (role);

CREATE INDEX IF NOT EXISTS idx_profiles_is_active
  ON public.profiles (is_active);

CREATE TRIGGER trg_profiles_updated_at
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.profiles IS
  'General user account profile linked 1:1 to auth.users. Every account acts as a service seeker by default and may optionally activate a provider_profiles row.';

-- Automatically provision a `public.profiles` row when a new `auth.users` row is inserted
CREATE OR REPLACE FUNCTION public.handle_new_auth_user()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_full_name text;
  v_locale text;
BEGIN
  v_full_name := COALESCE(
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'full_name'), ''),
    NULLIF(btrim(split_part(COALESCE(NEW.email, ''), '@', 1)), ''),
    'MASARIK User'
  );

  IF char_length(v_full_name) < 2 THEN
    v_full_name := 'MASARIK User';
  END IF;

  v_locale := COALESCE(NEW.raw_user_meta_data ->> 'preferred_locale', 'ar');
  IF v_locale NOT IN ('ar', 'en') THEN
    v_locale := 'ar';
  END IF;

  INSERT INTO public.profiles (id, full_name, avatar_url, preferred_locale)
  VALUES (
    NEW.id,
    left(v_full_name, 120),
    NULLIF(btrim(NEW.raw_user_meta_data ->> 'avatar_url'), ''),
    v_locale
  )
  ON CONFLICT (id) DO NOTHING;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_new_auth_user();

-- 2. Professional Provider Profiles (1:1 Optional Extension of `public.profiles`)
CREATE TABLE IF NOT EXISTS public.provider_profiles (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL,
  slug text NOT NULL,
  display_name text NOT NULL,
  headline_ar text NULL,
  headline_en text NULL,
  bio_ar text NULL,
  bio_en text NULL,
  primary_category_id uuid NULL,
  location_id uuid NULL,
  years_of_experience smallint NOT NULL DEFAULT 0,
  verification_status public.provider_verification_status NOT NULL DEFAULT 'unverified',
  verified_at timestamptz NULL,
  is_available boolean NOT NULL DEFAULT true,
  is_published boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT uq_provider_profiles_user_id UNIQUE (user_id),
  CONSTRAINT uq_provider_profiles_slug UNIQUE (slug),
  CONSTRAINT fk_provider_profiles_user
    FOREIGN KEY (user_id)
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_provider_profiles_primary_category
    FOREIGN KEY (primary_category_id)
    REFERENCES public.categories (id)
    ON DELETE SET NULL,
  CONSTRAINT fk_provider_profiles_location
    FOREIGN KEY (location_id)
    REFERENCES public.locations (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_provider_profiles_slug_format
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_provider_profiles_display_name
    CHECK (char_length(btrim(display_name)) BETWEEN 2 AND 120),
  CONSTRAINT chk_provider_profiles_experience_range
    CHECK (years_of_experience BETWEEN 0 AND 70),
  CONSTRAINT chk_provider_profiles_verified_timestamp
    CHECK (
      (verification_status = 'verified' AND verified_at IS NOT NULL)
      OR (verification_status <> 'verified' AND verified_at IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_provider_profiles_primary_category_id
  ON public.provider_profiles (primary_category_id);

CREATE INDEX IF NOT EXISTS idx_provider_profiles_location_id
  ON public.provider_profiles (location_id);

CREATE INDEX IF NOT EXISTS idx_provider_profiles_marketplace_filter
  ON public.provider_profiles (is_published, is_available, verification_status);

CREATE INDEX IF NOT EXISTS idx_provider_profiles_display_name_trgm
  ON public.provider_profiles
  USING gin (display_name gin_trgm_ops);

CREATE TRIGGER trg_provider_profiles_updated_at
  BEFORE UPDATE ON public.provider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.provider_profiles IS
  'Professional service provider profile linked 1:1 to public.profiles(id) via user_id. Enables any user account to become a provider without creating a second account.';

COMMIT;
