-- ============================================================================
-- Migration: 20261110000009_services_management.sql
-- Purpose:   Implement Services Management (TASK T-010):
--            1. Create `public.service_publication_status` ENUM
--               ('draft', 'published', 'inactive')
--            2. Extend `public.services` with `status`, `pricing_unit`,
--               `delivery_type` ('in_person', 'remote', 'both'),
--               `city`, `area`, and `cover_image_url`
--            3. Keep `is_active` synchronized with `status = 'published'`
--            4. Update RLS policies on `public.services` so public visitors
--               can view published services (`status = 'published'`), while
--               providers can only create, edit, deactivate, or delete
--               services they own
--            5. Configure `service-images` Supabase Storage bucket with
--               owner-scoped RLS policies
-- ============================================================================

BEGIN;

-- 1. Create `public.service_publication_status` ENUM ('draft', 'published', 'inactive')
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'service_publication_status') THEN
    CREATE TYPE public.service_publication_status AS ENUM (
      'draft',
      'published',
      'inactive'
    );
  END IF;
END
$$;

-- 2. Extend `public.services` with T-010 columns
ALTER TABLE public.services
  ADD COLUMN IF NOT EXISTS status public.service_publication_status NOT NULL DEFAULT 'draft',
  ADD COLUMN IF NOT EXISTS pricing_unit text NULL,
  ADD COLUMN IF NOT EXISTS delivery_type public.provider_delivery_preference NOT NULL DEFAULT 'both',
  ADD COLUMN IF NOT EXISTS city text NULL,
  ADD COLUMN IF NOT EXISTS area text NULL,
  ADD COLUMN IF NOT EXISTS cover_image_url text NULL;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_pricing_unit_length'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT chk_services_pricing_unit_length
      CHECK (pricing_unit IS NULL OR char_length(btrim(pricing_unit)) BETWEEN 1 AND 60);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_city_length'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT chk_services_city_length
      CHECK (city IS NULL OR char_length(btrim(city)) BETWEEN 2 AND 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_services_area_length'
  ) THEN
    ALTER TABLE public.services
      ADD CONSTRAINT chk_services_area_length
      CHECK (area IS NULL OR char_length(btrim(area)) BETWEEN 2 AND 100);
  END IF;
END
$$;

-- 3. Synchronize `is_active` boolean with `status = 'published'`
CREATE OR REPLACE FUNCTION public.sync_service_publication_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.is_active := (NEW.status = 'published');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_services_sync_publication_status ON public.services;
CREATE TRIGGER trg_services_sync_publication_status
  BEFORE INSERT OR UPDATE ON public.services
  FOR EACH ROW
  EXECUTE FUNCTION public.sync_service_publication_status();

CREATE INDEX IF NOT EXISTS idx_services_status_category_created
  ON public.services (status, category_id, created_at DESC);

-- 4. Update Row Level Security (RLS) Policies on `public.services`
ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "services_select_active_published_or_owner_or_staff" ON public.services;
CREATE POLICY "services_select_active_published_or_owner_or_staff"
  ON public.services
  FOR SELECT
  USING (
    status = 'published'
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "services_insert_provider_owner" ON public.services;
CREATE POLICY "services_insert_provider_owner"
  ON public.services
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
  );

DROP POLICY IF EXISTS "services_update_provider_owner_or_staff" ON public.services;
CREATE POLICY "services_update_provider_owner_or_staff"
  ON public.services
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "services_delete_provider_owner_or_admin" ON public.services;
CREATE POLICY "services_delete_provider_owner_or_admin"
  ON public.services
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = services.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_admin()
  );

-- 5. Configure `service-images` Supabase Storage Bucket & Policies
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'service-images',
      'service-images',
      true,
      5242880, -- 5 MB
      ARRAY['image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE
    SET
      public = true,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "service_images_select_public" ON storage.objects;
    CREATE POLICY "service_images_select_public"
      ON storage.objects
      FOR SELECT
      USING (bucket_id = 'service-images');

    DROP POLICY IF EXISTS "service_images_insert_owner" ON storage.objects;
    CREATE POLICY "service_images_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'service-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "service_images_update_owner" ON storage.objects;
    CREATE POLICY "service_images_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'service-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'service-images'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "service_images_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "service_images_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'service-images'
        AND (
          (storage.foldername(name))[1] = auth.uid()::text
          OR public.is_admin()
        )
      );
  END IF;
END
$$;

COMMIT;
