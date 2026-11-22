-- ============================================================================
-- Migration: 016_create_portfolio_items.sql
-- Purpose:   Implement Provider Portfolio Management (TASK T-016):
--            1. Create `public.portfolio_items` table with RLS
--            2. Link portfolio items to `public.provider_profiles`
--            3. Add indexes for provider filtering, visibility, and ordering
--            4. Configure `portfolio` Supabase Storage bucket with RLS policies
-- ============================================================================

BEGIN;

-- 1. Create `public.portfolio_items` table
CREATE TABLE IF NOT EXISTS public.portfolio_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  title text NOT NULL,
  description text NULL,
  image_url text NOT NULL,
  is_published boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_portfolio_items_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT chk_portfolio_items_title_length
    CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  CONSTRAINT chk_portfolio_items_description_length
    CHECK (description IS NULL OR char_length(btrim(description)) <= 2000),
  CONSTRAINT chk_portfolio_items_image_url_not_empty
    CHECK (char_length(btrim(image_url)) > 0)
);

COMMENT ON TABLE public.portfolio_items IS
  'Work samples, case studies, and completed projects showcased on provider profiles.';

-- 2. Indexes for efficient lookup, owner filtering, and public catalog rendering
CREATE INDEX IF NOT EXISTS idx_portfolio_items_provider_id
  ON public.portfolio_items (provider_id);

CREATE INDEX IF NOT EXISTS idx_portfolio_items_provider_published
  ON public.portfolio_items (provider_id, is_published);

CREATE INDEX IF NOT EXISTS idx_portfolio_items_created_at
  ON public.portfolio_items (created_at DESC);

-- 3. Automatic updated_at trigger
DROP TRIGGER IF EXISTS trg_portfolio_items_updated_at ON public.portfolio_items;
CREATE TRIGGER trg_portfolio_items_updated_at
  BEFORE UPDATE ON public.portfolio_items
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- 4. Enable Row Level Security (RLS)
ALTER TABLE public.portfolio_items ENABLE ROW LEVEL SECURITY;

-- 5. Row Level Security Policies
-- Public visitors can read published items whose provider profile is published.
-- The owning provider can read all their own items (both published and drafts).
-- Moderators/admins have read access for auditing.
DROP POLICY IF EXISTS "portfolio_items_select" ON public.portfolio_items;
CREATE POLICY "portfolio_items_select"
  ON public.portfolio_items
  FOR SELECT
  USING (
    (
      is_published = true
      AND EXISTS (
        SELECT 1
        FROM public.provider_profiles pp
        WHERE pp.id = portfolio_items.provider_id
          AND pp.is_published = true
      )
    )
    OR EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

-- Only the provider owner can insert portfolio items linked to their provider profile.
DROP POLICY IF EXISTS "portfolio_items_insert_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_insert_owner"
  ON public.portfolio_items
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = auth.uid()
    )
  );

-- Only the provider owner can update their own portfolio items.
DROP POLICY IF EXISTS "portfolio_items_update_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_update_owner"
  ON public.portfolio_items
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

-- Only the provider owner can delete their own portfolio items (or admins).
DROP POLICY IF EXISTS "portfolio_items_delete_owner" ON public.portfolio_items;
CREATE POLICY "portfolio_items_delete_owner"
  ON public.portfolio_items
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = portfolio_items.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_admin()
  );

-- 6. Configure Supabase Storage `portfolio` Bucket & RLS Policies
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'portfolio',
      'portfolio',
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
    DROP POLICY IF EXISTS "portfolio_select_public" ON storage.objects;
    CREATE POLICY "portfolio_select_public"
      ON storage.objects
      FOR SELECT
      USING (bucket_id = 'portfolio');

    DROP POLICY IF EXISTS "portfolio_insert_owner" ON storage.objects;
    CREATE POLICY "portfolio_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'portfolio'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "portfolio_update_owner" ON storage.objects;
    CREATE POLICY "portfolio_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'portfolio'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'portfolio'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "portfolio_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "portfolio_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'portfolio'
        AND (
          (storage.foldername(name))[1] = auth.uid()::text
          OR public.is_admin()
        )
      );
  END IF;
END
$$;

COMMIT;
