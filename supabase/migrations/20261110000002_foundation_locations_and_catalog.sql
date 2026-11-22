-- ============================================================================
-- Migration: 20261110000002_foundation_locations_and_catalog.sql
-- Purpose:   Create normalized geographic hierarchy (`locations`) and
--            two-tier service taxonomy (`categories`, `subcategories`).
-- ============================================================================

BEGIN;

-- 1. Geographic Locations (Cities / Governorates & Administrative Districts)
CREATE TABLE IF NOT EXISTS public.locations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  parent_id uuid NULL,
  level public.location_level NOT NULL,
  slug text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  country_code char(2) NOT NULL DEFAULT 'YE',
  latitude numeric(9, 6) NULL,
  longitude numeric(9, 6) NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT uq_locations_slug UNIQUE (slug),
  CONSTRAINT fk_locations_parent
    FOREIGN KEY (parent_id)
    REFERENCES public.locations (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_locations_no_self_parent
    CHECK (parent_id IS NULL OR parent_id <> id),
  CONSTRAINT chk_locations_hierarchy_level
    CHECK (
      (level = 'city' AND parent_id IS NULL)
      OR (level = 'district' AND parent_id IS NOT NULL)
    ),
  CONSTRAINT chk_locations_slug_format
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_locations_name_ar_nonempty
    CHECK (char_length(btrim(name_ar)) >= 2),
  CONSTRAINT chk_locations_name_en_nonempty
    CHECK (char_length(btrim(name_en)) >= 2),
  CONSTRAINT chk_locations_country_code
    CHECK (country_code ~ '^[A-Z]{2}$'),
  CONSTRAINT chk_locations_coordinates
    CHECK (
      (latitude IS NULL AND longitude IS NULL)
      OR (
        latitude IS NOT NULL
        AND longitude IS NOT NULL
        AND latitude BETWEEN -90 AND 90
        AND longitude BETWEEN -180 AND 180
      )
    )
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_city_name_ar
  ON public.locations (name_ar)
  WHERE parent_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_city_name_en
  ON public.locations (name_en)
  WHERE parent_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_district_parent_name_ar
  ON public.locations (parent_id, name_ar)
  WHERE parent_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_locations_district_parent_name_en
  ON public.locations (parent_id, name_en)
  WHERE parent_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_locations_parent_id
  ON public.locations (parent_id);

CREATE INDEX IF NOT EXISTS idx_locations_level_active_sort
  ON public.locations (level, is_active, sort_order);

CREATE TRIGGER trg_locations_updated_at
  BEFORE UPDATE ON public.locations
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.locations IS
  'Hierarchical geographic areas supporting cities/governorates (level=city) and smaller administrative areas/districts (level=district).';

-- 2. Service Categories (Top-Level Taxonomy)
CREATE TABLE IF NOT EXISTS public.categories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  slug text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  description_ar text NULL,
  description_en text NULL,
  icon_name text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT uq_categories_slug UNIQUE (slug),
  CONSTRAINT uq_categories_name_ar UNIQUE (name_ar),
  CONSTRAINT uq_categories_name_en UNIQUE (name_en),
  CONSTRAINT chk_categories_slug_format
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_categories_name_ar_nonempty
    CHECK (char_length(btrim(name_ar)) >= 2),
  CONSTRAINT chk_categories_name_en_nonempty
    CHECK (char_length(btrim(name_en)) >= 2)
);

CREATE INDEX IF NOT EXISTS idx_categories_active_sort
  ON public.categories (is_active, sort_order);

CREATE TRIGGER trg_categories_updated_at
  BEFORE UPDATE ON public.categories
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.categories IS
  'Top-level marketplace service categories with bilingual Arabic and English labels.';

-- 3. Service Subcategories (Second-Level Specializations)
CREATE TABLE IF NOT EXISTS public.subcategories (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  category_id uuid NOT NULL,
  slug text NOT NULL,
  name_ar text NOT NULL,
  name_en text NOT NULL,
  description_ar text NULL,
  description_en text NULL,
  sort_order integer NOT NULL DEFAULT 0,
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT uq_subcategories_slug UNIQUE (slug),
  -- Composite unique key enabling strict composite FK validation from `services(subcategory_id, category_id)`
  CONSTRAINT uq_subcategories_id_category UNIQUE (id, category_id),
  CONSTRAINT uq_subcategories_category_name_ar UNIQUE (category_id, name_ar),
  CONSTRAINT uq_subcategories_category_name_en UNIQUE (category_id, name_en),
  CONSTRAINT fk_subcategories_category
    FOREIGN KEY (category_id)
    REFERENCES public.categories (id)
    ON DELETE RESTRICT,
  CONSTRAINT chk_subcategories_slug_format
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_subcategories_name_ar_nonempty
    CHECK (char_length(btrim(name_ar)) >= 2),
  CONSTRAINT chk_subcategories_name_en_nonempty
    CHECK (char_length(btrim(name_en)) >= 2)
);

CREATE INDEX IF NOT EXISTS idx_subcategories_category_active_sort
  ON public.subcategories (category_id, is_active, sort_order);

CREATE TRIGGER trg_subcategories_updated_at
  BEFORE UPDATE ON public.subcategories
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.subcategories IS
  'Specialized subcategories belonging to a parent category. Composite key (id, category_id) enforces category-subcategory consistency on services.';

COMMIT;
