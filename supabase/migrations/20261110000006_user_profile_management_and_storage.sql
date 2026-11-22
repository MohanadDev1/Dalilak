-- ============================================================================
-- Migration: 20261110000006_user_profile_management_and_storage.sql
-- Purpose:   Extend `public.profiles` for general user profile management
--            (biography, city, area, contact privacy settings), seed Yemeni
--            geographic locations, update `public.public_profiles`, and
--            configure the `avatars` Supabase Storage bucket with RLS policies.
-- ============================================================================

BEGIN;

-- 1. Extend `public.profiles` with general profile & contact privacy columns
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS bio text NULL,
  ADD COLUMN IF NOT EXISTS city text NULL,
  ADD COLUMN IF NOT EXISTS area text NULL,
  ADD COLUMN IF NOT EXISTS contact_email text NULL,
  ADD COLUMN IF NOT EXISTS is_phone_visible boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS is_email_visible boolean NOT NULL DEFAULT false;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_bio_length'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_bio_length
      CHECK (bio IS NULL OR char_length(btrim(bio)) <= 500);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_city_length'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_city_length
      CHECK (city IS NULL OR char_length(btrim(city)) BETWEEN 2 AND 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_area_length'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_area_length
      CHECK (area IS NULL OR char_length(btrim(area)) BETWEEN 2 AND 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_profiles_contact_email_format'
  ) THEN
    ALTER TABLE public.profiles
      ADD CONSTRAINT chk_profiles_contact_email_format
      CHECK (
        contact_email IS NULL
        OR (
          char_length(btrim(contact_email)) BETWEEN 3 AND 254
          AND contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'
        )
      );
  END IF;
END
$$;

-- 2. Update `public.public_profiles` view (never exposes phone, contact_email, role, or privacy flags)
CREATE OR REPLACE VIEW public.public_profiles AS
SELECT
  p.id,
  p.full_name,
  p.avatar_url,
  p.location_id,
  p.created_at,
  p.bio,
  p.city,
  p.area
FROM public.profiles p
WHERE p.is_active = true;

COMMENT ON VIEW public.public_profiles IS
  'Sanitized public projection of public.profiles. Excludes private contact details (phone, contact_email), privacy flags, roles, and locale preferences.';

-- 3. Seed Foundational Cities & Administrative Areas in `public.locations`
INSERT INTO public.locations (level, slug, name_ar, name_en, country_code, sort_order, is_active)
VALUES
  ('city', 'sanaa', 'صنعاء', 'Sana''a', 'YE', 1, true),
  ('city', 'aden', 'عدن', 'Aden', 'YE', 2, true),
  ('city', 'taiz', 'تعز', 'Taiz', 'YE', 3, true),
  ('city', 'hadramaut', 'حضرموت', 'Hadramaut', 'YE', 4, true),
  ('city', 'ibb', 'إب', 'Ibb', 'YE', 5, true),
  ('city', 'hudaydah', 'الحديدة', 'Al Hudaydah', 'YE', 6, true),
  ('city', 'marib', 'مأرب', 'Marib', 'YE', 7, true),
  ('city', 'dhamar', 'ذمار', 'Dhamar', 'YE', 8, true)
ON CONFLICT (slug) DO NOTHING;

-- Seed districts/areas linked to their parent cities
DO $$
DECLARE
  v_sanaa_id uuid;
  v_aden_id uuid;
  v_taiz_id uuid;
  v_hadramaut_id uuid;
  v_ibb_id uuid;
BEGIN
  SELECT id INTO v_sanaa_id FROM public.locations WHERE slug = 'sanaa' AND level = 'city';
  SELECT id INTO v_aden_id FROM public.locations WHERE slug = 'aden' AND level = 'city';
  SELECT id INTO v_taiz_id FROM public.locations WHERE slug = 'taiz' AND level = 'city';
  SELECT id INTO v_hadramaut_id FROM public.locations WHERE slug = 'hadramaut' AND level = 'city';
  SELECT id INTO v_ibb_id FROM public.locations WHERE slug = 'ibb' AND level = 'city';

  IF v_sanaa_id IS NOT NULL THEN
    INSERT INTO public.locations (parent_id, level, slug, name_ar, name_en, sort_order)
    VALUES
      (v_sanaa_id, 'district', 'sanaa-al-sabeen', 'مديرية السبعين', 'Al-Sabeen District', 1),
      (v_sanaa_id, 'district', 'sanaa-maeen', 'مديرية معين', 'Ma''een District', 2),
      (v_sanaa_id, 'district', 'sanaa-al-wahdah', 'مديرية الوحدة', 'Al-Wahdah District', 3),
      (v_sanaa_id, 'district', 'sanaa-al-tahrir', 'مديرية التحرير', 'Al-Tahrir District', 4),
      (v_sanaa_id, 'district', 'sanaa-shuub', 'مديرية شعوب', 'Shu''ub District', 5)
    ON CONFLICT (slug) DO NOTHING;
  END IF;

  IF v_aden_id IS NOT NULL THEN
    INSERT INTO public.locations (parent_id, level, slug, name_ar, name_en, sort_order)
    VALUES
      (v_aden_id, 'district', 'aden-khormaksar', 'خور مكسر', 'Khormaksar', 1),
      (v_aden_id, 'district', 'aden-al-mansoora', 'المنصورة', 'Al-Mansoora', 2),
      (v_aden_id, 'district', 'aden-crater', 'كريتر (صيرة)', 'Crater (Sirah)', 3),
      (v_aden_id, 'district', 'aden-al-mualla', 'المعلا', 'Al-Mualla', 4),
      (v_aden_id, 'district', 'aden-sheikh-othman', 'الشيخ عثمان', 'Sheikh Othman', 5)
    ON CONFLICT (slug) DO NOTHING;
  END IF;

  IF v_taiz_id IS NOT NULL THEN
    INSERT INTO public.locations (parent_id, level, slug, name_ar, name_en, sort_order)
    VALUES
      (v_taiz_id, 'district', 'taiz-al-qahirah', 'مديرية القاهرة', 'Al-Qahirah District', 1),
      (v_taiz_id, 'district', 'taiz-al-mudhaffar', 'مديرية المظفر', 'Al-Mudhaffar District', 2),
      (v_taiz_id, 'district', 'taiz-salh', 'مديرية صالة', 'Salh District', 3)
    ON CONFLICT (slug) DO NOTHING;
  END IF;

  IF v_hadramaut_id IS NOT NULL THEN
    INSERT INTO public.locations (parent_id, level, slug, name_ar, name_en, sort_order)
    VALUES
      (v_hadramaut_id, 'district', 'hadramaut-mukalla', 'المكلا', 'Al-Mukalla', 1),
      (v_hadramaut_id, 'district', 'hadramaut-seiyun', 'سيئون', 'Seiyun', 2),
      (v_hadramaut_id, 'district', 'hadramaut-tarim', 'تريم', 'Tarim', 3)
    ON CONFLICT (slug) DO NOTHING;
  END IF;

  IF v_ibb_id IS NOT NULL THEN
    INSERT INTO public.locations (parent_id, level, slug, name_ar, name_en, sort_order)
    VALUES
      (v_ibb_id, 'district', 'ibb-al-dhihar', 'مديرية الظهار', 'Al-Dhihar District', 1),
      (v_ibb_id, 'district', 'ibb-al-mashannah', 'مديرية المشنة', 'Al-Mashannah District', 2)
    ON CONFLICT (slug) DO NOTHING;
  END IF;
END
$$;

-- 4. Configure Supabase Storage `avatars` Bucket and Owner-Scoped RLS Policies
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'avatars',
      'avatars',
      true,
      2097152, -- 2 MB
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE
    SET
      public = EXCLUDED.public,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "avatars_select_public" ON storage.objects;
    CREATE POLICY "avatars_select_public"
      ON storage.objects
      FOR SELECT
      USING (bucket_id = 'avatars');

    DROP POLICY IF EXISTS "avatars_insert_own_folder" ON storage.objects;
    CREATE POLICY "avatars_insert_own_folder"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "avatars_update_own_folder" ON storage.objects;
    CREATE POLICY "avatars_update_own_folder"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "avatars_delete_own_folder" ON storage.objects;
    CREATE POLICY "avatars_delete_own_folder"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'avatars'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );
  END IF;
END
$$;

COMMIT;
