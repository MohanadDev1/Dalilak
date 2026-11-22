-- ============================================================================
-- Migration: 20261110000007_provider_profile_management.sql
-- Purpose:   Implement complete Provider Profile Management (T-008):
--            1. `provider_delivery_preference` ENUM ('in_person', 'remote', 'both')
--            2. `qualification_type` & `qualification_verification_status` ENUMs
--            3. Extend `public.provider_profiles` with specialization, skills,
--               experience summary, city, area, and delivery preference
--            4. Create `public.qualifications` table with RLS and privilege guards
--            5. Seed foundational service categories in `public.categories`
--            6. Configure private `provider-documents` Supabase Storage bucket
-- ============================================================================

BEGIN;

-- 1. Provider Service Delivery Preference & Qualification Enumerations
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'provider_delivery_preference') THEN
    CREATE TYPE public.provider_delivery_preference AS ENUM (
      'in_person',
      'remote',
      'both'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'qualification_type') THEN
    CREATE TYPE public.qualification_type AS ENUM (
      'academic_degree',
      'professional_license',
      'certificate',
      'training'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'qualification_verification_status') THEN
    CREATE TYPE public.qualification_verification_status AS ENUM (
      'pending',
      'verified',
      'rejected'
    );
  END IF;
END
$$;

-- 2. Extend `public.provider_profiles` with T-008 professional profile fields
ALTER TABLE public.provider_profiles
  ADD COLUMN IF NOT EXISTS primary_specialization text NULL,
  ADD COLUMN IF NOT EXISTS skills text[] NOT NULL DEFAULT '{}'::text[],
  ADD COLUMN IF NOT EXISTS experience_summary text NULL,
  ADD COLUMN IF NOT EXISTS city text NULL,
  ADD COLUMN IF NOT EXISTS area text NULL,
  ADD COLUMN IF NOT EXISTS delivery_preference public.provider_delivery_preference NOT NULL DEFAULT 'both';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_provider_profiles_specialization_length'
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_specialization_length
      CHECK (
        primary_specialization IS NULL
        OR char_length(btrim(primary_specialization)) BETWEEN 2 AND 120
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_provider_profiles_experience_summary_length'
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_experience_summary_length
      CHECK (
        experience_summary IS NULL
        OR char_length(btrim(experience_summary)) <= 2000
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_provider_profiles_city_length'
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_city_length
      CHECK (city IS NULL OR char_length(btrim(city)) BETWEEN 2 AND 80);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_provider_profiles_area_length'
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_area_length
      CHECK (area IS NULL OR char_length(btrim(area)) BETWEEN 2 AND 100);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'chk_provider_profiles_skills_limit'
  ) THEN
    ALTER TABLE public.provider_profiles
      ADD CONSTRAINT chk_provider_profiles_skills_limit
      CHECK ( COALESCE(array_length(skills, 1), 0) <= 25 );
  END IF;
END
$$;

-- 3. Create `public.qualifications` Table for Provider Credentials & Private Supporting Documents
CREATE TABLE IF NOT EXISTS public.qualifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  verified_by uuid NULL,
  title text NOT NULL,
  institution_name text NOT NULL,
  credential_type public.qualification_type NOT NULL DEFAULT 'certificate',
  issue_year smallint NULL,
  document_storage_path text NULL,
  document_file_name text NULL,
  verification_status public.qualification_verification_status NOT NULL DEFAULT 'pending',
  verified_at timestamptz NULL,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT fk_qualifications_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_qualifications_verified_by
    FOREIGN KEY (verified_by)
    REFERENCES public.profiles (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_qualifications_title_length
    CHECK (char_length(btrim(title)) BETWEEN 2 AND 160),
  CONSTRAINT chk_qualifications_institution_length
    CHECK (char_length(btrim(institution_name)) BETWEEN 2 AND 160),
  CONSTRAINT chk_qualifications_issue_year
    CHECK (issue_year IS NULL OR issue_year BETWEEN 1950 AND 2100)
);

CREATE INDEX IF NOT EXISTS idx_qualifications_provider_id
  ON public.qualifications (provider_id);

CREATE INDEX IF NOT EXISTS idx_qualifications_verification_status
  ON public.qualifications (verification_status);

DROP TRIGGER IF EXISTS trg_qualifications_updated_at ON public.qualifications;
CREATE TRIGGER trg_qualifications_updated_at
  BEFORE UPDATE ON public.qualifications
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

-- Prevent providers from self-verifying their own qualifications
CREATE OR REPLACE FUNCTION public.protect_qualification_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF auth.uid() IS NOT NULL AND NOT public.is_moderator_or_admin() THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by THEN
      RAISE EXCEPTION 'Unauthorized: only moderators or administrators may change qualification verification status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_protect_qualification_privileged_columns ON public.qualifications;
CREATE TRIGGER trg_protect_qualification_privileged_columns
  BEFORE UPDATE ON public.qualifications
  FOR EACH ROW
  EXECUTE FUNCTION public.protect_qualification_privileged_columns();

-- Enable RLS on `public.qualifications`
ALTER TABLE public.qualifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "qualifications_select_published_provider_or_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_select_published_provider_or_owner_or_staff"
  ON public.qualifications
  FOR SELECT
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND (pp.is_published = true OR pp.user_id = auth.uid())
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "qualifications_insert_provider_owner" ON public.qualifications;
CREATE POLICY "qualifications_insert_provider_owner"
  ON public.qualifications
  FOR INSERT
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = auth.uid()
    )
    AND verification_status = 'pending'
    AND verified_at IS NULL
  );

