-- ============================================================================
-- Migration: 20261110000001_foundation_extensions_and_types.sql
-- Purpose:   Initialize PostgreSQL extensions, shared domain ENUM types,
--            and audit timestamp trigger functions for MASARIK.
-- ============================================================================

BEGIN;

-- 1. Required PostgreSQL Extensions (Note: gen_random_uuid() is native in PostgreSQL 13+)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pgcrypto') THEN
    CREATE EXTENSION IF NOT EXISTS "pgcrypto";
  END IF;

  IF EXISTS (SELECT 1 FROM pg_available_extensions WHERE name = 'pg_trgm') THEN
    CREATE EXTENSION IF NOT EXISTS "pg_trgm";
  END IF;
END
$$;

-- 2. Shared Domain Enumerations
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'platform_role') THEN
    CREATE TYPE public.platform_role AS ENUM (
      'user',
      'moderator',
      'admin'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'location_level') THEN
    CREATE TYPE public.location_level AS ENUM (
      'city',
      'district'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'provider_verification_status') THEN
    CREATE TYPE public.provider_verification_status AS ENUM (
      'unverified',
      'pending',
      'verified',
      'rejected'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'service_pricing_model') THEN
    CREATE TYPE public.service_pricing_model AS ENUM (
      'fixed',
      'hourly',
      'starting_at',
      'custom_quote'
    );
  END IF;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'service_delivery_mode') THEN
    CREATE TYPE public.service_delivery_mode AS ENUM (
      'onsite',
      'remote',
      'office',
      'hybrid'
    );
  END IF;
END
$$;

-- 3. Shared BEFORE UPDATE Audit Timestamp Trigger Function
CREATE OR REPLACE FUNCTION public.handle_updated_at()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;

COMMENT ON FUNCTION public.handle_updated_at() IS
  'Automatically sets updated_at to UTC now() before any row update.';

COMMIT;
