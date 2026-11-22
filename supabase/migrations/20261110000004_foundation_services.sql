-- ============================================================================
-- Migration: 20261110000004_foundation_services.sql
-- Purpose:   Implement `services` table enabling providers to offer multiple
--            services categorized by category, optional subcategory, and
--            geographic area.
-- ============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS public.services (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  provider_id uuid NOT NULL,
  category_id uuid NOT NULL,
  subcategory_id uuid NULL,
  location_id uuid NULL,
  slug text NOT NULL,
  title_ar text NOT NULL,
  title_en text NULL,
  description_ar text NOT NULL,
  description_en text NULL,
  pricing_model public.service_pricing_model NOT NULL DEFAULT 'fixed',
  price_amount numeric(12, 2) NULL,
  currency_code char(3) NOT NULL DEFAULT 'YER',
  delivery_mode public.service_delivery_mode NOT NULL DEFAULT 'onsite',
  is_active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT timezone('utc', now()),
  updated_at timestamptz NOT NULL DEFAULT timezone('utc', now()),

  CONSTRAINT uq_services_slug UNIQUE (slug),
  CONSTRAINT fk_services_provider
    FOREIGN KEY (provider_id)
    REFERENCES public.provider_profiles (id)
    ON DELETE CASCADE,
  CONSTRAINT fk_services_category
    FOREIGN KEY (category_id)
    REFERENCES public.categories (id)
    ON DELETE RESTRICT,
  -- Composite FK guarantees that when subcategory_id is provided, it belongs to the same category_id
  CONSTRAINT fk_services_subcategory_category
    FOREIGN KEY (subcategory_id, category_id)
    REFERENCES public.subcategories (id, category_id)
    ON DELETE RESTRICT,
  CONSTRAINT fk_services_location
    FOREIGN KEY (location_id)
    REFERENCES public.locations (id)
    ON DELETE SET NULL,
  CONSTRAINT chk_services_slug_format
    CHECK (slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'),
  CONSTRAINT chk_services_title_ar_length
    CHECK (char_length(btrim(title_ar)) BETWEEN 3 AND 160),
  CONSTRAINT chk_services_title_en_length
    CHECK (title_en IS NULL OR char_length(btrim(title_en)) BETWEEN 3 AND 160),
  CONSTRAINT chk_services_description_ar_length
    CHECK (char_length(btrim(description_ar)) >= 10),
  CONSTRAINT chk_services_pricing_consistency
    CHECK (
      (pricing_model = 'custom_quote' AND (price_amount IS NULL OR price_amount >= 0))
      OR (pricing_model IN ('fixed', 'hourly', 'starting_at') AND price_amount IS NOT NULL AND price_amount >= 0)
    ),
  CONSTRAINT chk_services_currency_code
    CHECK (currency_code ~ '^[A-Z]{3}$')
);

CREATE INDEX IF NOT EXISTS idx_services_provider_id
  ON public.services (provider_id);

CREATE INDEX IF NOT EXISTS idx_services_category_subcategory
  ON public.services (category_id, subcategory_id);

CREATE INDEX IF NOT EXISTS idx_services_location_id
  ON public.services (location_id);

CREATE INDEX IF NOT EXISTS idx_services_discovery
  ON public.services (is_active, category_id, delivery_mode, pricing_model);

CREATE INDEX IF NOT EXISTS idx_services_created_at
  ON public.services (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_services_title_ar_trgm
  ON public.services
  USING gin (title_ar gin_trgm_ops);

CREATE TRIGGER trg_services_updated_at
  BEFORE UPDATE ON public.services
  FOR EACH ROW
  EXECUTE FUNCTION public.handle_updated_at();

COMMENT ON TABLE public.services IS
  'Services offered by providers. Each service belongs to a provider, a required category, an optional subcategory within that category, and an optional service location.';

COMMIT;