DROP POLICY IF EXISTS "qualifications_update_provider_owner_or_staff" ON public.qualifications;
CREATE POLICY "qualifications_update_provider_owner_or_staff"
  ON public.qualifications
  FOR UPDATE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  )
  WITH CHECK (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_moderator_or_admin()
  );

DROP POLICY IF EXISTS "qualifications_delete_provider_owner_or_admin" ON public.qualifications;
CREATE POLICY "qualifications_delete_provider_owner_or_admin"
  ON public.qualifications
  FOR DELETE
  USING (
    EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = qualifications.provider_id
        AND pp.user_id = auth.uid()
    )
    OR public.is_admin()
  );

-- Sanitized Public View for Qualifications (strictly omits `document_storage_path` and `document_file_name`)
CREATE OR REPLACE VIEW public.public_qualifications AS
SELECT
  q.id,
  q.provider_id,
  q.title,
  q.institution_name,
  q.credential_type,
  q.issue_year,
  (q.document_storage_path IS NOT NULL) AS has_supporting_document,
  q.verification_status,
  q.verified_at,
  q.created_at
FROM public.qualifications q
JOIN public.provider_profiles pp ON pp.id = q.provider_id
WHERE pp.is_published = true;

COMMENT ON VIEW public.public_qualifications IS
  'Sanitized public projection of provider qualifications. Never exposes private document_storage_path or document_file_name.';

-- 4. Seed Foundational Service Categories (`public.categories`)
INSERT INTO public.categories (slug, name_ar, name_en, description_ar, description_en, icon_name, sort_order, is_active)
VALUES
  (
    'academic-tutoring',
    'التعليم والتدريس الأكاديمي',
    'Academic Tutoring & Education',
    'دروس خصوصية ومراجعة منهجية لطلاب المدارس والجامعات في مختلف التخصصات.',
    'Private tutoring and curriculum support for school and university students.',
    'GraduationCap',
    1,
    true
  ),
  (
    'engineering-consulting',
    'الاستشارات والخدمات الهندسية',
    'Engineering & Technical Consulting',
    'تصميم إنشائي، إشراف هندسي، وحساب كميات للمشاريع السكنية والتجارية.',
    'Structural design, engineering supervision, and quantity surveying.',
    'HardHat',
    2,
    true
  ),
  (
    'architectural-design',
    'التصميم المعماري والنمذجة (BIM)',
    'Architectural Design & BIM Modeling',
    'مخططات معمارية، تصميم داخلي، ونمذجة معلومات البناء.',
    'Architectural plans, interior design, and Building Information Modeling.',
    'Compass',
    3,
    true
  ),
  (
    'software-digital',
    'البرمجة وتطوير الأنظمة الرقمية',
    'Software & Digital Development',
    'تطوير المواقع والتطبيقات، إدارة قواعد البيانات، والحلول التقنية.',
    'Web and mobile development, database architecture, and digital solutions.',
    'Code',
    4,
    true
  ),
  (
    'creative-design',
    'التصميم الجرافيكي والإنتاج الإبداعي',
    'Graphic Design & Creative Media',
    'تصميم الهويات البصرية، المونتاج، والمحتوى الإبداعي.',
    'Brand identity design, video editing, and creative production.',
    'Palette',
    5,
    true
  ),
  (
    'languages-translation',
    'اللغات والترجمة والتحرير اللغوي',
    'Languages, Translation & Proofreading',
    'ترجمة احترافية، تدقيق لغوي للأبحاث، وتعليم اللغات.',
    'Professional translation, academic proofreading, and language instruction.',
    'Languages',
    6,
    true
  )
ON CONFLICT (slug) DO NOTHING;

-- 5. Configure Private `provider-documents` Supabase Storage Bucket & Policies
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'buckets'
  ) THEN
    INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
    VALUES (
      'provider-documents',
      'provider-documents',
      false, -- STRICTLY PRIVATE: never publicly accessible
      5242880, -- 5 MB
      ARRAY['application/pdf', 'image/jpeg', 'image/png', 'image/webp']
    )
    ON CONFLICT (id) DO UPDATE
    SET
      public = false,
      file_size_limit = EXCLUDED.file_size_limit,
      allowed_mime_types = EXCLUDED.allowed_mime_types;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'storage' AND table_name = 'objects'
  ) THEN
    DROP POLICY IF EXISTS "provider_documents_select_owner_or_staff" ON storage.objects;
    CREATE POLICY "provider_documents_select_owner_or_staff"
      ON storage.objects
      FOR SELECT
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND (
          (storage.foldername(name))[1] = auth.uid()::text
          OR public.is_moderator_or_admin()
        )
      );

    DROP POLICY IF EXISTS "provider_documents_insert_owner" ON storage.objects;
    CREATE POLICY "provider_documents_insert_owner"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'provider-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "provider_documents_update_owner" ON storage.objects;
    CREATE POLICY "provider_documents_update_owner"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
      )
      WITH CHECK (
        bucket_id = 'provider-documents'
        AND (storage.foldername(name))[1] = auth.uid()::text
      );

    DROP POLICY IF EXISTS "provider_documents_delete_owner_or_admin" ON storage.objects;
    CREATE POLICY "provider_documents_delete_owner_or_admin"
      ON storage.objects
      FOR DELETE
      TO authenticated
      USING (
        bucket_id = 'provider-documents'
        AND (
          (storage.foldername(name))[1] = auth.uid()::text
          OR public.is_admin()
        )
      );
  END IF;
END
$$;

COMMIT;
