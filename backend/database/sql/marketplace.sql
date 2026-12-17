-- Dalilak b023525, PostgreSQL 17, schema only. Needs an empty dedicated database.
-- Laravel opens the migration transaction. Bodies include forward references.
SET LOCAL check_function_bodies = false;
SET LOCAL TIME ZONE 'UTC';
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
ALTER DEFAULT PRIVILEGES REVOKE EXECUTE ON FUNCTIONS FROM PUBLIC;
CREATE SCHEMA app_private;
REVOKE ALL ON SCHEMA app_private FROM PUBLIC;
CREATE FUNCTION app_private.actor_id() RETURNS uuid
  LANGUAGE sql STABLE SET search_path TO pg_catalog
  AS $$SELECT nullif(current_setting('dalilak.actor_id', true), '')::uuid$$;
CREATE FUNCTION app_private.actor_class() RETURNS text
  LANGUAGE sql STABLE SET search_path TO pg_catalog
  AS $$SELECT CASE WHEN app_private.actor_id() IS NULL THEN 'anon' ELSE 'authenticated' END$$;
CREATE TABLE app_private.file_inventory (
    bucket_id text NOT NULL, name text NOT NULL, metadata jsonb NOT NULL,
    owner_id uuid REFERENCES public.users(id), recorded_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY(bucket_id, name), CHECK(jsonb_typeof(metadata)='object')
);





--
-- Name: location_level; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.location_level AS ENUM (
    'city',
    'district'
);


--
-- Name: platform_role; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.platform_role AS ENUM (
    'user',
    'moderator',
    'admin'
);


--
-- Name: provider_delivery_preference; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.provider_delivery_preference AS ENUM (
    'in_person',
    'remote',
    'both'
);


--
-- Name: provider_verification_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.provider_verification_status AS ENUM (
    'unverified',
    'pending',
    'verified',
    'rejected'
);


--
-- Name: qualification_type; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.qualification_type AS ENUM (
    'academic_degree',
    'professional_license',
    'certificate',
    'training'
);


--
-- Name: qualification_verification_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.qualification_verification_status AS ENUM (
    'pending',
    'verified',
    'rejected'
);


--
-- Name: service_delivery_mode; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.service_delivery_mode AS ENUM (
    'onsite',
    'remote',
    'office',
    'hybrid'
);


--
-- Name: service_pricing_model; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.service_pricing_model AS ENUM (
    'fixed',
    'hourly',
    'starting_at',
    'custom_quote'
);


--
-- Name: service_publication_status; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public.service_publication_status AS ENUM (
    'draft',
    'published',
    'inactive'
);


--
-- Name: count_active_admins(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.count_active_admins(p_exclude_user_id uuid DEFAULT NULL::uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT count(*)::bigint
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (p_exclude_user_id IS NULL OR p.id <> p_exclude_user_id)
    AND (
      p.role = 'admin'
      OR EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
      )
    );
$$;


--
-- Name: count_active_super_admins(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.count_active_super_admins(p_exclude_user_id uuid DEFAULT NULL::uuid) RETURNS bigint
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT count(*)::bigint
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (p_exclude_user_id IS NULL OR p.id <> p_exclude_user_id)
    AND (
      EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
          AND ar.role = 'super_admin'
      )
      OR (
        p.role = 'admin'
        AND NOT EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = p.id
            AND ar.is_active = true
        )
      )
    );
$$;


--
-- Name: escape_ilike(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.escape_ilike(p_input text) RETURNS text
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT replace(replace(replace(COALESCE(p_input, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;


--
-- Name: escape_like(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.escape_like(p_text text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT replace(replace(replace(coalesce(p_text, ''), '\', '\\'), '%', '\%'), '_', '\_');
$$;


--
-- Name: evaluate_user_trust_capability_internal(uuid, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.evaluate_user_trust_capability_internal(p_user_id uuid, p_capability text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_cap text := lower(btrim(COALESCE(p_capability, '')));
  v_now timestamptz := timezone('utc', now());
  v_blocking_types text[];
  v_match record;
BEGIN
  IF p_user_id IS NULL OR v_cap = '' THEN
    RETURN jsonb_build_object('allowed', false, 'reason_code', 'INVALID_INPUT');
  END IF;

  IF v_cap = 'create_service_request' THEN
    v_blocking_types := ARRAY['restrict_new_requests', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'accept_order' THEN
    v_blocking_types := ARRAY['restrict_accept_orders', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'create_service' THEN
    v_blocking_types := ARRAY['restrict_create_services', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap IN ('publish_service', 'publish_provider_profile') THEN
    v_blocking_types := ARRAY['restrict_publish_services', 'restrict_new_transactions', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'initiate_transaction' THEN
    v_blocking_types := ARRAY['restrict_new_transactions', 'restrict_new_requests', 'restrict_accept_orders', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap = 'send_message' THEN
    v_blocking_types := ARRAY['restrict_messaging', 'temporary_suspension', 'elevated_review_hold'];
  ELSIF v_cap IN ('submit_review', 'manage_portfolio', 'use_provider_ai') THEN
    v_blocking_types := ARRAY['temporary_suspension', 'elevated_review_hold'];
  ELSE
    RETURN jsonb_build_object('allowed', true);
  END IF;

  SELECT
    r.id,
    r.restriction_type,
    r.role_scope,
    r.reason_visible,
    r.expires_at
  INTO v_match
  FROM public.user_trust_restrictions r
  WHERE r.user_id = p_user_id
    AND r.is_active = true
    AND r.starts_at <= v_now
    AND (r.expires_at IS NULL OR r.expires_at > v_now)
    AND r.restriction_type = ANY(v_blocking_types)
  ORDER BY r.created_at DESC
  LIMIT 1;

  IF FOUND THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason_code', 'TRUST_RESTRICTION_ACTIVE',
      'restriction_id', v_match.id,
      'restriction_type', v_match.restriction_type,
      'role_scope', v_match.role_scope,
      'reason_visible', v_match.reason_visible,
      'expires_at', v_match.expires_at
    );
  END IF;

  RETURN jsonb_build_object('allowed', true);
END;
$$;


--
-- Name: get_provider_trust_metrics_internal(uuid[], boolean); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.get_provider_trust_metrics_internal(p_provider_ids uuid[], p_public_only boolean DEFAULT true) RETURNS TABLE(provider_id uuid, successful_count integer, provider_failure_count integer, eligible_finalized_count integer, success_rate_percent numeric, min_sample_size integer, has_sufficient_sample boolean, calculation_period text, identity_verification_status text)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_safe_ids uuid[] := COALESCE(p_provider_ids[1:100], ARRAY[]::uuid[]);
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_min_sample integer := LEAST(100, GREATEST(3, COALESCE((v_policy->>'min_sample_size')::integer, 10)));
  v_window_days integer := NULLIF(COALESCE(v_policy->>'success_rate_window_days', ''), '')::integer;
  v_cutoff timestamptz := CASE
    WHEN v_window_days IS NOT NULL AND v_window_days > 0
      THEN timezone('utc', now()) - make_interval(days => v_window_days)
    ELSE NULL
  END;
  v_period_label text := CASE
    WHEN v_window_days IS NOT NULL AND v_window_days > 0
      THEN 'rolling_' || v_window_days::text || 'd'
    ELSE 'all_time'
  END;
BEGIN
  IF array_length(v_safe_ids, 1) IS NULL THEN
    RETURN;
  END IF;

  RETURN QUERY
  WITH target_providers AS (
    SELECT pp.id AS pid, pp.user_id AS puid, COALESCE(pp.identity_verification_status, 'not_submitted') AS id_status
    FROM public.provider_profiles pp
    WHERE pp.id = ANY(v_safe_ids)
      AND (
        NOT p_public_only
        OR (
          pp.is_published = true
          AND COALESCE(pp.service_publication_restricted, false) = false
          AND app_private.is_account_active(pp.user_id)
        )
      )
  ),
  eligible_tx AS (
    SELECT
      sr.provider_id AS pid,
      sr.status,
      sr.provider_attributable_failure,
      row_number() OVER (
        PARTITION BY sr.provider_id, sr.customer_id, sr.service_id, date_trunc('day', COALESCE(sr.completed_at, sr.updated_at) AT TIME ZONE 'UTC')
        ORDER BY sr.created_at ASC
      ) AS same_day_pair_rank
    FROM public.service_requests sr
    JOIN target_providers tp ON tp.pid = sr.provider_id
    WHERE sr.exclude_from_trust_metrics = false
      AND sr.customer_id <> tp.puid
      AND COALESCE(sr.has_active_dispute, false) = false
      AND (v_cutoff IS NULL OR COALESCE(sr.completed_at, sr.updated_at) >= v_cutoff)
      AND (
        sr.status = 'completed'
        OR (sr.status = 'cancelled' AND sr.provider_attributable_failure = true)
      )
      AND NOT EXISTS (
        SELECT 1
        FROM public.request_disputes d
        WHERE d.request_id = sr.id
          AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
      )
  ),
  agg AS (
    SELECT
      tp.pid,
      tp.id_status,
      COALESCE(count(*) FILTER (WHERE et.status = 'completed' AND et.same_day_pair_rank = 1), 0)::integer AS succ_cnt,
      COALESCE(count(*) FILTER (WHERE et.status = 'cancelled' AND et.provider_attributable_failure = true), 0)::integer AS fail_cnt
    FROM target_providers tp
    LEFT JOIN eligible_tx et ON et.pid = tp.pid
    GROUP BY tp.pid, tp.id_status
  )
  SELECT
    agg.pid AS provider_id,
    agg.succ_cnt AS successful_count,
    agg.fail_cnt AS provider_failure_count,
    (agg.succ_cnt + agg.fail_cnt)::integer AS eligible_finalized_count,
    CASE
      WHEN (agg.succ_cnt + agg.fail_cnt) >= v_min_sample
        THEN round((agg.succ_cnt::numeric / (agg.succ_cnt + agg.fail_cnt)::numeric) * 100.0, 1)
      ELSE NULL
    END AS success_rate_percent,
    v_min_sample AS min_sample_size,
    ((agg.succ_cnt + agg.fail_cnt) >= v_min_sample) AS has_sufficient_sample,
    v_period_label AS calculation_period,
    agg.id_status AS identity_verification_status
  FROM agg;
END;
$$;


--
-- Name: has_customer_request_for_service(uuid, uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.has_customer_request_for_service(p_service_id uuid, p_customer_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.service_requests sr
    WHERE sr.service_id = p_service_id
      AND sr.customer_id = p_customer_id
  );
$$;


--
-- Name: immutable_array_text(text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.immutable_array_text(p_values text[]) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT array_to_string(p_values, ' ');
$$;


--
-- Name: is_account_active(uuid); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.is_account_active(check_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = check_user_id
      AND p.is_active = true
      AND p.account_status = 'active'
  );
$$;


--
-- Name: is_identity_storage_path_committed(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.is_identity_storage_path_committed(p_path text) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_identity_documents d
    WHERE d.storage_path = p_path
  );
$$;


--
-- Name: list_public_profiles(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.list_public_profiles() RETURNS TABLE(id uuid, full_name text, avatar_url text, location_id uuid, created_at timestamp with time zone, bio text, city text, area text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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
  WHERE p.is_active = true
    AND p.account_status = 'active';
$$;


--
-- Name: list_public_qualifications(); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.list_public_qualifications() RETURNS TABLE(id uuid, provider_id uuid, title text, institution_name text, credential_type public.qualification_type, issue_year smallint, has_supporting_document boolean, verification_status public.qualification_verification_status, verified_at timestamp with time zone, created_at timestamp with time zone)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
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
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.is_published = true
    AND p.is_active = true
    AND p.account_status = 'active';
$$;


--
-- Name: location_matches(text[], text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.location_matches(p_aliases text[], VARIADIC p_columns text[]) RETURNS boolean
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM unnest(p_columns) AS c(val)
    CROSS JOIN unnest(p_aliases) AS a(alias)
    WHERE c.val IS NOT NULL
      AND c.val <> ''
      AND a.alias <> ''
      AND (
        c.val = a.alias
        OR c.val LIKE '%' || app_private.escape_like(a.alias) || '%'
        OR a.alias LIKE '%' || app_private.escape_like(c.val) || '%'
      )
  );
$$;


--
-- Name: normalize_admin_permissions(text, text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.normalize_admin_permissions(p_role text, p_permissions text[] DEFAULT ARRAY[]::text[]) RETURNS text[]
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_allowed_support_perms constant text[] := ARRAY[
    'users:read',
    'users:manage',
    'categories:read',
    'categories:manage',
    'providers:read',
    'providers:verify',
    'providers:manage',
    'identity:review',
    'services:read',
    'services:manage',
    'requests:read',
    'requests:manage',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve',
    'reviews:read',
    'reviews:manage',
    'payments:read',
    'audit:read',
    'locations:manage',
    'settings:read',
    'settings:manage'
  ];
  v_explicit_admin_opt_in_perms constant text[] := ARRAY[
    'identity:review',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve'
  ];
  v_perm text;
  v_result text[] := ARRAY[]::text[];
BEGIN
  IF p_role = 'super_admin' THEN
    RETURN ARRAY['*']::text[];
  END IF;

  IF p_role = 'admin' THEN
    v_result := ARRAY['all']::text[];
    IF p_permissions IS NOT NULL THEN
      FOREACH v_perm IN ARRAY p_permissions LOOP
        v_perm := lower(btrim(COALESCE(v_perm, '')));
        IF v_perm = ANY(v_explicit_admin_opt_in_perms) AND NOT (v_perm = ANY(v_result)) THEN
          v_result := array_append(v_result, v_perm);
        END IF;
      END LOOP;
    END IF;
    RETURN v_result;
  END IF;

  IF p_role <> 'support_admin' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported administrative role "%".', COALESCE(p_role, 'null');
  END IF;

  IF p_permissions IS NOT NULL THEN
    FOREACH v_perm IN ARRAY p_permissions LOOP
      v_perm := lower(btrim(COALESCE(v_perm, '')));
      IF v_perm = '' THEN
        CONTINUE;
      END IF;

      IF v_perm IN ('roles:manage', '*', 'all') THEN
        RAISE EXCEPTION 'ESCALATION_FORBIDDEN: permission "%" cannot be granted to support_admin.', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_allowed_support_perms)) THEN
        RAISE EXCEPTION 'INVALID_PERMISSION: unrecognized operational permission "%".', v_perm;
      END IF;

      IF NOT (v_perm = ANY(v_result)) THEN
        v_result := array_append(v_result, v_perm);
      END IF;
    END LOOP;
  END IF;

  IF cardinality(v_result) = 0 THEN
    RAISE EXCEPTION 'PERMISSIONS_REQUIRED: support_admin requires at least one valid operational permission.';
  END IF;

  SELECT COALESCE(array_agg(item ORDER BY item), ARRAY[]::text[])
  INTO v_result
  FROM unnest(v_result) AS item;

  RETURN v_result;
END;
$$;


--
-- Name: normalize_search_text(text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.normalize_search_text(p_text text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT btrim(
    regexp_replace(
      translate(
        regexp_replace(lower(coalesce(p_text, '')), '[\u0640\u064B-\u065F\u0670\u06D6-\u06ED]', '', 'g'),
        'أإآٱؤئىة٠١٢٣٤٥٦٧٨٩',
        'ااااوييه0123456789'
      ),
      '[[:space:][:punct:]،؛؟«»]+',
      ' ',
      'g'
    )
  );
$$;


--
-- Name: provider_search_doc(text, text, text, text, text, text, text, text[], text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.provider_search_doc(p_display_name text, p_headline_ar text, p_headline_en text, p_specialization text, p_bio_ar text, p_bio_en text, p_experience_summary text, p_skills text[], p_city text, p_area text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT app_private.normalize_search_text(
    coalesce(p_display_name, '') || ' ' || coalesce(p_headline_ar, '') || ' ' ||
    coalesce(p_headline_en, '') || ' ' || coalesce(p_specialization, '') || ' ' ||
    coalesce(p_bio_ar, '') || ' ' || coalesce(p_bio_en, '') || ' ' ||
    coalesce(p_experience_summary, '') || ' ' ||
    coalesce(app_private.immutable_array_text(p_skills), '') || ' ' ||
    coalesce(p_city, '') || ' ' || coalesce(p_area, '')
  );
$$;


--
-- Name: record_admin_activity(uuid, text, text, text, jsonb, jsonb, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.record_admin_activity(p_admin_id uuid, p_entity_type text, p_entity_id text, p_action_type text, p_previous_data jsonb DEFAULT NULL::jsonb, p_new_data jsonb DEFAULT NULL::jsonb, p_reason text DEFAULT NULL::text) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_id uuid;
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
BEGIN
  IF p_admin_id IS NULL THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.admin_activity_logs (
    admin_id,
    entity_type,
    entity_id,
    action_type,
    previous_data,
    new_data,
    reason,
    created_at
  )
  VALUES (
    p_admin_id,
    p_entity_type,
    p_entity_id,
    p_action_type,
    p_previous_data,
    p_new_data,
    CASE WHEN v_clean_reason IS NOT NULL THEN left(v_clean_reason, 500) ELSE NULL END,
    timezone('utc', now())
  )
  RETURNING id INTO v_id;

  RETURN v_id;
END;
$$;


--
-- Name: sanitize_search_array(text[], integer, integer); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.sanitize_search_array(p_values text[], p_max_items integer, p_max_len integer) RETURNS text[]
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT COALESCE(
    ARRAY(
      SELECT elem
      FROM (
        SELECT
          app_private.normalize_search_text(
            left(raw_elem, GREATEST(COALESCE(p_max_len, 64), 1))
          ) AS elem,
          ord
        FROM (
          SELECT raw_elem, ord
          FROM unnest(COALESCE(p_values, ARRAY[]::text[])) WITH ORDINALITY AS u(raw_elem, ord)
          LIMIT LEAST(GREATEST(COALESCE(p_max_items, 0), 0), 100) * 2
        ) bounded
      ) normalized
      WHERE elem <> ''
      GROUP BY elem
      ORDER BY min(ord)
      LIMIT LEAST(GREATEST(COALESCE(p_max_items, 0), 0), 100)
    ),
    ARRAY[]::text[]
  );
$$;


--
-- Name: service_search_doc(text, text, text, text, text, text, text); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.service_search_doc(p_title_ar text, p_title_en text, p_description_ar text, p_description_en text, p_pricing_unit text, p_city text, p_area text) RETURNS text
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT app_private.normalize_search_text(
    coalesce(p_title_ar, '') || ' ' || coalesce(p_title_en, '') || ' ' ||
    coalesce(p_description_ar, '') || ' ' || coalesce(p_description_en, '') || ' ' ||
    coalesce(p_pricing_unit, '') || ' ' || coalesce(p_city, '') || ' ' || coalesce(p_area, '')
  );
$$;


--
-- Name: token_coverage(text[], text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.token_coverage(p_tokens text[], VARIADIC p_fields text[]) RETURNS integer
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT count(*)::int
  FROM unnest(p_tokens) AS t(tok)
  WHERE t.tok <> ''
    AND EXISTS (
      SELECT 1
      FROM unnest(p_fields) AS f(val)
      WHERE f.val IS NOT NULL
        AND f.val <> ''
        AND (
          f.val LIKE '%' || app_private.escape_like(t.tok) || '%'
          OR (
            t.tok LIKE 'ال%'
            AND char_length(t.tok) >= 5
            AND f.val LIKE '%' || app_private.escape_like(substr(t.tok, 3)) || '%'
          )
        )
    );
$$;


--
-- Name: token_patterns(text[]); Type: FUNCTION; Schema: app_private; Owner: -
--

CREATE FUNCTION app_private.token_patterns(p_tokens text[]) RETURNS text[]
    LANGUAGE sql IMMUTABLE PARALLEL SAFE
    SET search_path TO 'pg_catalog'
    AS $$
  SELECT COALESCE(array_agg(DISTINCT pat), ARRAY[]::text[])
  FROM (
    SELECT '%' || app_private.escape_like(t.tok) || '%' AS pat
    FROM unnest(p_tokens) AS t(tok)
    WHERE t.tok <> ''
    UNION
    SELECT '%' || app_private.escape_like(substr(t.tok, 3)) || '%'
    FROM unnest(p_tokens) AS t(tok)
    WHERE t.tok LIKE 'ال%' AND char_length(t.tok) >= 5
  ) AS x;
$$;


--
-- Name: accept_provider_terms(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.accept_provider_terms(p_terms_version text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_policy jsonb := public.get_provider_readiness_policy();
  v_current_version text := COALESCE(v_policy->>'current_terms_version', '2026-12-v1');
  v_requested_version text := NULLIF(btrim(COALESCE(p_terms_version, '')), '');
  v_provider_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: authentication required.';
  END IF;

  IF NOT app_private.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: active account required to accept provider terms.';
  END IF;

  IF v_requested_version IS NOT NULL AND v_requested_version <> v_current_version THEN
    RAISE EXCEPTION 'TERMS_VERSION_MISMATCH: requested version "%" does not match current version "%".',
      v_requested_version, v_current_version;
  END IF;

  SELECT pp.id
  INTO v_provider_id
  FROM public.provider_profiles pp
  WHERE pp.user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROVIDER_PROFILE_REQUIRED: create your provider profile before accepting provider terms.';
  END IF;

  PERFORM set_config('app.provider_terms_rpc_context', '1', true);

  UPDATE public.provider_profiles
  SET
    provider_terms_accepted_at = v_now,
    provider_terms_version = v_current_version
  WHERE id = v_provider_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider_id,
    'terms_version', v_current_version,
    'accepted_at', v_now,
    'readiness', public.evaluate_provider_readiness_internal(v_provider_id)
  );
END;
$$;


--
-- Name: admin_approve_trust_violation(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_approve_trust_violation(p_entry_id uuid, p_decision text, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_dec text := lower(btrim(COALESCE(p_decision, '')));
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_other_approver boolean := false;
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_dec NOT IN ('approved', 'rejected') OR char_length(btrim(COALESCE(p_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Decision (approved/rejected) and reason (10+ chars) required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Violation entry not found.';
  END IF;

  IF v_entry.approval_status <> 'pending_approval' THEN
    RAISE EXCEPTION 'ALREADY_DECIDED: Violation entry is not awaiting approval.';
  END IF;

  IF v_entry.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot approve or reject a violation on your own account.';
  END IF;

  -- Dual-control: prevent decision maker from self-approving when another approver exists
  IF v_entry.decision_maker_id = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_entry.subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver;

    IF v_other_approver THEN
      RAISE EXCEPTION 'DUAL_CONTROL_REQUIRED: A different authorized approver must approve this severe violation.';
    END IF;
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'approve_violation', true);

  UPDATE public.trust_violation_ledger
  SET approval_status = v_dec, approved_by = v_admin_id, approved_at = v_now
  WHERE id = v_entry.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry.id::text,
    'approve_trust_violation',
    jsonb_build_object('approval_status', v_entry.approval_status),
    jsonb_build_object('case_code', v_entry.case_code, 'decision', v_dec),
    p_reason
  );

  IF v_dec = 'approved' THEN
    v_recalc := public.recalculate_user_trust_enforcement(v_entry.subject_user_id);
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_entry.subject_user_id,
      'trust_violation_finalized',
      'إشعار حول قرار الثقة والأمان (' || v_entry.case_code || ')',
      left(v_entry.participant_visible_reason, 900),
      v_entry.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'approval_status', v_dec, 'enforcement', v_recalc);
END;
$$;


--
-- Name: admin_assign_admin_role(uuid, text, text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_assign_admin_role(p_target_user_id uuid, p_role text, p_permissions text[] DEFAULT ARRAY[]::text[], p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_role text := lower(btrim(COALESCE(p_role, '')));
  v_clean_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_normalized_perms text[];
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot promote or modify their own role.';
  END IF;

  IF v_clean_role NOT IN ('super_admin', 'admin', 'support_admin') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid administrative role "%".', v_clean_role;
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: assignment notes cannot exceed 500 characters.';
  END IF;

  v_normalized_perms := app_private.normalize_admin_permissions(v_clean_role, p_permissions);

  -- Lock target profile and strictly verify real Auth user existence
  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  INNER JOIN public.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist in authentication records.';
  END IF;

  IF v_profile.is_active <> true OR v_profile.account_status <> 'active' THEN
    RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: cannot grant an administrative role to a suspended or inactive account.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF v_has_existing AND v_existing.is_active = true THEN
    RAISE EXCEPTION 'ALREADY_ASSIGNED: target user already holds an active administrative role.';
  END IF;

  IF NOT v_has_existing AND v_profile.profile_role = 'admin' THEN
    RAISE EXCEPTION 'ALREADY_ASSIGNED: target user already holds a legacy administrative role.';
  END IF;

  IF v_has_existing THEN
    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active,
      'notes', v_existing.notes
    );

    UPDATE public.admin_roles
    SET
      role = v_clean_role,
      permissions = v_normalized_perms,
      is_active = true,
      notes = v_clean_notes,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;
  ELSE
    INSERT INTO public.admin_roles (
      user_id,
      role,
      permissions,
      is_active,
      notes,
      assigned_by
    ) VALUES (
      p_target_user_id,
      v_clean_role,
      v_normalized_perms,
      true,
      v_clean_notes,
      v_admin_id
    )
    RETURNING * INTO v_saved;
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    'assign_admin_role',
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;


--
-- Name: admin_assign_identity_submission(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_assign_identity_submission(p_submission_id uuid, p_assignee_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_target_reviewer uuid := COALESCE(p_assignee_id, app_private.actor_id());
  v_provider_id uuid;
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_reviewer_authorized boolean := false;
  v_now timestamptz := timezone('utc', now());
  v_prev_status text;
  v_new_status text;
BEGIN
  IF v_actor_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission is required.';
  END IF;

  SELECT s.provider_id INTO v_provider_id
  FROM public.provider_identity_submissions s
  WHERE s.id = p_submission_id;

  IF v_provider_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  -- Lock `provider_profiles` FIRST, then `provider_identity_submissions` SECOND
  PERFORM 1 FROM public.provider_profiles WHERE id = v_provider_id FOR UPDATE;
  SELECT * INTO v_sub FROM public.provider_identity_submissions WHERE id = p_submission_id FOR UPDATE;

  IF v_sub.status IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'INVALID_STATUS: finalized submissions cannot be reassigned.';
  END IF;

  -- Conflict-of-interest check: reviewer cannot be assigned to their own submission
  IF v_target_reviewer = v_sub.user_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: a reviewer cannot be assigned to their own identity submission.';
  END IF;

  -- Verify target reviewer is active and authorized for identity:review
  SELECT EXISTS (
    SELECT 1
    FROM public.profiles p
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE p.id = v_target_reviewer
      AND p.is_active = true
      AND p.account_status = 'active'
      AND (
        ar.role = 'super_admin'
        OR (
          NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id)
          AND p.role = 'admin'
        )
        OR (
          ar.role IN ('admin', 'support_admin')
          AND 'identity:review' = ANY(COALESCE(ar.permissions, ARRAY[]::text[]))
        )
      )
  ) INTO v_reviewer_authorized;

  IF NOT v_reviewer_authorized THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target reviewer does not hold active identity:review authorization.';
  END IF;

  v_prev_status := v_sub.status;
  v_new_status := CASE
    WHEN v_sub.status IN ('submitted', 'screening_pending', 'screening_completed') THEN 'under_review'
    ELSE v_sub.status
  END;

  UPDATE public.provider_identity_submissions
  SET
    reviewer_id = v_target_reviewer,
    assigned_at = v_now,
    status = v_new_status,
    updated_at = v_now
  WHERE id = v_sub.id;

  IF v_new_status IS DISTINCT FROM v_prev_status THEN
    PERFORM set_config('app.identity_rpc_context', '1', true);
    UPDATE public.provider_profiles
    SET identity_verification_status = v_new_status
    WHERE id = v_sub.provider_id
      AND identity_submission_id = v_sub.id;
  END IF;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    v_actor_id,
    'reviewer',
    'assigned',
    v_prev_status,
    v_new_status,
    jsonb_build_object('assigned_reviewer_id', v_target_reviewer)
  );

  RETURN jsonb_build_object(
    'submission_id', v_sub.id,
    'reviewer_id', v_target_reviewer,
    'status', v_new_status,
    'assigned_at', v_now
  );
END;
$$;


--
-- Name: admin_deactivate_service(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_deactivate_service(p_service_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deactivation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  IF v_service.status = 'inactive' THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: service is already inactive.';
  END IF;

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  UPDATE public.services
  SET status = 'inactive'
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'deactivate_service',
    jsonb_build_object(
      'status', v_service.status::text,
      'is_active', v_service.is_active,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    jsonb_build_object(
      'status', 'inactive',
      'is_active', false,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    v_clean_reason
  );

  IF v_provider_user_id IS NOT NULL THEN
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Deactivated by Administration';
      v_notif_message := left(
        format(
          'Your service "%s" has been deactivated by platform administration and hidden from public listings. Reason: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم تعطيل خدمة من قبل الإدارة';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتعطيل خدمتك "%s" وإخفائها مؤقتاً من العرض العام. السبب: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'previous_status', v_service.status::text,
    'status', 'inactive',
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;


--
-- Name: admin_decide_dispute_appeal(uuid, text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_decide_dispute_appeal(p_dispute_id uuid, p_appeal_decision text, p_decision_note text, p_confirm_sole_reviewer boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_decision text := lower(btrim(COALESCE(p_appeal_decision, '')));
  v_note text := NULLIF(btrim(COALESCE(p_decision_note, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_other_resolver_exists boolean := false;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:resolve') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:resolve permission required.';
  END IF;

  IF v_decision NOT IN ('upheld', 'overturned') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal decision must be upheld or overturned.';
  END IF;

  IF v_note IS NULL OR char_length(v_note) < 10 OR char_length(v_note) > 2000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Appeal decision note (10..2000 characters) is required.';
  END IF;

  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status <> 'appealed' OR v_dispute.appeal_status <> 'pending' THEN
    RAISE EXCEPTION 'NO_PENDING_APPEAL: This dispute does not have a pending appeal.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;
  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot decide an appeal on their own transaction.';
  END IF;

  IF v_dispute.resolved_by = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_req.customer_id
        AND (v_provider_user_id IS NULL OR p.id <> v_provider_user_id)
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'disputes:resolve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_resolver_exists;

    IF v_other_resolver_exists OR NOT COALESCE(p_confirm_sole_reviewer, false) THEN
      RAISE EXCEPTION 'APPEAL_REQUIRES_DIFFERENT_REVIEWER: Appeals should be reviewed by a different authorized administrator than the original decision-maker.';
    END IF;
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'decide_appeal', true);

  UPDATE public.request_disputes
  SET
    status = CASE WHEN v_decision = 'overturned' THEN 'under_review' ELSE 'resolved' END,
    resolved_by = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolved_by END,
    resolved_at = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolved_at END,
    resolution_outcome = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolution_outcome END,
    resolution_note = CASE WHEN v_decision = 'overturned' THEN NULL ELSE resolution_note END,
    preserve_evidence_hold = true,
    appeal_status = v_decision,
    appeal_reviewer_id = v_admin_id,
    appeal_decision_note = v_note,
    appeal_decided_at = v_now,
    updated_at = v_now
  WHERE id = v_dispute.id;

  IF v_decision = 'upheld' THEN
    UPDATE public.service_requests
    SET has_active_dispute = false, active_dispute_id = NULL, updated_at = v_now
    WHERE id = v_req.id;
  END IF;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_admin_id,
    'admin',
    'appeal_decision',
    'participants_and_admins',
    v_note,
    jsonb_build_object(
      'appeal_decision', v_decision,
      'previous_resolved_by', v_dispute.resolved_by,
      'previous_resolution_outcome', v_dispute.resolution_outcome,
      'same_reviewer_override', (v_dispute.resolved_by = v_admin_id)
    )
  );

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'decide_dispute_appeal',
    jsonb_build_object('status', v_dispute.status, 'appeal_status', v_dispute.appeal_status),
    jsonb_build_object('case_number', v_dispute.case_number, 'appeal_decision', v_decision),
    v_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_req.customer_id,
    'dispute_appeal_for_customer',
    'نتيجة مراجعة الاستئناف على النزاع ' || v_dispute.case_number,
    left(v_note, 900),
    v_req.id,
    false
  );

  IF v_provider_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_provider_user_id,
      'dispute_appeal_for_provider',
      'نتيجة مراجعة الاستئناف على النزاع ' || v_dispute.case_number,
      left(v_note, 900),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('dispute_id', v_dispute.id, 'appeal_status', v_decision);
END;
$$;


--
-- Name: admin_decide_identity_submission(uuid, text, integer, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_decide_identity_submission(p_submission_id uuid, p_decision text, p_expected_version integer, p_rejection_reason text DEFAULT NULL::text, p_resubmission_instructions text DEFAULT NULL::text, p_internal_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_rejection text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_resub text := NULLIF(btrim(COALESCE(p_resubmission_instructions, '')), '');
  v_clean_notes text := NULLIF(btrim(COALESCE(p_internal_notes, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_owner_locale text := 'ar';
  v_retention_days integer := 90;
  v_policy jsonb;
  v_retention_at timestamptz;
  v_audit_action text;
  v_admin_action text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  IF v_decision NOT IN ('approved', 'rejected', 'resubmission_required') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid identity review decision.';
  END IF;

  IF v_decision = 'rejected' AND (v_clean_rejection IS NULL OR char_length(v_clean_rejection) < 10) THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: rejection requires a clear reason (at least 10 characters).';
  END IF;

  IF v_decision = 'resubmission_required' AND (v_clean_resub IS NULL OR char_length(v_clean_resub) < 10) THEN
    RAISE EXCEPTION 'RESUBMISSION_INSTRUCTIONS_REQUIRED: requesting resubmission requires clear instructions (at least 10 characters).';
  END IF;

  IF v_clean_rejection IS NOT NULL AND char_length(v_clean_rejection) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection reason exceeds 1000 characters.';
  END IF;

  IF v_clean_resub IS NOT NULL AND char_length(v_clean_resub) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: resubmission instructions exceed 1000 characters.';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: internal notes exceed 2000 characters.';
  END IF;

  -- Row lock prevents concurrent conflicting review decisions
  SELECT *
  INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  IF p_expected_version IS NOT NULL AND v_sub.submission_version <> p_expected_version THEN
    RAISE EXCEPTION 'CONCURRENT_CONFLICT: submission version has changed; refresh before deciding.';
  END IF;

  IF v_sub.status IN ('approved', 'rejected', 'resubmission_required') THEN
    RAISE EXCEPTION 'CONCURRENT_CONFLICT: this identity submission has already been decided (%).', v_sub.status;
  END IF;

  -- Prevent self-approval if an admin is also a provider
  IF v_sub.user_id = v_admin_id THEN
    RAISE EXCEPTION 'FORBIDDEN: reviewers cannot decide their own identity verification submission.';
  END IF;

  -- Read configurable retention policy
  SELECT value INTO v_policy
  FROM public.platform_settings
  WHERE key = 'identity_verification_policy';

  IF v_decision = 'approved' THEN
    v_retention_days := GREATEST(7, LEAST(730, COALESCE((v_policy->>'approved_retention_days')::integer, 90)));
  ELSE
    v_retention_days := GREATEST(7, LEAST(730, COALESCE((v_policy->>'rejected_retention_days')::integer, 180)));
  END IF;
  v_retention_at := v_now + make_interval(days => v_retention_days);

  UPDATE public.provider_identity_submissions
  SET
    status = v_decision,
    decision = v_decision,
    reviewer_id = v_admin_id,
    decision_at = v_now,
    assigned_reviewer_id = COALESCE(assigned_reviewer_id, v_admin_id),
    assigned_at = COALESCE(assigned_at, v_now),
    rejection_reason = CASE WHEN v_decision = 'rejected' THEN v_clean_rejection ELSE NULL END,
    resubmission_instructions = CASE WHEN v_decision = 'resubmission_required' THEN v_clean_resub ELSE NULL END,
    internal_review_notes = COALESCE(v_clean_notes, internal_review_notes),
    retention_delete_after = v_retention_at
  WHERE id = v_sub.id;

  -- Update summary columns on provider_profiles (keeps professional `verification_status` separate!)
  PERFORM set_config('app.identity_rpc_context', '1', true);
  UPDATE public.provider_profiles
  SET
    identity_verification_status = v_decision,
    identity_verified_at = CASE WHEN v_decision = 'approved' THEN v_now ELSE identity_verified_at END,
    identity_submission_id = v_sub.id
  WHERE id = v_sub.provider_id;

  v_audit_action := CASE v_decision
    WHEN 'approved' THEN 'approved'
    WHEN 'rejected' THEN 'rejected'
    ELSE 'resubmission_requested'
  END;

  v_admin_action := CASE v_decision
    WHEN 'approved' THEN 'approve_provider_identity'
    WHEN 'rejected' THEN 'reject_provider_identity'
    ELSE 'request_identity_resubmission'
  END;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    reason,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    v_admin_id,
    'reviewer',
    v_audit_action,
    v_sub.status,
    v_decision,
    COALESCE(v_clean_rejection, v_clean_resub),
    jsonb_build_object(
      'submission_version', v_sub.submission_version,
      'retention_delete_after', v_retention_at
    )
  );

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider_identity',
    v_sub.id::text,
    v_admin_action,
    jsonb_build_object('status', v_sub.status, 'submission_version', v_sub.submission_version),
    jsonb_build_object('status', v_decision, 'provider_id', v_sub.provider_id),
    left(COALESCE(v_clean_rejection, v_clean_resub, 'Identity review decision recorded'), 500)
  );

  -- Send localized, privacy-safe status notification (NEVER includes internal notes, AI scores, or doc numbers)
  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_sub.user_id;

  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  IF v_owner_locale = 'en' THEN
    IF v_decision = 'approved' THEN
      v_notif_title := 'Identity Verification Approved';
      v_notif_message := 'Your identity verification has been approved. Thank you for helping keep Dalilak safe and trusted.';
    ELSIF v_decision = 'resubmission_required' THEN
      v_notif_title := 'Identity Document Resubmission Needed';
      v_notif_message := left('Please upload updated identity documents to complete verification. Guidance: ' || v_clean_resub, 950);
    ELSE
      v_notif_title := 'Identity Verification Update';
      v_notif_message := left('Your identity verification could not be approved. Reason: ' || v_clean_rejection, 950);
    END IF;
  ELSE
    IF v_decision = 'approved' THEN
      v_notif_title := 'تم اعتماد توثيق الهوية بنجاح';
      v_notif_message := 'تمت مراجعة واعتماد توثيق هويتك كمقدم خدمة في دليلك بنجاح. شكراً لمساهمتك في بناء منصة آمنة وموثوقة.';
    ELSIF v_decision = 'resubmission_required' THEN
      v_notif_title := 'مطلوب إعادة رفع مستندات الهوية';
      v_notif_message := left('يرجى إعادة رفع صور واضحة ومكتملة لوثيقة الهوية لاستكمال التوثيق. التوجيهات: ' || v_clean_resub, 950);
    ELSE
      v_notif_title := 'تحديث حول طلب توثيق الهوية';
      v_notif_message := left('تعذر اعتماد طلب توثيق الهوية الحالي. السبب: ' || v_clean_rejection, 950);
    END IF;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_sub.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_sub.provider_id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'submission_id', v_sub.id,
    'provider_id', v_sub.provider_id,
    'previous_status', v_sub.status,
    'status', v_decision,
    'decision', v_decision,
    'reviewer_id', v_admin_id,
    'decision_at', v_now,
    'retention_delete_after', v_retention_at,
    'notification_id', v_notification_id,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_decide_trust_appeal(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_decide_trust_appeal(p_entry_id uuid, p_appeal_decision text, p_decision_note text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_dec text := lower(btrim(COALESCE(p_appeal_decision, '')));
  v_note text := NULLIF(btrim(COALESCE(p_decision_note, '')), '');
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_other_approver boolean := false;
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_dec NOT IN ('upheld', 'overturned') OR v_note IS NULL OR char_length(v_note) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid decision (upheld/overturned) and note (10+ chars) required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_entry.appeal_status <> 'pending' THEN
    RAISE EXCEPTION 'NO_PENDING_APPEAL: Violation does not have a pending appeal.';
  END IF;

  IF v_entry.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot decide your own appeal.';
  END IF;

  IF v_entry.decision_maker_id = v_admin_id THEN
    SELECT EXISTS (
      SELECT 1 FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> v_entry.subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver;

    IF v_other_approver THEN
      RAISE EXCEPTION 'APPEAL_REQUIRES_DIFFERENT_REVIEWER: Another authorized approver must review this appeal.';
    END IF;
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'decide_appeal', true);

  UPDATE public.trust_violation_ledger
  SET
    appeal_status = v_dec,
    appeal_reviewer_id = v_admin_id,
    appeal_decision_note = left(v_note, 2000),
    appeal_decided_at = v_now
  WHERE id = v_entry.id;

  IF v_dec = 'overturned' THEN
    INSERT INTO public.trust_violation_ledger (
      subject_user_id, role_context, entry_kind, reverses_entry_id,
      violation_category, related_dispute_id, related_safety_report_id, related_request_id,
      severity, points, policy_version, evidence_reference, findings_summary,
      participant_visible_reason, decision_maker_id, approval_status, approved_by, approved_at,
      expires_at
    ) VALUES (
      v_entry.subject_user_id, v_entry.role_context, 'reversal', v_entry.id,
      v_entry.violation_category, v_entry.related_dispute_id, v_entry.related_safety_report_id, v_entry.related_request_id,
      v_entry.severity, -1 * v_entry.points, v_entry.policy_version,
      'appeal_overturned:' || v_entry.case_code, left(v_note, 2000), left(v_note, 2000),
      v_admin_id, 'approved', v_admin_id, v_now,
      v_entry.expires_at
    ) ON CONFLICT DO NOTHING;

    v_recalc := public.recalculate_user_trust_enforcement(v_entry.subject_user_id);
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry.id::text,
    'decide_trust_appeal',
    jsonb_build_object('appeal_status', v_entry.appeal_status),
    jsonb_build_object('case_code', v_entry.case_code, 'appeal_decision', v_dec, 'sole_reviewer_override', (v_entry.decision_maker_id = v_admin_id)),
    v_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_entry.subject_user_id,
    'trust_appeal_resolved',
    'نتيجة مراجعة الاستئناف (' || v_entry.case_code || ')',
    left(v_note, 900),
    v_entry.id,
    false
  );

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'appeal_status', v_dec, 'enforcement', v_recalc);
END;
$$;


--
-- Name: admin_delete_category(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_delete_category(p_category_id uuid, p_reassign_to_category_id uuid DEFAULT NULL::uuid, p_reassign_to_subcategory_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_source public.categories%ROWTYPE;
  v_target public.categories%ROWTYPE;
  v_target_sub public.subcategories%ROWTYPE;
  v_resolved_sub_id uuid := NULL;
  v_services_count integer := 0;
  v_providers_count integer := 0;
  v_subcategories_count integer := 0;
  v_reassigned_services integer := 0;
  v_reassigned_providers integer := 0;
  v_deleted_subcategories integer := 0;
  v_remaining_services integer := 0;
  v_target_slug text := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: category_id is required.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL AND p_reassign_to_category_id IS NULL THEN
    RAISE EXCEPTION 'REASSIGN_CATEGORY_REQUIRED: destination category is required when specifying a destination subcategory.';
  END IF;

  IF p_reassign_to_category_id IS NOT NULL AND p_reassign_to_category_id = p_category_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: destination category must differ from the category being deleted.';
  END IF;

  -- Lock category row(s) in deterministic UUID order
  IF p_reassign_to_category_id IS NOT NULL THEN
    PERFORM id
    FROM public.categories
    WHERE id IN (p_category_id, p_reassign_to_category_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.categories WHERE id = p_category_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.categories WHERE id = p_category_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: category does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_services_count
  FROM public.services
  WHERE category_id = p_category_id;

  SELECT count(*)::integer INTO v_providers_count
  FROM public.provider_profiles
  WHERE primary_category_id = p_category_id;

  SELECT count(*)::integer INTO v_subcategories_count
  FROM public.subcategories
  WHERE category_id = p_category_id;

  -- Strictly block direct deletion whenever services, providers, OR subcategories exist
  IF (v_services_count > 0 OR v_providers_count > 0 OR v_subcategories_count > 0)
     AND p_reassign_to_category_id IS NULL THEN
    IF v_services_count > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_SERVICES:%', v_services_count;
    ELSIF v_providers_count > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_PROVIDERS:%', v_providers_count;
    ELSE
      RAISE EXCEPTION 'CATEGORY_HAS_SUBCATEGORIES:%', v_subcategories_count;
    END IF;
  END IF;

  IF p_reassign_to_category_id IS NOT NULL THEN
    SELECT * INTO v_target FROM public.categories WHERE id = p_reassign_to_category_id;
    IF NOT FOUND OR v_target.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: destination category must exist and be active.';
    END IF;
    v_target_slug := v_target.slug;

    IF p_reassign_to_subcategory_id IS NOT NULL THEN
      SELECT * INTO v_target_sub
      FROM public.subcategories
      WHERE id = p_reassign_to_subcategory_id
      FOR SHARE;

      IF NOT FOUND
         OR v_target_sub.category_id <> v_target.id
         OR v_target_sub.is_active <> true THEN
        RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: destination subcategory must be active and belong to destination category.';
      END IF;
      v_resolved_sub_id := v_target_sub.id;
    END IF;

    IF v_services_count > 0 THEN
      UPDATE public.services
      SET
        category_id = v_target.id,
        subcategory_id = v_resolved_sub_id
      WHERE category_id = p_category_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    END IF;

    IF v_providers_count > 0 THEN
      UPDATE public.provider_profiles
      SET primary_category_id = v_target.id
      WHERE primary_category_id = p_category_id;
      GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;
    END IF;

    -- Verify zero residual service references before deleting subcategories
    SELECT count(*)::integer INTO v_remaining_services
    FROM public.services
    WHERE category_id = p_category_id;

    IF v_remaining_services > 0 THEN
      RAISE EXCEPTION 'CATEGORY_HAS_SERVICES:%', v_remaining_services;
    END IF;
  END IF;

  -- Emit a single consolidated audit log entry for the atomic delete+reassign operation
  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  IF v_subcategories_count > 0 THEN
    DELETE FROM public.subcategories
    WHERE category_id = p_category_id;
    GET DIAGNOSTICS v_deleted_subcategories = ROW_COUNT;
  END IF;

  DELETE FROM public.categories
  WHERE id = p_category_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    p_category_id::text,
    'delete_category',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_category_id', p_reassign_to_category_id,
      'reassigned_to_subcategory_id', v_resolved_sub_id,
      'reassigned_services_count', v_reassigned_services,
      'reassigned_providers_count', v_reassigned_providers,
      'deleted_subcategories_count', v_deleted_subcategories
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_category_id', p_category_id,
    'deleted_slug', v_source.slug,
    'target_slug', v_target_slug,
    'reassigned_services_count', v_reassigned_services,
    'reassigned_providers_count', v_reassigned_providers,
    'deleted_subcategories_count', v_deleted_subcategories
  );
END;
$$;


--
-- Name: admin_delete_location(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_delete_location(p_location_id uuid, p_reassign_to_location_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_source public.locations%ROWTYPE;
  v_target public.locations%ROWTYPE;
  v_children_count integer := 0;
  v_profiles_count integer := 0;
  v_providers_count integer := 0;
  v_services_count integer := 0;
  v_reassigned_children integer := 0;
  v_reassigned_profiles integer := 0;
  v_reassigned_providers integer := 0;
  v_reassigned_services integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  IF p_location_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: location_id is required.';
  END IF;

  IF p_reassign_to_location_id IS NOT NULL AND p_reassign_to_location_id = p_location_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: replacement location must differ from location being deleted.';
  END IF;

  IF p_reassign_to_location_id IS NOT NULL THEN
    PERFORM id
    FROM public.locations
    WHERE id IN (p_location_id, p_reassign_to_location_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.locations WHERE id = p_location_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.locations WHERE id = p_location_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: location does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_children_count FROM public.locations WHERE parent_id = p_location_id;
  SELECT count(*)::integer INTO v_profiles_count FROM public.profiles WHERE location_id = p_location_id;
  SELECT count(*)::integer INTO v_providers_count FROM public.provider_profiles WHERE location_id = p_location_id;
  SELECT count(*)::integer INTO v_services_count FROM public.services WHERE location_id = p_location_id;

  IF (v_children_count > 0 OR v_profiles_count > 0 OR v_providers_count > 0 OR v_services_count > 0)
     AND p_reassign_to_location_id IS NULL THEN
    IF v_children_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_CHILDREN:%', v_children_count;
    ELSIF v_services_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_SERVICES:%', v_services_count;
    ELSIF v_providers_count > 0 THEN
      RAISE EXCEPTION 'LOCATION_HAS_PROVIDERS:%', v_providers_count;
    ELSE
      RAISE EXCEPTION 'LOCATION_HAS_PROFILES:%', v_profiles_count;
    END IF;
  END IF;

  IF p_reassign_to_location_id IS NOT NULL THEN
    SELECT * INTO v_target FROM public.locations WHERE id = p_reassign_to_location_id;
    IF NOT FOUND OR v_target.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: replacement location must exist and be active.';
    END IF;

    IF v_children_count > 0 AND v_target.level <> 'city' THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_CITY_TARGET: replacement location must be a city when reassigning child districts.';
    END IF;

    IF v_children_count > 0 THEN
      UPDATE public.locations
      SET parent_id = v_target.id
      WHERE parent_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_children = ROW_COUNT;
    END IF;

    IF v_profiles_count > 0 THEN
      UPDATE public.profiles
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_profiles = ROW_COUNT;
    END IF;

    IF v_providers_count > 0 THEN
      UPDATE public.provider_profiles
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;
    END IF;

    IF v_services_count > 0 THEN
      UPDATE public.services
      SET location_id = v_target.id
      WHERE location_id = p_location_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    END IF;
  END IF;

  PERFORM set_config('app.skip_location_row_audit', 'true', true);

  DELETE FROM public.locations WHERE id = p_location_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'location',
    p_location_id::text,
    'delete_location',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_location_id', p_reassign_to_location_id,
      'reassigned_children_count', v_reassigned_children,
      'reassigned_profiles_count', v_reassigned_profiles,
      'reassigned_providers_count', v_reassigned_providers,
      'reassigned_services_count', v_reassigned_services
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_location_id', p_location_id,
    'reassigned_children_count', v_reassigned_children,
    'reassigned_profiles_count', v_reassigned_profiles,
    'reassigned_providers_count', v_reassigned_providers,
    'reassigned_services_count', v_reassigned_services
  );
END;
$$;


--
-- Name: admin_delete_review(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_delete_review(p_review_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deletion reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: deletion reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  DELETE FROM public.reviews
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'delete_review',
    jsonb_build_object(
      'id', v_review.id,
      'customer_id', v_review.customer_id,
      'provider_id', v_review.provider_id,
      'service_request_id', v_review.service_request_id,
      'rating', v_review.rating,
      'comment', v_review.comment,
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'created_at', v_review.created_at
    ),
    NULL,
    v_clean_reason
  );

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'deleted', true,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_delete_service(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_delete_service(p_service_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_active_requests integer := 0;
  v_total_requests integer := 0;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a deletion reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  SELECT
    count(*) FILTER (
      WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
    )::integer,
    count(*)::integer
  INTO v_active_requests, v_total_requests
  FROM public.service_requests sr
  WHERE sr.service_id = v_service.id;

  IF v_active_requests > 0 THEN
    RAISE EXCEPTION 'SERVICE_HAS_ACTIVE_REQUESTS:%', v_active_requests;
  END IF;

  IF v_total_requests > 0 THEN
    RAISE EXCEPTION 'SERVICE_HAS_HISTORICAL_REQUESTS:%', v_total_requests;
  END IF;

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  DELETE FROM public.services
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'delete_service',
    jsonb_build_object(
      'id', v_service.id,
      'slug', v_service.slug,
      'provider_id', v_service.provider_id,
      'category_id', v_service.category_id,
      'subcategory_id', v_service.subcategory_id,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en,
      'pricing_model', v_service.pricing_model::text,
      'price_amount', v_service.price_amount,
      'currency_code', v_service.currency_code,
      'status', v_service.status::text
    ),
    NULL,
    v_clean_reason
  );

  IF v_provider_user_id IS NOT NULL THEN
    v_owner_locale := COALESCE(v_owner_locale, 'ar');
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Removed by Administration';
      v_notif_message := left(
        format(
          'Your service "%s" was removed by platform administration. Reason: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم حذف خدمة من قبل الإدارة';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بحذف خدمتك "%s". السبب: %s',
          v_service_label,
          v_clean_reason
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'deleted', true,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;


--
-- Name: admin_delete_subcategory(uuid, uuid, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_delete_subcategory(p_subcategory_id uuid, p_reassign_to_subcategory_id uuid DEFAULT NULL::uuid, p_clear_subcategory_reference boolean DEFAULT false) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_source public.subcategories%ROWTYPE;
  v_target public.subcategories%ROWTYPE;
  v_parent_slug text := NULL;
  v_services_count integer := 0;
  v_reassigned_services integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_subcategory_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: subcategory_id is required.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL
     AND p_reassign_to_subcategory_id = p_subcategory_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: destination subcategory must differ from source subcategory.';
  END IF;

  IF p_reassign_to_subcategory_id IS NOT NULL THEN
    PERFORM id
    FROM public.subcategories
    WHERE id IN (p_subcategory_id, p_reassign_to_subcategory_id)
    ORDER BY id
    FOR UPDATE;
  ELSE
    PERFORM id FROM public.subcategories WHERE id = p_subcategory_id FOR UPDATE;
  END IF;

  SELECT * INTO v_source FROM public.subcategories WHERE id = p_subcategory_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: subcategory does not exist.';
  END IF;

  SELECT slug INTO v_parent_slug
  FROM public.categories
  WHERE id = v_source.category_id;

  SELECT count(*)::integer INTO v_services_count
  FROM public.services
  WHERE subcategory_id = p_subcategory_id;

  IF v_services_count > 0 THEN
    IF p_reassign_to_subcategory_id IS NOT NULL THEN
      SELECT * INTO v_target
      FROM public.subcategories
      WHERE id = p_reassign_to_subcategory_id;

      IF NOT FOUND
         OR v_target.category_id <> v_source.category_id
         OR v_target.is_active <> true THEN
        RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: target subcategory must be active and belong to the same parent category.';
      END IF;

      UPDATE public.services
      SET subcategory_id = v_target.id
      WHERE subcategory_id = p_subcategory_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    ELSIF COALESCE(p_clear_subcategory_reference, false) THEN
      UPDATE public.services
      SET subcategory_id = NULL
      WHERE subcategory_id = p_subcategory_id;
      GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;
    ELSE
      RAISE EXCEPTION 'SUBCATEGORY_HAS_SERVICES:%', v_services_count;
    END IF;
  END IF;

  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  DELETE FROM public.subcategories
  WHERE id = p_subcategory_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'subcategory',
    p_subcategory_id::text,
    'delete_subcategory',
    to_jsonb(v_source),
    jsonb_build_object(
      'reassigned_to_subcategory_id', p_reassign_to_subcategory_id,
      'cleared_subcategory_reference', COALESCE(p_clear_subcategory_reference, false),
      'reassigned_services_count', v_reassigned_services
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'deleted_subcategory_id', p_subcategory_id,
    'parent_slug', v_parent_slug,
    'reassigned_services_count', v_reassigned_services
  );
END;
$$;


--
-- Name: admin_execute_auto_cancel_expired_requests(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_execute_auto_cancel_expired_requests(p_batch_limit integer DEFAULT 200) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_admin_name text;
  v_effective_limit integer := LEAST(GREATEST(COALESCE(p_batch_limit, 200), 1), 500);
  v_expiration_days integer;
  v_auto_cancel_enabled boolean;
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz;
  v_cancelled_count integer := 0;
  v_cancelled_ids uuid[] := ARRAY[]::uuid[];
  v_has_more boolean := false;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('settings:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:manage permission required.';
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtext('dalilak_auto_cancel_expired_requests')) THEN
    RAISE EXCEPTION 'EXECUTION_IN_PROGRESS: another auto-cancellation execution is currently running.';
  END IF;

  v_expiration_days := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled := public.is_request_auto_cancel_enabled();
  v_cutoff := v_now - make_interval(days => v_expiration_days);

  IF NOT v_auto_cancel_enabled THEN
    RAISE EXCEPTION 'AUTO_CANCEL_DISABLED: automatic request cancellation is currently disabled in request policies.';
  END IF;

  SELECT p.full_name INTO v_admin_name FROM public.profiles p WHERE p.id = v_admin_id;

  PERFORM set_config('app.request_auto_cancel_active', 'true', true);
  PERFORM set_config('app.request_auto_cancel_days', v_expiration_days::text, true);

  WITH eligible AS (
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE SKIP LOCKED
  ),
  cancelled AS (
    UPDATE public.service_requests sr
    SET status = 'cancelled', updated_at = v_now
    FROM eligible e
    WHERE sr.id = e.id AND sr.status = 'pending'
    RETURNING sr.id
  )
  SELECT count(*)::integer, COALESCE(array_agg(id), ARRAY[]::uuid[])
  INTO v_cancelled_count, v_cancelled_ids
  FROM cancelled;

  SELECT EXISTS (
    SELECT 1 FROM public.service_requests sr
    WHERE sr.status = 'pending' AND sr.created_at <= v_cutoff
  ) INTO v_has_more;

  INSERT INTO public.platform_settings (key, value, description, updated_by)
  VALUES (
    'request_auto_cancel_last_run',
    jsonb_build_object(
      'last_run_at', v_now,
      'last_cancelled_count', v_cancelled_count,
      'triggered_by', v_admin_id,
      'triggered_by_name', v_admin_name,
      'trigger_source', 'manual_admin'
    ),
    'Latest recorded automatic or manual execution metadata for expired pending service request cancellation.',
    v_admin_id
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_by = v_admin_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    'auto_cancel_batch',
    'run_auto_cancel_requests',
    NULL,
    jsonb_build_object(
      'cancelled_count', v_cancelled_count,
      'expiration_days', v_expiration_days,
      'cutoff_at', v_cutoff,
      'has_more', v_has_more,
      'trigger_source', 'manual_admin'
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'cancelled_count', v_cancelled_count,
    'cancelled_request_ids', to_jsonb(v_cancelled_ids),
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'has_more', v_has_more,
    'last_run_at', v_now,
    'triggered_by', v_admin_id,
    'triggered_by_name', v_admin_name
  );
END;
$$;


--
-- Name: admin_force_cancel_service_request(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_force_cancel_service_request(p_request_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_previous_status text;
  v_rows_updated integer := 0;
  v_history_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('requests:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:manage permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a cancellation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  v_previous_status := v_req.status;

  IF v_previous_status = 'cancelled' THEN
    RAISE EXCEPTION 'ALREADY_CANCELLED: service request is already cancelled.';
  END IF;

  IF v_previous_status NOT IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_previous_status;
  END IF;

  PERFORM set_config('app.admin_force_cancel_active', 'true', true);
  PERFORM set_config('app.admin_force_cancel_reason', v_clean_reason, true);
  PERFORM set_config('app.admin_force_cancel_admin_id', v_admin_id::text, true);

  UPDATE public.service_requests
  SET status = 'cancelled'
  WHERE id = v_req.id
    AND status = v_previous_status;

  GET DIAGNOSTICS v_rows_updated = ROW_COUNT;

  IF v_rows_updated <> 1 THEN
    RAISE EXCEPTION 'CONCURRENT_STATE_CHANGE: request status changed concurrently.';
  END IF;

  SELECT rsh.id
  INTO v_history_id
  FROM public.request_status_history rsh
  WHERE rsh.request_id = v_req.id
    AND rsh.actor_type = 'admin'
    AND rsh.new_status = 'cancelled'
    AND rsh.reason_code = 'admin_force_cancelled'
  ORDER BY rsh.created_at DESC
  LIMIT 1;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    'force_cancel_request',
    jsonb_build_object(
      'status', v_previous_status,
      'customer_id', v_req.customer_id,
      'provider_id', v_req.provider_id,
      'service_id', v_req.service_id
    ),
    jsonb_build_object(
      'status', 'cancelled',
      'actor_type', 'admin',
      'reason_code', 'admin_force_cancelled',
      'history_entry_id', v_history_id
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'previous_status', v_previous_status,
    'status', 'cancelled',
    'actor_type', 'admin',
    'history_entry_id', v_history_id,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_get_dispute_case_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_dispute_case_detail(p_dispute_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_service record;
  v_customer_name text;
  v_provider record;
  v_assigned_name text;
  v_resolved_name text;
  v_appeal_reviewer_name text;
  v_timeline jsonb := '[]'::jsonb;
  v_receipts jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_entries jsonb := '[]'::jsonb;
  v_evidence jsonb := '[]'::jsonb;
  v_comm_evidence jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:read permission required.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_dispute.request_id;
  SELECT title_ar, title_en INTO v_service FROM public.services WHERE id = v_req.service_id;
  SELECT full_name INTO v_customer_name FROM public.profiles WHERE id = v_req.customer_id;
  SELECT id, user_id, display_name INTO v_provider FROM public.provider_profiles WHERE id = v_req.provider_id;
  SELECT full_name INTO v_assigned_name FROM public.profiles WHERE id = v_dispute.assigned_admin_id;
  SELECT full_name INTO v_resolved_name FROM public.profiles WHERE id = v_dispute.resolved_by;
  SELECT full_name INTO v_appeal_reviewer_name FROM public.profiles WHERE id = v_dispute.appeal_reviewer_id;

  -- Order status timeline
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', h.id,
    'previousStatus', h.previous_status,
    'newStatus', h.new_status,
    'reasonCode', h.reason_code,
    'note', h.reason,
    'createdAt', h.created_at
  ) ORDER BY h.created_at ASC), '[]'::jsonb)
  INTO v_timeline
  FROM public.request_status_history h
  WHERE h.request_id = v_req.id;

  -- Payment receipts metadata (never raw storage paths exposed unnecessarily)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'transferredAmount', r.transferred_amount,
    'currencyCode', r.currency_code,
    'transferChannelName', r.transfer_channel_name,
    'transferReference', r.transfer_reference,
    'status', r.status,
    'rejectionReason', r.rejection_reason,
    'createdAt', r.created_at,
    'reviewedAt', r.reviewed_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_receipts
  FROM public.payment_receipts r
  WHERE r.request_id = v_req.id;

  -- Delivery versions
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', dl.id,
    'versionNumber', dl.version_number,
    'summary', dl.summary,
    'reviewStatus', dl.review_status,
    'revisionReason', dl.customer_feedback,
    'createdAt', dl.created_at,
    'reviewedAt', dl.reviewed_at
  ) ORDER BY dl.version_number DESC), '[]'::jsonb)
  INTO v_deliveries
  FROM public.request_deliveries dl
  WHERE dl.request_id = v_req.id;

  -- Case entries (responses + internal notes + immutable decision history)
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', e.id,
    'authorId', e.author_id,
    'authorName', p.full_name,
    'authorRole', e.author_role,
    'entryType', e.entry_type,
    'visibility', e.visibility,
    'body', e.body,
    'metadata', e.metadata,
    'createdAt', e.created_at
  ) ORDER BY e.created_at ASC), '[]'::jsonb)
  INTO v_entries
  FROM public.dispute_case_entries e
  LEFT JOIN public.profiles p ON p.id = e.author_id
  WHERE e.dispute_id = v_dispute.id;

  -- Private evidence metadata
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', ev.id,
    'uploadedBy', ev.uploaded_by,
    'uploaderName', p.full_name,
    'uploaderRole', ev.uploader_role,
    'fileName', ev.file_name,
    'mimeType', ev.mime_type,
    'fileSize', ev.file_size,
    'description', ev.description,
    'visibility', ev.visibility,
    'createdAt', ev.created_at
  ) ORDER BY ev.created_at DESC), '[]'::jsonb)
  INTO v_evidence
  FROM public.dispute_case_evidence ev
  LEFT JOIN public.profiles p ON p.id = ev.uploaded_by
  WHERE ev.dispute_id = v_dispute.id;

  -- Narrowly scoped communication evidence ONLY when under active dispute or evidence hold
  IF COALESCE(v_req.has_active_dispute, false) = true
     OR COALESCE(v_req.evidence_preservation_hold, false) = true
     OR v_dispute.preserve_evidence_hold = true THEN
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'id', m.id,
      'senderRole', CASE WHEN m.sender_id = v_req.customer_id THEN 'customer' ELSE 'provider' END,
      'senderName', p.full_name,
      'body', m.body,
      'createdAt', m.created_at
    ) ORDER BY m.created_at ASC), '[]'::jsonb)
    INTO v_comm_evidence
    FROM (
      SELECT id, sender_id, body, created_at
      FROM public.request_messages
      WHERE request_id = v_req.id
      ORDER BY created_at ASC
      LIMIT 100
    ) m
    LEFT JOIN public.profiles p ON p.id = m.sender_id;
  END IF;

  RETURN jsonb_build_object(
    'dispute', jsonb_build_object(
      'id', v_dispute.id,
      'caseNumber', v_dispute.case_number,
      'requestId', v_dispute.request_id,
      'openedBy', v_dispute.opened_by,
      'openedByRole', v_dispute.opened_by_role,
      'reasonCategory', v_dispute.reason_category,
      'summary', v_dispute.summary,
      'status', v_dispute.status,
      'priority', v_dispute.priority,
      'preserveEvidenceHold', v_dispute.preserve_evidence_hold,
      'assignedAdminId', v_dispute.assigned_admin_id,
      'assignedAdminName', v_assigned_name,
      'findingsSummary', v_dispute.findings_summary,
      'resolutionOutcome', v_dispute.resolution_outcome,
      'resolutionNote', v_dispute.resolution_note,
      'participantVisibleReason', v_dispute.participant_visible_reason,
      'resolvedBy', v_dispute.resolved_by,
      'resolvedByName', v_resolved_name,
      'resolvedAt', v_dispute.resolved_at,
      'appealEligibleUntil', v_dispute.appeal_eligible_until,
      'appealedAt', v_dispute.appealed_at,
      'appealReason', v_dispute.appeal_reason,
      'appealStatus', v_dispute.appeal_status,
      'appealReviewerId', v_dispute.appeal_reviewer_id,
      'appealReviewerName', v_appeal_reviewer_name,
      'appealDecisionNote', v_dispute.appeal_decision_note,
      'appealDecidedAt', v_dispute.appeal_decided_at,
      'adminHandlingDeadlineAt', v_dispute.admin_handling_deadline_at,
      'adminHandlingOverdueAt', v_dispute.admin_handling_overdue_at,
      'retentionReleaseAt', v_dispute.retention_release_at,
      'createdAt', v_dispute.created_at,
      'updatedAt', v_dispute.updated_at
    ),
    'order', jsonb_build_object(
      'id', v_req.id,
      'status', v_req.status,
      'serviceTitleAr', v_service.title_ar,
      'serviceTitleEn', v_service.title_en,
      'customerId', v_req.customer_id,
      'customerName', v_customer_name,
      'providerId', v_req.provider_id,
      'providerUserId', v_provider.user_id,
      'providerName', v_provider.display_name,
      'hasActiveDispute', v_req.has_active_dispute,
      'evidencePreservationHold', v_req.evidence_preservation_hold,
      'agreedAmount', v_req.agreed_amount,
      'agreedCurrency', v_req.agreed_currency,
      'paymentTiming', v_req.payment_timing,
      'upfrontRequiredAmount', v_req.upfront_required_amount,
      'agreementStatus', v_req.agreement_status,
      'agreementIsFree', v_req.agreement_is_free,
      'currentStageType', v_req.current_stage_type,
      'stageDeadlineAt', v_req.stage_deadline_at,
      'deadlinePausedAt', v_req.deadline_paused_at,
      'deadlineRemainingSeconds', v_req.deadline_remaining_seconds,
      'createdAt', v_req.created_at
    ),
    'timeline', v_timeline,
    'paymentReceipts', v_receipts,
    'deliveries', v_deliveries,
    'entries', v_entries,
    'evidence', v_evidence,
    'communicationEvidence', v_comm_evidence
  );
END;
$$;


--
-- Name: admin_get_identity_submission_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_identity_submission_detail(p_submission_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_provider record;
  v_docs jsonb := '[]'::jsonb;
  v_audit jsonb := '[]'::jsonb;
  v_versions jsonb := '[]'::jsonb;
  v_latest_job jsonb := NULL;
  v_assigned_name text;
  v_reviewer_name text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  IF p_submission_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: submission_id is required.';
  END IF;

  SELECT *
  INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission does not exist.';
  END IF;

  SELECT
    pp.id,
    pp.user_id,
    pp.display_name,
    pp.slug,
    pp.city,
    pp.area,
    pp.verification_status::text AS profile_verification_status,
    pp.identity_verification_status,
    pp.identity_verified_at,
    pr.full_name AS owner_name,
    pr.email AS owner_email,
    pr.account_status AS owner_account_status,
    pr.preferred_locale AS owner_locale
  INTO v_provider
  FROM public.provider_profiles pp
  INNER JOIN public.profiles pr ON pr.id = pp.user_id
  WHERE pp.id = v_sub.provider_id;

  SELECT full_name INTO v_assigned_name FROM public.profiles WHERE id = v_sub.assigned_reviewer_id;
  SELECT full_name INTO v_reviewer_name FROM public.profiles WHERE id = v_sub.reviewer_id;

  -- Explicitly omit raw storage_path from detail payload; signed preview must go through audited preview RPC
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'document_side', d.document_side,
        'file_name', d.file_name,
        'mime_type', d.mime_type,
        'file_size_bytes', d.file_size_bytes,
        'image_width', d.image_width,
        'image_height', d.image_height,
        'metadata_stripped', d.metadata_stripped,
        'created_at', d.created_at
      )
      ORDER BY d.document_side ASC
    ),
    '[]'::jsonb
  )
  INTO v_docs
  FROM public.provider_identity_documents d
  WHERE d.submission_id = v_sub.id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', s2.id,
        'submission_version', s2.submission_version,
        'document_type', s2.document_type,
        'status', s2.status,
        'review_queue', s2.review_queue,
        'submitted_at', s2.submitted_at,
        'decision', s2.decision,
        'decision_at', s2.decision_at
      )
      ORDER BY s2.submission_version DESC
    ),
    '[]'::jsonb
  )
  INTO v_versions
  FROM public.provider_identity_submissions s2
  WHERE s2.provider_id = v_sub.provider_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.id,
        'actor_id', a.actor_id,
        'actor_name', ap.full_name,
        'actor_role', a.actor_role,
        'action', a.action,
        'previous_status', a.previous_status,
        'new_status', a.new_status,
        'reason', a.reason,
        'created_at', a.created_at
      )
      ORDER BY a.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit
  FROM (
    SELECT *
    FROM public.provider_identity_audit_logs
    WHERE provider_id = v_sub.provider_id
    ORDER BY created_at DESC
    LIMIT 30
  ) a
  LEFT JOIN public.profiles ap ON ap.id = a.actor_id;

  SELECT jsonb_build_object(
    'id', j.id,
    'status', j.status,
    'screening_mode', j.screening_mode,
    'attempt_count', j.attempt_count,
    'max_attempts', j.max_attempts,
    'last_error_code', j.last_error_code,
    'completed_at', j.completed_at,
    'created_at', j.created_at
  )
  INTO v_latest_job
  FROM public.provider_identity_screening_jobs j
  WHERE j.submission_id = v_sub.id
  ORDER BY j.created_at DESC
  LIMIT 1;

  RETURN jsonb_build_object(
    'id', v_sub.id,
    'provider_id', v_sub.provider_id,
    'user_id', v_sub.user_id,
    'document_type', v_sub.document_type,
    'submission_version', v_sub.submission_version,
    'status', v_sub.status,
    'screening_status', v_sub.screening_status,
    'review_queue', v_sub.review_queue,
    'review_priority', v_sub.review_priority,
    'assigned_reviewer_id', v_sub.assigned_reviewer_id,
    'assigned_reviewer_name', v_assigned_name,
    'assigned_at', v_sub.assigned_at,
    'reviewer_id', v_sub.reviewer_id,
    'reviewer_name', v_reviewer_name,
    'decision', v_sub.decision,
    'decision_at', v_sub.decision_at,
    'rejection_reason', v_sub.rejection_reason,
    'resubmission_instructions', v_sub.resubmission_instructions,
    'internal_review_notes', v_sub.internal_review_notes,
    'screening_report', v_sub.screening_report,
    'screening_model', v_sub.screening_model,
    'screening_version', v_sub.screening_version,
    'screening_completed_at', v_sub.screening_completed_at,
    'submitted_at', v_sub.submitted_at,
    'retention_delete_after', v_sub.retention_delete_after,
    'legal_hold', v_sub.legal_hold,
    'legal_hold_reason', v_sub.legal_hold_reason,
    'documents_purged', (v_sub.documents_purged_at IS NOT NULL),
    'provider', jsonb_build_object(
      'id', v_provider.id,
      'user_id', v_provider.user_id,
      'display_name', v_provider.display_name,
      'slug', v_provider.slug,
      'city', v_provider.city,
      'area', v_provider.area,
      'profile_verification_status', v_provider.profile_verification_status,
      'identity_verification_status', v_provider.identity_verification_status,
      'identity_verified_at', v_provider.identity_verified_at,
      'owner_name', v_provider.owner_name,
      'owner_email', v_provider.owner_email,
      'owner_account_status', v_provider.owner_account_status
    ),
    'documents', v_docs,
    'versions', v_versions,
    'audit_logs', v_audit,
    'latest_job', v_latest_job
  );
END;
$$;


--
-- Name: admin_get_provider_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_provider_detail(p_provider_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider record;
  v_qualifications jsonb := '[]'::jsonb;
  v_qual_ids text[] := ARRAY[]::text[];
  v_audit_logs jsonb := '[]'::jsonb;
  v_services_count bigint := 0;
  v_published_services_count bigint := 0;
  v_portfolio_count bigint := 0;
  v_reviews_count bigint := 0;
  v_readiness jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT
    pp.*,
    p.full_name AS owner_full_name,
    COALESCE(p.email, au.email) AS owner_email,
    p.phone AS owner_phone,
    p.avatar_url AS owner_avatar_url,
    p.account_status AS owner_account_status,
    p.preferred_locale AS owner_preferred_locale,
    cat.slug AS category_slug,
    cat.name_ar AS category_name_ar,
    cat.name_en AS category_name_en,
    rv.full_name AS verified_by_name,
    COALESCE(rv.email, rvau.email) AS verified_by_email
  INTO v_provider
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  LEFT JOIN public.users au ON au.id = pp.user_id
  LEFT JOIN public.categories cat ON cat.id = pp.primary_category_id
  LEFT JOIN public.profiles rv ON rv.id = pp.verified_by
  LEFT JOIN public.users rvau ON rvau.id = pp.verified_by
  WHERE pp.id = p_provider_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  SELECT
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'provider_id', q.provider_id,
          'title', q.title,
          'institution_name', q.institution_name,
          'credential_type', q.credential_type::text,
          'issue_year', q.issue_year,
          'has_supporting_document', (q.document_storage_path IS NOT NULL),
          'document_file_name', q.document_file_name,
          'verification_status', q.verification_status::text,
          'verified_at', q.verified_at,
          'verified_by', q.verified_by,
          'verified_by_name', qrv.full_name,
          'rejection_reason', q.rejection_reason,
          'created_at', q.created_at,
          'updated_at', q.updated_at
        )
        ORDER BY
          CASE WHEN q.verification_status = 'pending' THEN 0 ELSE 1 END ASC,
          q.created_at DESC
      ),
      '[]'::jsonb
    ),
    COALESCE(array_agg(q.id::text), ARRAY[]::text[])
  INTO v_qualifications, v_qual_ids
  FROM public.qualifications q
  LEFT JOIN public.profiles qrv ON qrv.id = q.verified_by
  WHERE q.provider_id = p_provider_id;

  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE status = 'published' AND is_active = true)::bigint
  INTO v_services_count, v_published_services_count
  FROM public.services
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_portfolio_count
  FROM public.portfolio_items
  WHERE provider_id = p_provider_id;

  SELECT count(*)::bigint INTO v_reviews_count
  FROM public.reviews
  WHERE provider_id = p_provider_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', al.id,
        'admin_id', al.admin_id,
        'admin_name', ap.full_name,
        'admin_email', COALESCE(ap.email, aau.email),
        'entity_type', al.entity_type,
        'entity_id', al.entity_id,
        'action_type', al.action_type,
        'previous_data', al.previous_data,
        'new_data', al.new_data,
        'reason', al.reason,
        'created_at', al.created_at
      )
      ORDER BY al.created_at DESC, al.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_audit_logs
  FROM (
    SELECT *
    FROM public.admin_activity_logs
    WHERE
      (entity_type = 'provider' AND entity_id = p_provider_id::text)
      OR (entity_type = 'qualification' AND entity_id = ANY(v_qual_ids))
    ORDER BY created_at DESC, id DESC
    LIMIT 30
  ) al
  LEFT JOIN public.profiles ap ON ap.id = al.admin_id
  LEFT JOIN public.users aau ON aau.id = al.admin_id WHERE public.has_admin_permission('audit:read');

  v_readiness := public.evaluate_provider_readiness_internal(p_provider_id);

  RETURN jsonb_build_object(
    'provider', jsonb_build_object(
      'id', v_provider.id,
      'user_id', v_provider.user_id,
      'slug', v_provider.slug,
      'display_name', v_provider.display_name,
      'headline_ar', v_provider.headline_ar,
      'headline_en', v_provider.headline_en,
      'bio_ar', v_provider.bio_ar,
      'bio_en', v_provider.bio_en,
      'primary_category_id', v_provider.primary_category_id,
      'category_slug', v_provider.category_slug,
      'category_name_ar', v_provider.category_name_ar,
      'category_name_en', v_provider.category_name_en,
      'primary_specialization', v_provider.primary_specialization,
      'skills', COALESCE(v_provider.skills, ARRAY[]::text[]),
      'years_of_experience', v_provider.years_of_experience,
      'experience_summary', v_provider.experience_summary,
      'city', v_provider.city,
      'area', v_provider.area,
      'delivery_preference', v_provider.delivery_preference::text,
      'verification_status', v_provider.verification_status::text,
      'verified_at', v_provider.verified_at,
      'verified_by', v_provider.verified_by,
      'verified_by_name', v_provider.verified_by_name,
      'verified_by_email', v_provider.verified_by_email,
      'verification_notes', v_provider.verification_notes,
      'rejection_reason', v_provider.rejection_reason,
      'identity_verification_status', COALESCE(v_provider.identity_verification_status, 'not_submitted'),
      'identity_verified_at', v_provider.identity_verified_at,
      'provider_terms_accepted_at', v_provider.provider_terms_accepted_at,
      'provider_terms_version', v_provider.provider_terms_version,
      'service_creation_restricted', COALESCE(v_provider.service_creation_restricted, false),
      'service_publication_restricted', COALESCE(v_provider.service_publication_restricted, false),
      'service_restriction_reason', v_provider.service_restriction_reason,
      'service_restricted_at', v_provider.service_restricted_at,
      'is_available', v_provider.is_available,
      'is_published', v_provider.is_published,
      'created_at', v_provider.created_at,
      'updated_at', v_provider.updated_at
    ),
    'owner', jsonb_build_object(
      'id', v_provider.user_id,
      'full_name', v_provider.owner_full_name,
      'email', v_provider.owner_email,
      'phone', v_provider.owner_phone,
      'avatar_url', v_provider.owner_avatar_url,
      'account_status', v_provider.owner_account_status,
      'preferred_locale', CASE WHEN v_provider.owner_preferred_locale = 'en' THEN 'en' ELSE 'ar' END
    ),
    'counts', jsonb_build_object(
      'services_count', v_services_count,
      'published_services_count', v_published_services_count,
      'portfolio_count', v_portfolio_count,
      'reviews_count', v_reviews_count
    ),
    'readiness', v_readiness,
    'qualifications', v_qualifications,
    'audit_logs', v_audit_logs
  );
END;
$$;


--
-- Name: admin_get_request_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_request_detail(p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_row record;
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_auto_cancel_at timestamptz := NULL;
  v_expiry_state text := 'none';
  v_history jsonb := '[]'::jsonb;
  v_receipts jsonb := '[]'::jsonb;
  v_deliveries jsonb := '[]'::jsonb;
  v_disputes jsonb := '[]'::jsonb;
  v_payment_status text := 'not_uploaded';
  v_payment_gate jsonb := NULL;
  v_audit_logs jsonb := '[]'::jsonb;
  v_can_read_audit boolean := false;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT
    sr.*,
    cp.full_name AS customer_name,
    cp.email AS customer_email,
    cp.avatar_url AS customer_avatar_url,
    COALESCE(cp.account_status, 'active') AS customer_account_status,
    cp.city AS customer_city,
    comp_p.full_name AS completed_by_name,
    pp.user_id AS provider_user_id,
    pp.display_name AS provider_name,
    pp.slug AS provider_slug,
    pp.verification_status::text AS provider_verification_status,
    pp.is_published AS provider_is_published,
    pp.city AS provider_city,
    ppr.avatar_url AS provider_avatar_url,
    COALESCE(ppr.account_status, 'active') AS provider_account_status,
    s.slug AS service_slug,
    s.title_ar AS service_title_ar,
    s.title_en AS service_title_en,
    s.pricing_model::text AS service_pricing_model,
    s.price_amount AS service_price_amount,
    s.currency_code AS service_currency_code,
    s.pricing_unit AS service_pricing_unit,
    s.status::text AS service_status,
    c.name_ar AS category_name_ar,
    c.name_en AS category_name_en
  INTO v_row
  FROM public.service_requests sr
  INNER JOIN public.profiles cp ON cp.id = sr.customer_id
  LEFT JOIN public.profiles comp_p ON comp_p.id = sr.completed_by
  INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
  INNER JOIN public.services s ON s.id = sr.service_id
  LEFT JOIN public.categories c ON c.id = s.category_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  IF v_row.status = 'pending' THEN
    v_auto_cancel_at := v_row.created_at + make_interval(days => v_auto_cancel_days);
    IF v_auto_cancel_at <= v_now THEN
      v_expiry_state := 'overdue';
    ELSIF v_auto_cancel_at <= (v_now + make_interval(hours => v_warning_hours)) THEN
      v_expiry_state := 'expiring_soon';
    ELSE
      v_expiry_state := 'within_window';
    END IF;
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rsh.id,
        'previous_status', CASE WHEN rsh.previous_status = 'declined' THEN 'rejected' ELSE rsh.previous_status END,
        'new_status', CASE WHEN rsh.new_status = 'declined' THEN 'rejected' ELSE rsh.new_status END,
        'actor_type', rsh.actor_type,
        'changed_by', rsh.changed_by,
        'actor_name', COALESCE(ap.full_name, CASE WHEN rsh.actor_type = 'system' THEN NULL ELSE 'User' END),
        'reason_code', rsh.reason_code,
        'reason', rsh.reason,
        'metadata', rsh.metadata,
        'created_at', rsh.created_at
      )
      ORDER BY rsh.created_at ASC, rsh.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_history
  FROM public.request_status_history rsh
  LEFT JOIN public.profiles ap ON ap.id = rsh.changed_by
  WHERE rsh.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pr.id,
        'sender_name', pr.sender_name,
        'transfer_channel_name', pr.transfer_channel_name,
        'transferred_amount', pr.transferred_amount,
        'currency_code', pr.currency_code,
        'transfer_reference', pr.transfer_reference,
        'transfer_date', pr.transfer_date,
        'customer_note', pr.customer_note,
        'customer_transfer_confirmed_at', pr.customer_transfer_confirmed_at,
        'receipt_file_name', pr.receipt_file_name,
        'receipt_mime_type', pr.receipt_mime_type,
        'receipt_file_size', pr.receipt_file_size,
        'status', pr.status,
        'reviewed_at', pr.reviewed_at,
        'reviewer_name', rp.full_name,
        'provider_review_note', pr.provider_review_note,
        'rejection_reason', pr.rejection_reason,
        'created_at', pr.created_at
      )
      ORDER BY pr.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_receipts
  FROM public.payment_receipts pr
  LEFT JOIN public.profiles rp ON rp.id = pr.reviewed_by
  WHERE pr.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rd.id,
        'version_number', rd.version_number,
        'delivery_mode', rd.delivery_mode,
        'summary', rd.summary,
        'completion_proof_note', rd.completion_proof_note,
        'external_links', rd.external_links,
        'review_status', rd.review_status,
        'customer_feedback', rd.customer_feedback,
        'submitted_by_name', sp.full_name,
        'reviewed_by_name', rvp.full_name,
        'reviewed_at', rd.reviewed_at,
        'created_at', rd.created_at,
        'files', COALESCE(
          (
            SELECT jsonb_agg(
              jsonb_build_object(
                'id', rdf.id,
                'file_name', rdf.file_name,
                'mime_type', rdf.mime_type,
                'file_size', rdf.file_size,
                'created_at', rdf.created_at
              )
              ORDER BY rdf.created_at ASC
            )
            FROM public.request_delivery_files rdf
            WHERE rdf.delivery_id = rd.id
          ),
          '[]'::jsonb
        )
      )
      ORDER BY rd.version_number DESC
    ),
    '[]'::jsonb
  )
  INTO v_deliveries
  FROM public.request_deliveries rd
  LEFT JOIN public.profiles sp ON sp.id = rd.submitted_by
  LEFT JOIN public.profiles rvp ON rvp.id = rd.reviewed_by
  WHERE rd.request_id = p_request_id;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', d.id,
        'request_id', d.request_id,
        'opened_by', d.opened_by,
        'opened_by_name', op.full_name,
        'opened_by_role', d.opened_by_role,
        'reason_category', d.reason_category,
        'summary', d.summary,
        'status', d.status,
        'preserve_evidence_hold', d.preserve_evidence_hold,
        'resolution_outcome', d.resolution_outcome,
        'resolution_note', d.resolution_note,
        'resolved_by', d.resolved_by,
        'resolved_by_name', resp.full_name,
        'resolved_at', d.resolved_at,
        'created_at', d.created_at,
        'updated_at', d.updated_at
      )
      ORDER BY d.created_at DESC
    ),
    '[]'::jsonb
  )
  INTO v_disputes
  FROM public.request_disputes d
  LEFT JOIN public.profiles op ON op.id = d.opened_by
  LEFT JOIN public.profiles resp ON resp.id = d.resolved_by
  WHERE d.request_id = p_request_id AND public.has_admin_permission('disputes:read');

  SELECT
    CASE
      WHEN count(*) = 0 THEN 'not_uploaded'
      WHEN count(*) FILTER (WHERE pr.status = 'pending_review') > 0 THEN 'pending_review'
      WHEN (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] = 'rejected' THEN 'rejected'
      WHEN count(*) FILTER (WHERE pr.status = 'confirmed') > 0 THEN 'confirmed'
      ELSE 'rejected'
    END
  INTO v_payment_status
  FROM public.payment_receipts pr
  WHERE pr.request_id = p_request_id;

  v_payment_gate := public.compute_request_payment_gate(p_request_id);

  v_can_read_audit := public.has_admin_permission('audit:read');
  IF v_can_read_audit THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'action_type', l.action_type,
          'reason', l.reason,
          'previous_data', l.previous_data,
          'new_data', l.new_data,
          'admin_id', l.admin_id,
          'admin_name', COALESCE(ap.full_name, 'Admin'),
          'created_at', l.created_at
        )
        ORDER BY l.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_audit_logs
    FROM (
      SELECT *
      FROM public.admin_activity_logs aal
      WHERE aal.entity_type = 'service_request'
        AND aal.entity_id = p_request_id::text
      ORDER BY aal.created_at DESC
      LIMIT 25
    ) l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'status', CASE WHEN v_row.status = 'declined' THEN 'rejected' ELSE v_row.status END,
    'description', v_row.description,
    'location', v_row.location,
    'delivery_type', v_row.delivery_type,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'completed_at', v_row.completed_at,
    'completed_by', v_row.completed_by,
    'completed_by_name', v_row.completed_by_name,
    'has_active_dispute', COALESCE(v_row.has_active_dispute, false),
    'evidence_preservation_hold', COALESCE(v_row.evidence_preservation_hold, false),
    'active_dispute_id', v_row.active_dispute_id,
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'auto_cancel_at', v_auto_cancel_at,
    'expiry_state', v_expiry_state,
    'can_force_cancel', (v_row.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')),
    'customer', jsonb_build_object(
      'id', v_row.customer_id,
      'full_name', v_row.customer_name,
      'email', v_row.customer_email,
      'avatar_url', v_row.customer_avatar_url,
      'account_status', v_row.customer_account_status,
      'city', v_row.customer_city
    ),
    'provider', jsonb_build_object(
      'id', v_row.provider_id,
      'user_id', v_row.provider_user_id,
      'display_name', v_row.provider_name,
      'slug', v_row.provider_slug,
      'verification_status', v_row.provider_verification_status,
      'is_published', v_row.provider_is_published,
      'avatar_url', v_row.provider_avatar_url,
      'account_status', v_row.provider_account_status,
      'city', v_row.provider_city
    ),
    'service', jsonb_build_object(
      'id', v_row.service_id,
      'slug', v_row.service_slug,
      'title_ar', v_row.service_title_ar,
      'title_en', v_row.service_title_en,
      'pricing_model', v_row.service_pricing_model,
      'price_amount', v_row.service_price_amount,
      'currency_code', v_row.service_currency_code,
      'pricing_unit', v_row.service_pricing_unit,
      'status', v_row.service_status,
      'category_name_ar', v_row.category_name_ar,
      'category_name_en', v_row.category_name_en
    ),
    'payment', jsonb_build_object(
      'agreed_amount', v_row.agreed_amount,
      'agreed_currency', v_row.agreed_currency,
      'payment_timing', v_row.payment_timing,
      'upfront_required_amount', v_row.upfront_required_amount,
      'agreement_status', v_row.agreement_status,
      'agreement_version', v_row.agreement_version,
      'agreement_is_free', v_row.agreement_is_free,
      'agreement_approved_at', v_row.agreement_approved_at,
      'payment_terms_note', v_row.payment_terms_note,
      'overall_status', v_payment_status,
      'payment_gate', v_payment_gate,
      'receipts', v_receipts
    ),
    'deliveries', v_deliveries,
    'disputes', v_disputes,
    'history', v_history,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;


--
-- Name: admin_get_schema_health(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_schema_health() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_latest_version text := NULL;
  v_latest_name text := NULL;
  v_applied_count bigint := 0;
  v_inspectable boolean := false;
BEGIN
  IF app_private.actor_id() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read permission required.';
  END IF;

  BEGIN
    SELECT
      count(*)::bigint,
      max(migration)
    INTO v_applied_count, v_latest_version
    FROM public.migrations;

    IF v_latest_version IS NOT NULL THEN
      SELECT migration
      INTO v_latest_name
      FROM public.migrations
      WHERE migration = v_latest_version
      LIMIT 1;
    END IF;

    v_inspectable := true;
  EXCEPTION WHEN OTHERS THEN
    v_inspectable := false;
    v_latest_version := NULL;
    v_latest_name := NULL;
    v_applied_count := 0;
  END;

  RETURN jsonb_build_object(
    'inspectable', v_inspectable,
    'applied_count', v_applied_count,
    'latest_version', v_latest_version,
    'latest_name', v_latest_name
  );
END;
$$;


--
-- Name: admin_get_service_detail(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_service_detail(p_service_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_row record;
  v_req_stats jsonb;
  v_rating_stats jsonb;
  v_audit_logs jsonb := '[]'::jsonb;
  v_can_read_audit boolean := false;
  v_block_reason text := NULL;
  v_readiness jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_services() THEN
    RAISE EXCEPTION 'FORBIDDEN: services:read permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  SELECT
    s.*,
    pp.id AS prov_id,
    pp.user_id AS prov_user_id,
    pp.display_name AS prov_display_name,
    pp.slug AS prov_slug,
    pr.avatar_url AS prov_avatar_url,
    pp.verification_status::text AS prov_verification_status,
    pp.identity_verification_status AS prov_identity_status,
    pp.service_publication_restricted AS prov_pub_restricted,
    pp.is_published AS prov_is_published,
    pp.city AS prov_city,
    pp.area AS prov_area,
    COALESCE(prov_rev.average_rating, 0) AS prov_average_rating,
    COALESCE(prov_rev.total_reviews, 0) AS prov_total_reviews,
    COALESCE(pr.account_status, 'active') AS prov_account_status,
    COALESCE(pr.is_active, true) AS prov_profile_is_active,
    c.name_ar AS cat_name_ar,
    c.name_en AS cat_name_en,
    c.is_active AS cat_is_active,
    sc.name_ar AS sub_name_ar,
    sc.name_en AS sub_name_en,
    sc.is_active AS sub_is_active
  INTO v_row
  FROM public.services s
  INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
  INNER JOIN public.profiles pr ON pr.id = pp.user_id
  INNER JOIN public.categories c ON c.id = s.category_id
  LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
  LEFT JOIN LATERAL (
    SELECT
      COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS total_reviews
    FROM public.reviews r
    WHERE r.provider_id = pp.id
      AND r.is_visible = true
  ) prov_rev ON true
  WHERE s.id = p_service_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  SELECT jsonb_build_object(
    'total', count(*)::integer,
    'active', count(*) FILTER (
      WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
    )::integer,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::integer,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::integer,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::integer,
    'delivered', count(*) FILTER (WHERE sr.status = 'delivered')::integer,
    'revision_requested', count(*) FILTER (WHERE sr.status = 'revision_requested')::integer,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::integer,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::integer,
    'declined', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::integer
  )
  INTO v_req_stats
  FROM public.service_requests sr
  WHERE sr.service_id = p_service_id;

  SELECT jsonb_build_object(
    'service_average_rating', COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    'service_reviews_count', count(r.id)::integer,
    'provider_average_rating', COALESCE(v_row.prov_average_rating, 0),
    'provider_total_reviews', COALESCE(v_row.prov_total_reviews, 0)
  )
  INTO v_rating_stats
  FROM public.service_requests sr
  INNER JOIN public.reviews r ON r.service_request_id = sr.id
  WHERE sr.service_id = p_service_id
    AND r.is_visible = true;

  v_readiness := public.evaluate_provider_readiness_internal(v_row.prov_id);

  IF v_row.status::text = 'published' THEN
    v_block_reason := 'already_published';
  ELSIF v_row.prov_profile_is_active = false OR v_row.prov_account_status <> 'active' THEN
    v_block_reason := 'provider_suspended';
  ELSIF v_row.prov_is_published = false THEN
    v_block_reason := 'provider_unpublished';
  ELSIF COALESCE(v_row.prov_identity_status, 'not_submitted') <> 'approved' THEN
    v_block_reason := 'provider_identity_unapproved';
  ELSIF COALESCE(v_row.prov_pub_restricted, false) = true THEN
    v_block_reason := 'provider_publication_restricted';
  ELSIF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
    v_block_reason := 'provider_requirements_incomplete';
  ELSIF v_row.cat_is_active = false THEN
    v_block_reason := 'category_inactive';
  ELSIF v_row.subcategory_id IS NOT NULL AND COALESCE(v_row.sub_is_active, false) = false THEN
    v_block_reason := 'subcategory_inactive';
  END IF;

  v_can_read_audit := public.has_admin_permission('audit:read');
  IF v_can_read_audit THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', l.id,
          'action_type', l.action_type,
          'reason', l.reason,
          'previous_data', l.previous_data,
          'new_data', l.new_data,
          'admin_id', l.admin_id,
          'admin_name', COALESCE(ap.full_name, 'Admin'),
          'created_at', l.created_at
        )
        ORDER BY l.created_at DESC
      ),
      '[]'::jsonb
    )
    INTO v_audit_logs
    FROM (
      SELECT *
      FROM public.admin_activity_logs aal
      WHERE aal.entity_type = 'service'
        AND aal.entity_id = p_service_id::text
      ORDER BY aal.created_at DESC
      LIMIT 15
    ) l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id;
  END IF;

  RETURN jsonb_build_object(
    'id', v_row.id,
    'slug', v_row.slug,
    'title_ar', v_row.title_ar,
    'title_en', v_row.title_en,
    'description_ar', v_row.description_ar,
    'description_en', v_row.description_en,
    'cover_image_url', v_row.cover_image_url,
    'pricing_model', v_row.pricing_model::text,
    'price_amount', v_row.price_amount,
    'currency_code', v_row.currency_code,
    'pricing_unit', v_row.pricing_unit,
    'delivery_type', v_row.delivery_type::text,
    'city', COALESCE(NULLIF(btrim(v_row.city), ''), NULLIF(btrim(v_row.prov_city), '')),
    'area', COALESCE(NULLIF(btrim(v_row.area), ''), NULLIF(btrim(v_row.prov_area), '')),
    'status', v_row.status::text,
    'is_active', v_row.is_active,
    'created_at', v_row.created_at,
    'updated_at', v_row.updated_at,
    'provider', jsonb_build_object(
      'id', v_row.prov_id,
      'user_id', v_row.prov_user_id,
      'display_name', v_row.prov_display_name,
      'slug', v_row.prov_slug,
      'avatar_url', v_row.prov_avatar_url,
      'verification_status', v_row.prov_verification_status,
      'is_published', v_row.prov_is_published,
      'account_status', v_row.prov_account_status,
      'profile_is_active', v_row.prov_profile_is_active,
      'average_rating', v_row.prov_average_rating,
      'total_reviews', v_row.prov_total_reviews
    ),
    'category', jsonb_build_object(
      'id', v_row.category_id,
      'name_ar', v_row.cat_name_ar,
      'name_en', v_row.cat_name_en,
      'is_active', v_row.cat_is_active
    ),
    'subcategory', CASE
      WHEN v_row.subcategory_id IS NOT NULL THEN jsonb_build_object(
        'id', v_row.subcategory_id,
        'name_ar', v_row.sub_name_ar,
        'name_en', v_row.sub_name_en,
        'is_active', v_row.sub_is_active
      )
      ELSE NULL
    END,
    'requests', v_req_stats,
    'ratings', v_rating_stats,
    'can_delete', ((v_req_stats->>'total')::integer = 0),
    'can_reactivate', (v_row.status::text <> 'published' AND v_block_reason IS NULL),
    'reactivation_block_reason', v_block_reason,
    'can_read_audit', v_can_read_audit,
    'audit_logs', v_audit_logs
  );
END;
$$;


--
-- Name: admin_get_user_detail(uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_get_user_detail(p_target_user_id uuid, p_audit_limit integer DEFAULT 25, p_audit_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_profile record;
  v_provider jsonb := NULL;
  v_provider_qualifications jsonb := '[]'::jsonb;
  v_recent_requests jsonb := '[]'::jsonb;
  v_recent_reviews jsonb := '[]'::jsonb;
  v_admin_assignment jsonb := NULL;
  v_admin_role_row record;
  v_requests_customer bigint := 0;
  v_reviews_written bigint := 0;
  v_reviews_received bigint := 0;
  v_services_count bigint := 0;
  v_requests_provider bigint := 0;
  v_provider_id uuid := NULL;
  v_portfolio_count bigint := 0;
  v_qualifications_count bigint := 0;
  v_audit_limit integer := LEAST(GREATEST(COALESCE(p_audit_limit, 25), 1), 100);
  v_audit_offset integer := GREATEST(COALESCE(p_audit_offset, 0), 0);
  v_audit_total bigint := 0;
  v_audit_logs jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.has_admin_permission('users:read') THEN
    RAISE EXCEPTION 'Unauthorized: users:read permission required.';
  END IF;

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS resolved_email,
    p.contact_email,
    p.phone,
    p.avatar_url,
    p.bio,
    p.city,
    p.area,
    p.role::text AS role,
    p.account_status,
    p.is_active,
    p.preferred_locale,
    p.is_phone_visible,
    p.is_email_visible,
    p.created_at,
    p.updated_at,
    p.suspended_at,
    p.suspended_by,
    sb.full_name AS suspended_by_name,
    p.suspension_reason,
    au.email_verified_at AS email_confirmed_at,
    au.last_sign_in_at
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN public.users au ON au.id = p.id
  LEFT JOIN public.profiles sb ON sb.id = p.suspended_by
  WHERE p.id = p_target_user_id;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  -- Resolve actual administrative role & permissions (explicit `admin_roles` or legacy profile admin)
  SELECT
    ar.id,
    ar.role,
    ar.permissions,
    ar.is_active,
    ar.notes,
    ar.assigned_by,
    ab.full_name AS assigned_by_name,
    ar.created_at,
    ar.updated_at
  INTO v_admin_role_row
  FROM public.admin_roles ar
  LEFT JOIN public.profiles ab ON ab.id = ar.assigned_by
  WHERE ar.user_id = p_target_user_id
  ORDER BY ar.is_active DESC, ar.updated_at DESC
  LIMIT 1;

  IF v_admin_role_row.id IS NOT NULL THEN
    v_admin_assignment := jsonb_build_object(
      'role', v_admin_role_row.role,
      'permissions', COALESCE(v_admin_role_row.permissions, ARRAY[]::text[]),
      'is_active', v_admin_role_row.is_active,
      'is_super_admin', (v_admin_role_row.is_active = true AND v_admin_role_row.role = 'super_admin'),
      'is_legacy_profile_admin', false,
      'notes', v_admin_role_row.notes,
      'assigned_by', v_admin_role_row.assigned_by,
      'assigned_by_name', v_admin_role_row.assigned_by_name,
      'created_at', v_admin_role_row.created_at,
      'updated_at', v_admin_role_row.updated_at
    );
  ELSIF v_profile.role = 'admin' THEN
    v_admin_assignment := jsonb_build_object(
      'role', 'admin',
      'permissions', ARRAY['all']::text[],
      'is_active', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_super_admin', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_legacy_profile_admin', true,
      'notes', NULL,
      'assigned_by', NULL,
      'assigned_by_name', NULL,
      'created_at', v_profile.created_at,
      'updated_at', v_profile.updated_at
    );
  END IF;

  SELECT pp.id INTO v_provider_id
  FROM public.provider_profiles pp
  WHERE pp.user_id = p_target_user_id;

  IF v_provider_id IS NOT NULL THEN
    SELECT count(*) INTO v_services_count FROM public.services WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_portfolio_count FROM public.portfolio_items WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_qualifications_count FROM public.qualifications WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_requests_provider FROM public.service_requests WHERE provider_id = v_provider_id;
    SELECT count(*) INTO v_reviews_received FROM public.reviews WHERE provider_id = v_provider_id;

    SELECT jsonb_build_object(
      'id', pp.id,
      'slug', pp.slug,
      'display_name', pp.display_name,
      'headline_ar', pp.headline_ar,
      'headline_en', pp.headline_en,
      'bio_ar', pp.bio_ar,
      'bio_en', pp.bio_en,
      'primary_specialization', pp.primary_specialization,
      'skills', COALESCE(pp.skills, '{}'::text[]),
      'years_of_experience', pp.years_of_experience,
      'verification_status', pp.verification_status::text,
      'verified_at', pp.verified_at,
      'is_available', pp.is_available,
      'is_published', pp.is_published,
      'delivery_preference', pp.delivery_preference::text,
      'city', pp.city,
      'area', pp.area,
      'created_at', pp.created_at,
      'updated_at', pp.updated_at,
      'services_count', v_services_count,
      'portfolio_count', v_portfolio_count,
      'qualifications_count', v_qualifications_count
    )
    INTO v_provider
    FROM public.provider_profiles pp
    WHERE pp.id = v_provider_id;

    -- Real provider qualifications list (bounded, strictly omitting raw storage paths)
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', q.id,
          'title', q.title,
          'institution_name', q.institution_name,
          'credential_type', q.credential_type::text,
          'issue_year', q.issue_year,
          'verification_status', q.verification_status::text,
          'verified_at', q.verified_at,
          'rejection_reason', q.rejection_reason,
          'has_supporting_document', (q.document_storage_path IS NOT NULL),
          'created_at', q.created_at
        )
        ORDER BY q.created_at DESC, q.id DESC
      ),
      '[]'::jsonb
    )
    INTO v_provider_qualifications
    FROM (
      SELECT
        id,
        title,
        institution_name,
        credential_type,
        issue_year,
        verification_status,
        verified_at,
        rejection_reason,
        document_storage_path,
        created_at
      FROM public.qualifications
      WHERE provider_id = v_provider_id
      ORDER BY created_at DESC, id DESC
      LIMIT 20
    ) q;
  END IF;

  SELECT count(*) INTO v_requests_customer
  FROM public.service_requests
  WHERE customer_id = p_target_user_id;

  SELECT count(*) INTO v_reviews_written
  FROM public.reviews
  WHERE customer_id = p_target_user_id;

  -- Real latest service requests linked to user (as customer or provider)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rr.id,
        'status', rr.status,
        'role_in_request', rr.role_in_request,
        'service_id', rr.service_id,
        'service_title_ar', rr.service_title_ar,
        'service_title_en', rr.service_title_en,
        'counterpart_name', rr.counterpart_name,
        'agreed_amount', rr.agreed_amount,
        'agreed_currency', rr.agreed_currency,
        'created_at', rr.created_at
      )
      ORDER BY rr.created_at DESC, rr.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_requests
  FROM (
    SELECT
      sr.id,
      sr.status,
      CASE
        WHEN sr.customer_id = p_target_user_id THEN 'customer'
        ELSE 'provider'
      END AS role_in_request,
      sr.service_id,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      CASE
        WHEN sr.customer_id = p_target_user_id THEN pp_req.display_name
        ELSE cust_p.full_name
      END AS counterpart_name,
      sr.agreed_amount,
      sr.agreed_currency,
      sr.created_at
    FROM public.service_requests sr
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.provider_profiles pp_req ON pp_req.id = sr.provider_id
    LEFT JOIN public.profiles cust_p ON cust_p.id = sr.customer_id
    WHERE sr.customer_id = p_target_user_id
       OR (v_provider_id IS NOT NULL AND sr.provider_id = v_provider_id)
    ORDER BY sr.created_at DESC, sr.id DESC
    LIMIT 10
  ) rr;

  -- Real latest reviews linked to user (written as customer or received as provider)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', rv.id,
        'rating', rv.rating,
        'comment', rv.comment,
        'is_visible', rv.is_visible,
        'role_in_review', rv.role_in_review,
        'service_request_id', rv.service_request_id,
        'counterpart_name', rv.counterpart_name,
        'created_at', rv.created_at
      )
      ORDER BY rv.created_at DESC, rv.id DESC
    ),
    '[]'::jsonb
  )
  INTO v_recent_reviews
  FROM (
    SELECT
      r.id,
      r.rating,
      r.comment,
      r.is_visible,
      CASE
        WHEN r.customer_id = p_target_user_id THEN 'author'
        ELSE 'recipient'
      END AS role_in_review,
      r.service_request_id,
      CASE
        WHEN r.customer_id = p_target_user_id THEN pp_rev.display_name
        ELSE cust_rev.full_name
      END AS counterpart_name,
      r.created_at
    FROM public.reviews r
    LEFT JOIN public.provider_profiles pp_rev ON pp_rev.id = r.provider_id
    LEFT JOIN public.profiles cust_rev ON cust_rev.id = r.customer_id
    WHERE r.customer_id = p_target_user_id
       OR (v_provider_id IS NOT NULL AND r.provider_id = v_provider_id)
    ORDER BY r.created_at DESC, r.id DESC
    LIMIT 10
  ) rv;

  -- Bounded, paginated audit logs (never unbounded)
  WITH scoped_logs AS (
    SELECT
      l.id,
      l.admin_id,
      ap.full_name AS admin_name,
      COALESCE(ap.email, aau.email) AS admin_email,
      l.target_user_id,
      l.action_type,
      l.previous_status,
      l.new_status,
      l.reason,
      l.created_at,
      count(*) OVER()::bigint AS _total_logs
    FROM public.admin_audit_logs l
    LEFT JOIN public.profiles ap ON ap.id = l.admin_id
    LEFT JOIN public.users aau ON aau.id = l.admin_id
    WHERE l.target_user_id = p_target_user_id
  ),
  paged_logs AS (
    SELECT *
    FROM scoped_logs
    ORDER BY created_at DESC, id DESC
    LIMIT v_audit_limit
    OFFSET v_audit_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_logs) FROM paged_logs),
      (SELECT count(*)::bigint FROM scoped_logs)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pl.id,
            'admin_id', pl.admin_id,
            'admin_name', pl.admin_name,
            'admin_email', pl.admin_email,
            'target_user_id', pl.target_user_id,
            'action_type', pl.action_type,
            'previous_status', pl.previous_status,
            'new_status', pl.new_status,
            'reason', pl.reason,
            'created_at', pl.created_at
          )
          ORDER BY pl.created_at DESC, pl.id DESC
        )
        FROM paged_logs pl
      ),
      '[]'::jsonb
    )
  INTO v_audit_total, v_audit_logs;

  RETURN jsonb_build_object(
    'user', jsonb_build_object(
      'id', v_profile.id,
      'full_name', v_profile.full_name,
      'email', v_profile.resolved_email,
      'contact_email', v_profile.contact_email,
      'phone', v_profile.phone,
      'avatar_url', v_profile.avatar_url,
      'bio', v_profile.bio,
      'city', v_profile.city,
      'area', v_profile.area,
      'role', v_profile.role,
      'account_status', v_profile.account_status,
      'is_active', v_profile.is_active,
      'preferred_locale', v_profile.preferred_locale,
      'is_phone_visible', v_profile.is_phone_visible,
      'is_email_visible', v_profile.is_email_visible,
      'email_confirmed_at', v_profile.email_confirmed_at,
      'last_sign_in_at', v_profile.last_sign_in_at,
      'created_at', v_profile.created_at,
      'updated_at', v_profile.updated_at,
      'suspended_at', v_profile.suspended_at,
      'suspended_by', v_profile.suspended_by,
      'suspended_by_name', v_profile.suspended_by_name,
      'suspension_reason', v_profile.suspension_reason
    ),
    'admin_assignment', v_admin_assignment,
    'provider_profile', v_provider,
    'provider_qualifications', v_provider_qualifications,
    'recent_requests', v_recent_requests,
    'recent_reviews', v_recent_reviews,
    'activity_summary', jsonb_build_object(
      'requests_as_customer_count', v_requests_customer,
      'reviews_written_count', v_reviews_written,
      'reviews_received_count', v_reviews_received,
      'services_count', v_services_count,
      'requests_as_provider_count', v_requests_provider
    ),
    'audit_logs', v_audit_logs,
    'audit_logs_meta', jsonb_build_object(
      'total_count', v_audit_total,
      'limit', v_audit_limit,
      'offset', v_audit_offset,
      'has_more', (v_audit_offset + v_audit_limit) < v_audit_total
    )
  );
END;
$$;


--
-- Name: admin_hide_review(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_hide_review(p_review_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a moderation reason of at least 5 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: moderation reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  IF v_review.is_visible = false THEN
    RAISE EXCEPTION 'ALREADY_HIDDEN: review is already hidden.';
  END IF;

  UPDATE public.reviews
  SET
    is_visible = false,
    moderated_by = v_admin_id,
    moderated_at = v_now,
    moderation_reason = v_clean_reason
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'hide_review',
    jsonb_build_object(
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    jsonb_build_object(
      'is_visible', false,
      'moderated_by', v_admin_id,
      'moderated_at', v_now,
      'moderation_reason', v_clean_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    v_clean_reason
  );

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'is_visible', false,
    'moderated_by', v_admin_id,
    'moderated_at', v_now,
    'moderation_reason', v_clean_reason,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_issue_permanent_trust_restriction(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_issue_permanent_trust_restriction(p_target_user_id uuid, p_reason_visible text, p_internal_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_now timestamptz := timezone('utc', now());
  v_restriction_id uuid;
  v_active_orders_count integer := 0;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: Only a super administrator may issue a permanent account restriction.';
  END IF;

  IF p_target_user_id IS NULL OR p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Invalid target user for permanent restriction.';
  END IF;

  IF char_length(btrim(COALESCE(p_reason_visible, ''))) < 10
     OR char_length(btrim(COALESCE(p_internal_reason, ''))) < 15 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Visible reason (10+ chars) and documented internal reason (15+ chars) required.';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = p_target_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Target user does not exist.';
  END IF;

  SELECT count(*)::integer INTO v_active_orders_count
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  WHERE sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
    AND (sr.customer_id = p_target_user_id OR pp.user_id = p_target_user_id);

  INSERT INTO public.user_trust_restrictions (
    user_id,
    restriction_type,
    role_scope,
    source,
    source_points_snapshot,
    reason_visible,
    internal_reason,
    is_active,
    starts_at,
    expires_at,
    created_by
  ) VALUES (
    p_target_user_id,
    'elevated_review_hold',
    'both',
    'manual_admin',
    0,
    left(btrim(p_reason_visible), 1000),
    left(btrim(p_internal_reason), 2000),
    true,
    v_now,
    NULL,
    v_admin_id
  )
  ON CONFLICT (user_id, restriction_type) WHERE is_active = true
  DO UPDATE SET
    source = 'manual_admin',
    reason_visible = EXCLUDED.reason_visible,
    internal_reason = EXCLUDED.internal_reason,
    expires_at = NULL,
    created_by = EXCLUDED.created_by
  RETURNING id INTO v_restriction_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'account_restriction',
    v_restriction_id::text,
    'issue_permanent_trust_restriction',
    NULL,
    jsonb_build_object(
      'target_user_id', p_target_user_id,
      'restriction_type', 'elevated_review_hold',
      'active_orders_preserved', v_active_orders_count
    ),
    p_internal_reason
  );

  RETURN jsonb_build_object(
    'restriction_id', v_restriction_id,
    'target_user_id', p_target_user_id,
    'active_orders_preserved', v_active_orders_count
  );
END;
$$;


--
-- Name: admin_list_activity_logs(uuid, text, text, timestamp with time zone, timestamp with time zone, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_activity_logs(p_admin_id uuid DEFAULT NULL::uuid, p_action_type text DEFAULT NULL::text, p_entity_type text DEFAULT NULL::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_search text DEFAULT NULL::text, p_limit integer DEFAULT 25, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text;
  v_action_type text;
  v_entity_type text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_actors jsonb := '[]'::jsonb;
  v_action_types jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.has_admin_permission('audit:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: audit:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_action_type := NULLIF(btrim(COALESCE(p_action_type, '')), '');
  v_entity_type := NULLIF(btrim(COALESCE(p_entity_type, '')), '');

  WITH filtered AS (
    SELECT
      l.id,
      l.admin_id,
      p.full_name AS admin_name,
      COALESCE(p.email, au.email) AS admin_email,
      l.entity_type,
      l.entity_id,
      l.action_type,
      l.previous_data,
      l.new_data,
      l.reason,
      l.created_at,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.admin_activity_logs l
    LEFT JOIN public.profiles p ON p.id = l.admin_id
    LEFT JOIN public.users au ON au.id = l.admin_id
    WHERE
      (p_admin_id IS NULL OR l.admin_id = p_admin_id)
      AND (v_action_type IS NULL OR v_action_type = 'all' OR l.action_type = v_action_type)
      AND (v_entity_type IS NULL OR v_entity_type = 'all' OR l.entity_type = v_entity_type)
      AND (p_date_from IS NULL OR l.created_at >= p_date_from)
      AND (p_date_to IS NULL OR l.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR l.entity_id ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.action_type ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.entity_type ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(l.reason, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.full_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY created_at DESC, id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pg.id,
            'admin_id', pg.admin_id,
            'admin_name', pg.admin_name,
            'admin_email', pg.admin_email,
            'entity_type', pg.entity_type,
            'entity_id', pg.entity_id,
            'action_type', pg.action_type,
            'previous_data', pg.previous_data,
            'new_data', pg.new_data,
            'reason', pg.reason,
            'created_at', pg.created_at
          )
          ORDER BY pg.created_at DESC, pg.id DESC
        )
        FROM paged pg
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', a.admin_id,
        'full_name', a.full_name
      )
      ORDER BY a.full_name ASC NULLS LAST
    ),
    '[]'::jsonb
  )
  INTO v_actors
  FROM (
    SELECT DISTINCT l.admin_id, p.full_name
    FROM public.admin_activity_logs l
    LEFT JOIN public.profiles p ON p.id = l.admin_id
  ) a;

  SELECT COALESCE(
    jsonb_agg(at_row.action_type ORDER BY at_row.action_type ASC),
    '[]'::jsonb
  )
  INTO v_action_types
  FROM (
    SELECT DISTINCT action_type
    FROM public.admin_activity_logs
  ) at_row;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'actors', v_actors,
    'action_types', v_action_types
  );
END;
$$;


--
-- Name: admin_list_admin_roles(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_admin_roles() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_items jsonb := '[]'::jsonb;
  v_active_super_admins bigint := 0;
  v_total_count bigint := 0;
  v_active_count bigint := 0;
  v_inactive_count bigint := 0;
  v_super_admin_count bigint := 0;
  v_admin_count bigint := 0;
  v_support_admin_count bigint := 0;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  v_active_super_admins := app_private.count_active_super_admins(NULL);

  WITH combined_roles AS (
    -- Explicit `public.admin_roles` records (active & disabled)
    SELECT
      ar.id AS id,
      ar.user_id AS user_id,
      p.full_name AS full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url AS avatar_url,
      p.account_status AS account_status,
      p.is_active AS profile_is_active,
      ar.role AS role,
      COALESCE(ar.permissions, ARRAY[]::text[]) AS permissions,
      ar.is_active AS is_active,
      (
        ar.is_active = true
        AND ar.role = 'super_admin'
        AND p.is_active = true
        AND p.account_status = 'active'
      ) AS is_super_admin,
      false AS is_legacy_profile_admin,
      ar.notes AS notes,
      ar.assigned_by AS assigned_by,
      ab.full_name AS assigned_by_name,
      au.last_sign_in_at AS last_sign_in_at,
      ar.created_at AS created_at,
      ar.updated_at AS updated_at,
      CASE ar.role
        WHEN 'super_admin' THEN 3
        WHEN 'admin' THEN 2
        WHEN 'support_admin' THEN 1
        ELSE 0
      END AS role_rank
    FROM public.admin_roles ar
    INNER JOIN public.profiles p ON p.id = ar.user_id
    LEFT JOIN public.users au ON au.id = p.id
    LEFT JOIN public.profiles ab ON ab.id = ar.assigned_by

    UNION ALL

    -- Legacy profile-only admins (`profiles.role = 'admin'` without an `admin_roles` row)
    SELECT
      NULL::uuid AS id,
      p.id AS user_id,
      p.full_name AS full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url AS avatar_url,
      p.account_status AS account_status,
      p.is_active AS profile_is_active,
      'admin'::text AS role,
      ARRAY['all']::text[] AS permissions,
      (p.is_active = true AND p.account_status = 'active') AS is_active,
      (p.is_active = true AND p.account_status = 'active') AS is_super_admin,
      true AS is_legacy_profile_admin,
      NULL::text AS notes,
      NULL::uuid AS assigned_by,
      NULL::text AS assigned_by_name,
      au.last_sign_in_at AS last_sign_in_at,
      p.created_at AS created_at,
      p.updated_at AS updated_at,
      3 AS role_rank
    FROM public.profiles p
    LEFT JOIN public.users au ON au.id = p.id
    WHERE p.role = 'admin'
      AND NOT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
      )
  )
  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE is_active = true)::bigint,
    count(*) FILTER (WHERE is_active = false)::bigint,
    count(*) FILTER (WHERE is_active = true AND (role = 'super_admin' OR is_legacy_profile_admin = true))::bigint,
    count(*) FILTER (WHERE is_active = true AND role = 'admin' AND is_legacy_profile_admin = false)::bigint,
    count(*) FILTER (WHERE is_active = true AND role = 'support_admin')::bigint,
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', cr.id,
          'user_id', cr.user_id,
          'full_name', cr.full_name,
          'email', cr.email,
          'avatar_url', cr.avatar_url,
          'account_status', cr.account_status,
          'profile_is_active', cr.profile_is_active,
          'role', cr.role,
          'permissions', cr.permissions,
          'is_active', cr.is_active,
          'is_super_admin', cr.is_super_admin,
          'is_legacy_profile_admin', cr.is_legacy_profile_admin,
          'notes', cr.notes,
          'assigned_by', cr.assigned_by,
          'assigned_by_name', cr.assigned_by_name,
          'last_sign_in_at', cr.last_sign_in_at,
          'created_at', cr.created_at,
          'updated_at', cr.updated_at
        )
        ORDER BY cr.is_active DESC, cr.role_rank DESC, cr.updated_at DESC, cr.user_id ASC
      ),
      '[]'::jsonb
    )
  INTO
    v_total_count,
    v_active_count,
    v_inactive_count,
    v_super_admin_count,
    v_admin_count,
    v_support_admin_count,
    v_items
  FROM combined_roles cr;

  RETURN jsonb_build_object(
    'items', v_items,
    'summary', jsonb_build_object(
      'total_count', v_total_count,
      'active_count', v_active_count,
      'inactive_count', v_inactive_count,
      'super_admin_count', v_super_admin_count,
      'admin_count', v_admin_count,
      'support_admin_count', v_support_admin_count,
      'active_super_admin_count', v_active_super_admins
    )
  );
END;
$$;


--
-- Name: admin_list_dispute_cases(text, text, text, boolean, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_dispute_cases(p_status text DEFAULT NULL::text, p_priority text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_assigned_to_me boolean DEFAULT false, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_priority text := NULLIF(lower(btrim(COALESCE(p_priority, ''))), '');
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.request_disputes d
  JOIN public.service_requests sr ON sr.id = d.request_id
  LEFT JOIN public.services s ON s.id = sr.service_id
  WHERE (v_status IS NULL OR d.status = v_status)
    AND (v_priority IS NULL OR d.priority = v_priority)
    AND (NOT COALESCE(p_assigned_to_me, false) OR d.assigned_admin_id = v_admin_id)
    AND (
      v_search_like IS NULL
      OR d.case_number ILIKE v_search_like ESCAPE '\'
      OR d.summary ILIKE v_search_like ESCAPE '\'
      OR COALESCE(s.title_ar, '') ILIKE v_search_like ESCAPE '\'
      OR COALESCE(s.title_en, '') ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE d.status WHEN 'appealed' THEN 0 WHEN 'submitted' THEN 1 WHEN 'open' THEN 1 WHEN 'awaiting_evidence' THEN 2 WHEN 'awaiting_response' THEN 3 WHEN 'under_review' THEN 4 ELSE 5 END,
          CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          d.created_at DESC,
          d.id DESC
      ) AS row_rank,
      jsonb_build_object(
        'id', d.id,
        'caseNumber', d.case_number,
        'requestId', d.request_id,
        'requestStatus', sr.status,
        'serviceTitleAr', s.title_ar,
        'serviceTitleEn', s.title_en,
        'customerName', cp.full_name,
        'providerName', pp.display_name,
        'openedByRole', d.opened_by_role,
        'reasonCategory', d.reason_category,
        'status', d.status,
        'priority', d.priority,
        'appealStatus', d.appeal_status,
        'assignedAdminId', d.assigned_admin_id,
        'assignedAdminName', ap.full_name,
        'adminHandlingDeadlineAt', d.admin_handling_deadline_at,
        'adminHandlingOverdueAt', d.admin_handling_overdue_at,
        'evidenceCount', (SELECT count(*) FROM public.dispute_case_evidence e WHERE e.dispute_id = d.id),
        'createdAt', d.created_at,
        'updatedAt', d.updated_at
      ) AS row_json
    FROM public.request_disputes d
    JOIN public.service_requests sr ON sr.id = d.request_id
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cp ON cp.id = sr.customer_id
    LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    LEFT JOIN public.profiles ap ON ap.id = d.assigned_admin_id
    WHERE (v_status IS NULL OR d.status = v_status)
      AND (v_priority IS NULL OR d.priority = v_priority)
      AND (NOT COALESCE(p_assigned_to_me, false) OR d.assigned_admin_id = v_admin_id)
      AND (
        v_search_like IS NULL
        OR d.case_number ILIKE v_search_like ESCAPE '\'
        OR d.summary ILIKE v_search_like ESCAPE '\'
        OR COALESCE(s.title_ar, '') ILIKE v_search_like ESCAPE '\'
        OR COALESCE(s.title_en, '') ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY
      CASE d.status WHEN 'appealed' THEN 0 WHEN 'submitted' THEN 1 WHEN 'open' THEN 1 WHEN 'awaiting_evidence' THEN 2 WHEN 'awaiting_response' THEN 3 WHEN 'under_review' THEN 4 ELSE 5 END,
      CASE d.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      d.created_at DESC,
      d.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;


--
-- Name: admin_list_identity_submissions(text, text, text, text, text, timestamp with time zone, timestamp with time zone, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_identity_submissions(p_search text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_review_queue text DEFAULT 'all'::text, p_priority text DEFAULT 'all'::text, p_assigned_filter text DEFAULT 'all'::text, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_queue text := lower(btrim(COALESCE(p_review_queue, 'all')));
  v_priority text := lower(btrim(COALESCE(p_priority, 'all')));
  v_assigned text := lower(btrim(COALESCE(p_assigned_filter, 'all')));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_summary jsonb;
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_reviewers jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  -- Summary counters across latest submission per provider
  WITH latest_per_provider AS (
    SELECT DISTINCT ON (s.provider_id) s.*
    FROM public.provider_identity_submissions s
    ORDER BY s.provider_id, s.submission_version DESC
  )
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending_review', count(*) FILTER (WHERE status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))::bigint,
    'ready_quick_review', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review') AND review_queue = 'ready_quick_review')::bigint,
    'detailed_review', count(*) FILTER (WHERE status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') AND review_queue = 'detailed_review')::bigint,
    'resubmission_suggested', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review') AND review_queue = 'resubmission_suggested')::bigint,
    'technical_failure', count(*) FILTER (WHERE status IN ('screening_completed', 'under_review', 'screening_pending') AND review_queue = 'technical_failure')::bigint,
    'resubmission_required', count(*) FILTER (WHERE status = 'resubmission_required')::bigint,
    'approved', count(*) FILTER (WHERE status = 'approved')::bigint,
    'rejected', count(*) FILTER (WHERE status = 'rejected')::bigint,
    'assigned_to_me', count(*) FILTER (WHERE assigned_reviewer_id = v_admin_id AND status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))::bigint
  )
  INTO v_summary
  FROM latest_per_provider;

  -- Available reviewers list (active super_admin or explicit identity:review holders)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'full_name', COALESCE(NULLIF(btrim(p.full_name), ''), p.email, 'Reviewer')
      )
      ORDER BY COALESCE(NULLIF(btrim(p.full_name), ''), p.email) ASC
    ),
    '[]'::jsonb
  )
  INTO v_reviewers
  FROM public.profiles p
  WHERE p.is_active = true
    AND p.account_status = 'active'
    AND (
      EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = p.id
          AND ar.is_active = true
          AND (
            ar.role = 'super_admin'
            OR (
              ar.role IN ('admin', 'support_admin')
              AND EXISTS (
                SELECT 1
                FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
                WHERE lower(btrim(perm)) = 'identity:review'
              )
            )
          )
      )
      OR (
        p.role = 'admin'
        AND NOT EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = p.id
            AND ar.is_active = true
        )
      )
    );

  WITH latest_per_provider AS (
    SELECT DISTINCT ON (s.provider_id) s.*
    FROM public.provider_identity_submissions s
    ORDER BY s.provider_id, s.submission_version DESC
  ),
  filtered AS (
    SELECT
      s.id,
      s.provider_id,
      s.user_id,
      s.document_type,
      s.submission_version,
      s.status,
      s.screening_status,
      s.review_queue,
      s.review_priority,
      s.assigned_reviewer_id,
      s.assigned_at,
      s.reviewer_id,
      s.decision,
      s.decision_at,
      s.screening_model,
      s.screening_version,
      s.screening_completed_at,
      s.submitted_at,
      s.legal_hold,
      (s.documents_purged_at IS NOT NULL) AS documents_purged,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pp.city AS provider_city,
      pp.verification_status::text AS provider_profile_verification_status,
      pr.full_name AS owner_name,
      pr.email AS owner_email,
      pr.account_status AS owner_account_status,
      ap.full_name AS assigned_reviewer_name,
      rp.full_name AS reviewer_name,
      (SELECT count(*)::integer FROM public.provider_identity_documents d WHERE d.submission_id = s.id) AS documents_count,
      count(*) OVER() AS full_count
    FROM latest_per_provider s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    INNER JOIN public.profiles pr ON pr.id = s.user_id
    LEFT JOIN public.profiles ap ON ap.id = s.assigned_reviewer_id
    LEFT JOIN public.profiles rp ON rp.id = s.reviewer_id
    WHERE
      (
        v_status = 'all'
        OR (v_status = 'pending_review' AND s.status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review'))
        OR s.status = v_status
      )
      AND (v_queue = 'all' OR s.review_queue = v_queue)
      AND (v_priority = 'all' OR s.review_priority = v_priority)
      AND (
        v_assigned = 'all'
        OR (v_assigned = 'mine' AND s.assigned_reviewer_id = v_admin_id)
        OR (v_assigned = 'unassigned' AND s.assigned_reviewer_id IS NULL)
        OR (v_assigned ~* '^[0-9a-f-]{36}$' AND s.assigned_reviewer_id = v_assigned::uuid)
      )
      AND (p_date_from IS NULL OR s.submitted_at >= p_date_from)
      AND (p_date_to IS NULL OR s.submitted_at <= p_date_to)
      AND (
        v_search IS NULL
        OR pp.display_name ILIKE '%' || v_search || '%'
        OR pp.slug ILIKE '%' || v_search || '%'
        OR COALESCE(pr.full_name, '') ILIKE '%' || v_search || '%'
        OR COALESCE(pr.email, '') ILIKE '%' || v_search || '%'
        OR COALESCE(pp.city, '') ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE s.review_priority
        WHEN 'urgent' THEN 1
        WHEN 'high' THEN 2
        WHEN 'normal' THEN 3
        ELSE 4
      END ASC,
      s.submitted_at ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(f.full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'provider_id', f.provider_id,
          'user_id', f.user_id,
          'provider_display_name', f.provider_display_name,
          'provider_slug', f.provider_slug,
          'provider_city', f.provider_city,
          'provider_profile_verification_status', f.provider_profile_verification_status,
          'owner_name', f.owner_name,
          'owner_email', f.owner_email,
          'owner_account_status', f.owner_account_status,
          'document_type', f.document_type,
          'submission_version', f.submission_version,
          'status', f.status,
          'screening_status', f.screening_status,
          'review_queue', f.review_queue,
          'review_priority', f.review_priority,
          'assigned_reviewer_id', f.assigned_reviewer_id,
          'assigned_reviewer_name', f.assigned_reviewer_name,
          'assigned_at', f.assigned_at,
          'reviewer_id', f.reviewer_id,
          'reviewer_name', f.reviewer_name,
          'decision', f.decision,
          'decision_at', f.decision_at,
          'screening_model', f.screening_model,
          'screening_version', f.screening_version,
          'screening_completed_at', f.screening_completed_at,
          'submitted_at', f.submitted_at,
          'documents_count', f.documents_count,
          'legal_hold', f.legal_hold,
          'documents_purged', f.documents_purged
        )
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'summary', COALESCE(v_summary, '{}'::jsonb),
    'reviewers', v_reviewers
  );
END;
$_$;


--
-- Name: admin_list_locations(text, text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_locations(p_search text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_level text DEFAULT 'all'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text;
  v_status text;
  v_level text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_cities jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_total_count bigint := 0;
  v_active_count bigint := 0;
  v_inactive_count bigint := 0;
  v_cities_count bigint := 0;
  v_districts_count bigint := 0;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_status := CASE WHEN p_status IN ('all', 'active', 'inactive') THEN p_status ELSE 'all' END;
  v_level := CASE WHEN p_level IN ('all', 'city', 'district') THEN p_level ELSE 'all' END;

  SELECT
    count(*)::bigint,
    count(*) FILTER (WHERE is_active = true)::bigint,
    count(*) FILTER (WHERE is_active = false)::bigint,
    count(*) FILTER (WHERE level = 'city')::bigint,
    count(*) FILTER (WHERE level = 'district')::bigint
  INTO v_total_count, v_active_count, v_inactive_count, v_cities_count, v_districts_count
  FROM public.locations;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'slug', c.slug,
        'name_ar', c.name_ar,
        'name_en', c.name_en,
        'is_active', c.is_active,
        'sort_order', c.sort_order
      )
      ORDER BY c.sort_order ASC, c.name_ar ASC
    ),
    '[]'::jsonb
  )
  INTO v_cities
  FROM public.locations c
  WHERE c.level = 'city';

  WITH profile_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.profiles
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  provider_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.provider_profiles
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  service_counts AS (
    SELECT location_id, count(*)::integer AS cnt
    FROM public.services
    WHERE location_id IS NOT NULL
    GROUP BY location_id
  ),
  child_counts AS (
    SELECT parent_id, count(*)::integer AS cnt
    FROM public.locations
    WHERE parent_id IS NOT NULL
    GROUP BY parent_id
  ),
  filtered AS (
    SELECT
      l.id,
      l.parent_id,
      p.name_ar AS parent_name_ar,
      p.name_en AS parent_name_en,
      l.level::text AS level,
      l.slug,
      l.name_ar,
      l.name_en,
      l.country_code,
      l.sort_order,
      l.is_active,
      l.created_at,
      l.updated_at,
      COALESCE(cc.cnt, 0) AS children_count,
      COALESCE(pc.cnt, 0) AS profiles_count,
      COALESCE(prc.cnt, 0) AS providers_count,
      COALESCE(sc.cnt, 0) AS services_count,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.locations l
    LEFT JOIN public.locations p ON p.id = l.parent_id
    LEFT JOIN child_counts cc ON cc.parent_id = l.id
    LEFT JOIN profile_counts pc ON pc.location_id = l.id
    LEFT JOIN provider_counts prc ON prc.location_id = l.id
    LEFT JOIN service_counts sc ON sc.location_id = l.id
    WHERE
      (v_status = 'all' OR (v_status = 'active' AND l.is_active = true) OR (v_status = 'inactive' AND l.is_active = false))
      AND (v_level = 'all' OR l.level::text = v_level)
      AND (
        v_search IS NULL
        OR l.name_ar ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.name_en ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR l.slug ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY sort_order ASC, level ASC, name_ar ASC, id ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total_filtered'
          ORDER BY paged.sort_order ASC, paged.level ASC, paged.name_ar ASC, paged.id ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'cities', v_cities,
    'summary', jsonb_build_object(
      'total_count', v_total_count,
      'active_count', v_active_count,
      'inactive_count', v_inactive_count,
      'cities_count', v_cities_count,
      'districts_count', v_districts_count
    )
  );
END;
$$;


--
-- Name: admin_list_pending_qualifications(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_pending_qualifications(p_limit integer DEFAULT 30, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 30), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  WITH pending_q AS (
    SELECT
      q.id,
      q.provider_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      q.title,
      q.institution_name,
      q.credential_type::text AS credential_type,
      q.issue_year,
      (q.document_storage_path IS NOT NULL) AS has_supporting_document,
      q.document_file_name,
      q.verification_status::text AS verification_status,
      q.created_at,
      count(*) OVER()::bigint AS _total
    FROM public.qualifications q
    JOIN public.provider_profiles pp ON pp.id = q.provider_id
    WHERE q.verification_status = 'pending'
  ),
  paged AS (
    SELECT *
    FROM pending_q
    ORDER BY created_at ASC, id ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total) FROM paged),
      (SELECT count(*)::bigint FROM pending_q)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total'
          ORDER BY paged.created_at ASC, paged.id ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_total, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total
  );
END;
$$;


--
-- Name: admin_list_providers(text, text, text, text, uuid, text, boolean, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_providers(p_search text DEFAULT NULL::text, p_verification_status text DEFAULT 'all'::text, p_publication_status text DEFAULT 'all'::text, p_availability text DEFAULT 'all'::text, p_category_id uuid DEFAULT NULL::uuid, p_city text DEFAULT NULL::text, p_queue_only boolean DEFAULT false, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text;
  v_verification text;
  v_publication text;
  v_availability text;
  v_city text;
  v_limit integer;
  v_offset integer;
  v_items jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_summary jsonb;
  v_cities jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;
  v_verification := CASE
    WHEN p_verification_status IN ('all', 'pending', 'unverified', 'verified', 'rejected')
      THEN p_verification_status
    ELSE 'all'
  END;
  v_publication := CASE
    WHEN p_publication_status IN ('all', 'published', 'draft')
      THEN p_publication_status
    ELSE 'all'
  END;
  v_availability := CASE
    WHEN p_availability IN ('all', 'available', 'unavailable')
      THEN p_availability
    ELSE 'all'
  END;
  v_city := NULLIF(btrim(COALESCE(p_city, '')), '');
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  SELECT jsonb_build_object(
    'total_providers', count(*)::bigint,
    'pending_providers', count(*) FILTER (WHERE verification_status = 'pending')::bigint,
    'unverified_providers', count(*) FILTER (WHERE verification_status = 'unverified')::bigint,
    'verified_providers', count(*) FILTER (WHERE verification_status = 'verified')::bigint,
    'rejected_providers', count(*) FILTER (WHERE verification_status = 'rejected')::bigint,
    'published_providers', count(*) FILTER (WHERE is_published = true)::bigint,
    'pending_qualifications', (
      SELECT count(*)::bigint
      FROM public.qualifications q
      WHERE q.verification_status = 'pending'
    )
  )
  INTO v_summary
  FROM public.provider_profiles;

  SELECT COALESCE(jsonb_agg(city_val ORDER BY city_val), '[]'::jsonb)
  INTO v_cities
  FROM (
    SELECT DISTINCT btrim(city) AS city_val
    FROM public.provider_profiles
    WHERE city IS NOT NULL AND btrim(city) <> ''
  ) c;

  WITH qual_counts AS (
    SELECT
      q.provider_id,
      count(*)::integer AS total_qualifications,
      count(*) FILTER (WHERE q.verification_status = 'pending')::integer AS pending_qualifications,
      count(*) FILTER (WHERE q.verification_status = 'verified')::integer AS verified_qualifications
    FROM public.qualifications q
    GROUP BY q.provider_id
  ),
  svc_counts AS (
    SELECT
      s.provider_id,
      count(*)::integer AS total_services
    FROM public.services s
    GROUP BY s.provider_id
  ),
  filtered AS (
    SELECT
      pp.id,
      pp.user_id,
      pp.slug,
      pp.display_name,
      p.full_name AS owner_name,
      COALESCE(p.email, au.email) AS owner_email,
      p.avatar_url AS owner_avatar_url,
      p.account_status AS owner_account_status,
      pp.primary_category_id,
      cat.name_ar AS category_name_ar,
      cat.name_en AS category_name_en,
      pp.primary_specialization,
      pp.city,
      pp.area,
      pp.delivery_preference::text AS delivery_preference,
      pp.verification_status::text AS verification_status,
      pp.verified_at,
      pp.verified_by,
      pp.is_published,
      pp.is_available,
      pp.years_of_experience,
      pp.created_at,
      pp.updated_at,
      COALESCE(qc.total_qualifications, 0) AS qualifications_count,
      COALESCE(qc.pending_qualifications, 0) AS pending_qualifications_count,
      COALESCE(qc.verified_qualifications, 0) AS verified_qualifications_count,
      COALESCE(sc.total_services, 0) AS services_count,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.provider_profiles pp
    JOIN public.profiles p ON p.id = pp.user_id
    LEFT JOIN public.users au ON au.id = pp.user_id
    LEFT JOIN public.categories cat ON cat.id = pp.primary_category_id
    LEFT JOIN qual_counts qc ON qc.provider_id = pp.id
    LEFT JOIN svc_counts sc ON sc.provider_id = pp.id
    WHERE
      (v_verification = 'all' OR pp.verification_status::text = v_verification)
      AND (
        v_publication = 'all'
        OR (v_publication = 'published' AND pp.is_published = true)
        OR (v_publication = 'draft' AND pp.is_published = false)
      )
      AND (
        v_availability = 'all'
        OR (v_availability = 'available' AND pp.is_available = true)
        OR (v_availability = 'unavailable' AND pp.is_available = false)
      )
      AND (p_category_id IS NULL OR pp.primary_category_id = p_category_id)
      AND (v_city IS NULL OR lower(btrim(COALESCE(pp.city, ''))) = lower(v_city))
      AND (
        NOT COALESCE(p_queue_only, false)
        OR pp.verification_status = 'pending'
        OR COALESCE(qc.pending_qualifications, 0) > 0
      )
      AND (
        v_search IS NULL
        OR pp.display_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR pp.slug ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.primary_specialization, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.city, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY
      CASE WHEN verification_status = 'pending' THEN 0 ELSE 1 END ASC,
      CASE WHEN pending_qualifications_count > 0 THEN 0 ELSE 1 END ASC,
      updated_at DESC,
      id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total_filtered'
          ORDER BY
            CASE WHEN paged.verification_status = 'pending' THEN 0 ELSE 1 END ASC,
            CASE WHEN paged.pending_qualifications_count > 0 THEN 0 ELSE 1 END ASC,
            paged.updated_at DESC,
            paged.id DESC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'summary', v_summary,
    'cities', v_cities
  );
END;
$$;


--
-- Name: admin_list_reviews(text, integer, text, uuid, uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_reviews(p_search text DEFAULT NULL::text, p_rating integer DEFAULT NULL::integer, p_visibility text DEFAULT 'all'::text, p_provider_id uuid DEFAULT NULL::uuid, p_customer_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text;
  v_rating integer := CASE WHEN p_rating BETWEEN 1 AND 5 THEN p_rating ELSE NULL END;
  v_visibility text := lower(btrim(COALESCE(p_visibility, 'all')));
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_stats jsonb;
  v_providers jsonb := '[]'::jsonb;
  v_customers jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_reviews() THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  IF v_visibility NOT IN ('all', 'visible', 'hidden') THEN
    v_visibility := 'all';
  END IF;

  -- Global unfiltered stats (total, visible, hidden, average visible rating, 1..5 distribution)
  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'visible', count(*) FILTER (WHERE r.is_visible = true)::bigint,
    'hidden', count(*) FILTER (WHERE r.is_visible = false)::bigint,
    'average_visible_rating', COALESCE(
      ROUND(AVG(r.rating) FILTER (WHERE r.is_visible = true)::numeric, 2),
      0
    ),
    'rating_distribution', jsonb_build_object(
      '1', count(*) FILTER (WHERE r.rating = 1)::bigint,
      '2', count(*) FILTER (WHERE r.rating = 2)::bigint,
      '3', count(*) FILTER (WHERE r.rating = 3)::bigint,
      '4', count(*) FILTER (WHERE r.rating = 4)::bigint,
      '5', count(*) FILTER (WHERE r.rating = 5)::bigint
    )
  )
  INTO v_stats
  FROM public.reviews r;

  -- Distinct filter dropdown options (only entities with at least 1 review)
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pp.id,
        'display_name', pp.display_name
      )
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (
    SELECT 1 FROM public.reviews r WHERE r.provider_id = pp.id
  );

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', p.id,
        'full_name', p.full_name,
        'email', p.email
      )
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (
    SELECT 1 FROM public.reviews r WHERE r.customer_id = p.id
  );

  -- Paginated filtered review rows with single CTE + window count
  WITH prov_rating_agg AS (
    SELECT
      r2.provider_id,
      COALESCE(ROUND(AVG(r2.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS visible_reviews_count
    FROM public.reviews r2
    WHERE r2.is_visible = true
    GROUP BY r2.provider_id
  ),
  filtered AS (
    SELECT
      r.id,
      r.rating,
      r.comment,
      r.is_visible,
      r.service_request_id,
      r.moderated_by,
      mp.full_name AS moderated_by_name,
      r.moderated_at,
      r.moderation_reason,
      r.created_at,
      r.updated_at,
      -- Customer identity
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      -- Provider identity & live visible rating summary
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      ppr.avatar_url AS provider_avatar_url,
      pp.verification_status::text AS provider_verification_status,
      COALESCE(pra.average_rating, 0) AS provider_average_rating,
      COALESCE(pra.visible_reviews_count, 0) AS provider_visible_reviews_count,
      -- Optional linked service metadata
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      count(*) OVER()::bigint AS _full_count
    FROM public.reviews r
    INNER JOIN public.profiles cp ON cp.id = r.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = r.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    LEFT JOIN public.profiles mp ON mp.id = r.moderated_by
    LEFT JOIN public.service_requests sr ON sr.id = r.service_request_id
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN prov_rating_agg pra ON pra.provider_id = pp.id
    WHERE
      (v_rating IS NULL OR r.rating = v_rating)
      AND (
        v_visibility = 'all'
        OR (v_visibility = 'visible' AND r.is_visible = true)
        OR (v_visibility = 'hidden' AND r.is_visible = false)
      )
      AND (p_provider_id IS NULL OR r.provider_id = p_provider_id)
      AND (p_customer_id IS NULL OR r.customer_id = p_customer_id)
      AND (
        v_search IS NULL
        OR r.comment ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR cp.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(cp.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR pp.display_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(s.title_ar, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(s.title_en, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  paged AS (
    SELECT *
    FROM filtered
    ORDER BY created_at DESC, id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT MAX(_full_count) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', f.id,
            'rating', f.rating,
            'comment', f.comment,
            'is_visible', f.is_visible,
            'service_request_id', f.service_request_id,
            'moderated_by', f.moderated_by,
            'moderated_by_name', f.moderated_by_name,
            'moderated_at', f.moderated_at,
            'moderation_reason', f.moderation_reason,
            'created_at', f.created_at,
            'updated_at', f.updated_at,
            'customer', jsonb_build_object(
              'id', f.customer_id,
              'full_name', f.customer_name,
              'email', f.customer_email,
              'avatar_url', f.customer_avatar_url,
              'account_status', f.customer_account_status
            ),
            'provider', jsonb_build_object(
              'id', f.provider_id,
              'user_id', f.provider_user_id,
              'display_name', f.provider_display_name,
              'slug', f.provider_slug,
              'avatar_url', f.provider_avatar_url,
              'verification_status', f.provider_verification_status,
              'average_rating', f.provider_average_rating,
              'visible_reviews_count', f.provider_visible_reviews_count
            ),
            'service', CASE
              WHEN f.service_id IS NOT NULL THEN jsonb_build_object(
                'id', f.service_id,
                'slug', f.service_slug,
                'title_ar', f.service_title_ar,
                'title_en', f.service_title_en
              )
              ELSE NULL
            END
          )
          ORDER BY f.created_at DESC, f.id DESC
        )
        FROM paged f
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'stats', COALESCE(
      v_stats,
      jsonb_build_object(
        'total', 0,
        'visible', 0,
        'hidden', 0,
        'average_visible_rating', 0,
        'rating_distribution', jsonb_build_object('1', 0, '2', 0, '3', 0, '4', 0, '5', 0)
      )
    ),
    'filter_options', jsonb_build_object(
      'providers', v_providers,
      'customers', v_customers
    )
  );
END;
$$;


--
-- Name: admin_list_safety_reports(text, text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_safety_reports(p_status text DEFAULT NULL::text, p_priority text DEFAULT NULL::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_priority text := NULLIF(lower(btrim(COALESCE(p_priority, ''))), '');
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reports:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: reports:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.safety_reports r
  WHERE (v_status IS NULL OR r.status = v_status)
    AND (v_priority IS NULL OR r.priority = v_priority)
    AND (
      v_search_like IS NULL
      OR r.case_number ILIKE v_search_like ESCAPE '\'
      OR r.description ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (
        ORDER BY
          CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_evidence' THEN 2 ELSE 3 END,
          CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
          r.created_at DESC,
          r.id DESC
      ) AS row_rank,
      jsonb_build_object(
        'id', r.id,
        'caseNumber', r.case_number,
        'reporterName', rp.full_name,
        'targetType', r.target_type,
        'targetProviderName', pp.display_name,
        'targetServiceTitleAr', s.title_ar,
        'targetServiceTitleEn', s.title_en,
        'category', r.category,
        'description', r.description,
        'status', r.status,
        'priority', r.priority,
        'assignedAdminId', r.assigned_admin_id,
        'assignedAdminName', ap.full_name,
        'resolutionAction', r.resolution_action,
        'findingsSummary', r.findings_summary,
        'participantVisibleReason', r.participant_visible_reason,
        'createdAt', r.created_at,
        'resolvedAt', r.resolved_at
      ) AS row_json
    FROM public.safety_reports r
    LEFT JOIN public.profiles rp ON rp.id = r.reporter_id
    LEFT JOIN public.provider_profiles pp ON pp.id = r.target_provider_id
    LEFT JOIN public.services s ON s.id = r.target_service_id
    LEFT JOIN public.profiles ap ON ap.id = r.assigned_admin_id
    WHERE (v_status IS NULL OR r.status = v_status)
      AND (v_priority IS NULL OR r.priority = v_priority)
      AND (
        v_search_like IS NULL
        OR r.case_number ILIKE v_search_like ESCAPE '\'
        OR r.description ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY
      CASE r.status WHEN 'submitted' THEN 0 WHEN 'under_review' THEN 1 WHEN 'awaiting_evidence' THEN 2 ELSE 3 END,
      CASE r.priority WHEN 'urgent' THEN 0 WHEN 'high' THEN 1 WHEN 'normal' THEN 2 ELSE 3 END,
      r.created_at DESC,
      r.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;


--
-- Name: admin_list_service_requests(text, text, text, uuid, uuid, timestamp with time zone, timestamp with time zone, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_service_requests(p_search text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_expiry_state text DEFAULT 'all'::text, p_customer_id uuid DEFAULT NULL::uuid, p_provider_id uuid DEFAULT NULL::uuid, p_date_from timestamp with time zone DEFAULT NULL::timestamp with time zone, p_date_to timestamp with time zone DEFAULT NULL::timestamp with time zone, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_expiry text := lower(btrim(COALESCE(p_expiry_state, 'all')));
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_warning_hours integer;
  v_now timestamptz := timezone('utc', now());
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_stats jsonb;
  v_customers jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_requests() THEN
    RAISE EXCEPTION 'FORBIDDEN: requests:read permission required.';
  END IF;

  IF v_status NOT IN ('all', 'pending', 'accepted', 'in_progress', 'delivered', 'revision_requested', 'completed', 'rejected', 'cancelled') THEN
    v_status := 'all';
  END IF;

  IF v_expiry NOT IN ('all', 'overdue', 'expiring_soon') THEN
    v_expiry := 'all';
  END IF;

  v_warning_hours := LEAST(72, GREATEST(24, (v_auto_cancel_days * 24) / 4));

  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'pending', count(*) FILTER (WHERE sr.status = 'pending')::bigint,
    'accepted', count(*) FILTER (WHERE sr.status = 'accepted')::bigint,
    'in_progress', count(*) FILTER (WHERE sr.status = 'in_progress')::bigint,
    'delivered', count(*) FILTER (WHERE sr.status = 'delivered')::bigint,
    'revision_requested', count(*) FILTER (WHERE sr.status = 'revision_requested')::bigint,
    'completed', count(*) FILTER (WHERE sr.status = 'completed')::bigint,
    'rejected', count(*) FILTER (WHERE sr.status IN ('rejected', 'declined'))::bigint,
    'cancelled', count(*) FILTER (WHERE sr.status = 'cancelled')::bigint,
    'active_disputes', count(*) FILTER (WHERE COALESCE(sr.has_active_dispute, false) = true)::bigint,
    'evidence_holds', count(*) FILTER (WHERE COALESCE(sr.evidence_preservation_hold, false) = true)::bigint,
    'overdue_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now
    )::bigint,
    'expiring_soon_pending', count(*) FILTER (
      WHERE sr.status = 'pending'
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) > v_now
        AND (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours))
    )::bigint
  )
  INTO v_stats
  FROM public.service_requests sr;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', p.id, 'full_name', p.full_name, 'email', p.email)
      ORDER BY p.full_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_customers
  FROM public.profiles p
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.customer_id = p.id);

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object('id', pp.id, 'display_name', pp.display_name)
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (SELECT 1 FROM public.service_requests sr WHERE sr.provider_id = pp.id);

  WITH receipt_agg AS (
    SELECT
      pr.request_id,
      count(*)::integer AS receipts_count,
      count(*) FILTER (WHERE pr.status = 'pending_review')::integer AS pending_receipts_count,
      count(*) FILTER (WHERE pr.status = 'confirmed')::integer AS confirmed_receipts_count,
      (ARRAY_AGG(pr.status ORDER BY pr.created_at DESC))[1] AS latest_receipt_status
    FROM public.payment_receipts pr
    GROUP BY pr.request_id
  ),
  delivery_agg AS (
    SELECT
      rd.request_id,
      count(*)::integer AS deliveries_count
    FROM public.request_deliveries rd
    GROUP BY rd.request_id
  ),
  dispute_agg AS (
    SELECT
      d.request_id,
      count(*)::integer AS disputes_count
    FROM public.request_disputes d
    GROUP BY d.request_id
  ),
  base AS (
    SELECT
      sr.id,
      sr.status,
      sr.delivery_type,
      sr.location,
      sr.description,
      sr.agreed_amount,
      sr.agreed_currency,
      sr.payment_timing,
      sr.agreement_status,
      COALESCE(sr.has_active_dispute, false) AS has_active_dispute,
      COALESCE(sr.evidence_preservation_hold, false) AS evidence_preservation_hold,
      sr.created_at,
      sr.updated_at,
      cp.id AS customer_id,
      cp.full_name AS customer_name,
      cp.email AS customer_email,
      cp.avatar_url AS customer_avatar_url,
      COALESCE(cp.account_status, 'active') AS customer_account_status,
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_name,
      pp.slug AS provider_slug,
      pp.verification_status::text AS provider_verification_status,
      ppr.avatar_url AS provider_avatar_url,
      s.id AS service_id,
      s.slug AS service_slug,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      COALESCE(ra.receipts_count, 0) AS receipts_count,
      COALESCE(ra.pending_receipts_count, 0) AS pending_receipts_count,
      COALESCE(ra.confirmed_receipts_count, 0) AS confirmed_receipts_count,
      COALESCE(da.deliveries_count, 0) AS deliveries_count,
      COALESCE(dpa.disputes_count, 0) AS disputes_count,
      CASE
        WHEN COALESCE(ra.receipts_count, 0) = 0 THEN 'not_uploaded'
        WHEN COALESCE(ra.pending_receipts_count, 0) > 0 THEN 'pending_review'
        WHEN ra.latest_receipt_status = 'rejected' THEN 'rejected'
        WHEN COALESCE(ra.confirmed_receipts_count, 0) > 0 THEN 'confirmed'
        ELSE 'rejected'
      END AS payment_status,
      CASE
        WHEN sr.status = 'pending' THEN (sr.created_at + make_interval(days => v_auto_cancel_days))
        ELSE NULL
      END AS auto_cancel_at,
      CASE
        WHEN sr.status <> 'pending' THEN 'none'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= v_now THEN 'overdue'
        WHEN (sr.created_at + make_interval(days => v_auto_cancel_days)) <= (v_now + make_interval(hours => v_warning_hours)) THEN 'expiring_soon'
        ELSE 'within_window'
      END AS expiry_state,
      (sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')) AS can_force_cancel
    FROM public.service_requests sr
    INNER JOIN public.profiles cp ON cp.id = sr.customer_id
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.profiles ppr ON ppr.id = pp.user_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN receipt_agg ra ON ra.request_id = sr.id
    LEFT JOIN delivery_agg da ON da.request_id = sr.id
    LEFT JOIN dispute_agg dpa ON dpa.request_id = sr.id
  ),
  filtered AS (
    SELECT b.*, count(*) OVER() AS full_count
    FROM base b
    WHERE
      (
        v_status = 'all'
        OR (v_status = 'rejected' AND b.status IN ('rejected', 'declined'))
        OR b.status = v_status
      )
      AND (v_expiry = 'all' OR b.expiry_state = v_expiry)
      AND (p_customer_id IS NULL OR b.customer_id = p_customer_id)
      AND (p_provider_id IS NULL OR b.provider_id = p_provider_id)
      AND (p_date_from IS NULL OR b.created_at >= p_date_from)
      AND (p_date_to IS NULL OR b.created_at <= p_date_to)
      AND (
        v_search IS NULL
        OR b.id::text ILIKE '%' || v_search || '%'
        OR b.customer_name ILIKE '%' || v_search || '%'
        OR COALESCE(b.customer_email, '') ILIKE '%' || v_search || '%'
        OR b.provider_name ILIKE '%' || v_search || '%'
        OR b.service_title_ar ILIKE '%' || v_search || '%'
        OR COALESCE(b.service_title_en, '') ILIKE '%' || v_search || '%'
        OR COALESCE(b.location, '') ILIKE '%' || v_search || '%'
        OR b.description ILIKE '%' || v_search || '%'
      )
    ORDER BY
      CASE WHEN b.has_active_dispute THEN 0 ELSE 1 END ASC,
      CASE b.expiry_state
        WHEN 'overdue' THEN 0
        WHEN 'expiring_soon' THEN 1
        ELSE 2
      END ASC,
      b.created_at DESC,
      b.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(f.full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'status', CASE WHEN f.status = 'declined' THEN 'rejected' ELSE f.status END,
          'delivery_type', f.delivery_type,
          'location', f.location,
          'description', left(f.description, 220),
          'agreed_amount', f.agreed_amount,
          'agreed_currency', f.agreed_currency,
          'payment_timing', f.payment_timing,
          'agreement_status', f.agreement_status,
          'payment_status', f.payment_status,
          'receipts_count', f.receipts_count,
          'pending_receipts_count', f.pending_receipts_count,
          'deliveries_count', f.deliveries_count,
          'disputes_count', f.disputes_count,
          'has_active_dispute', f.has_active_dispute,
          'evidence_preservation_hold', f.evidence_preservation_hold,
          'created_at', f.created_at,
          'updated_at', f.updated_at,
          'auto_cancel_at', f.auto_cancel_at,
          'expiry_state', f.expiry_state,
          'can_force_cancel', f.can_force_cancel,
          'customer', jsonb_build_object(
            'id', f.customer_id,
            'full_name', f.customer_name,
            'email', f.customer_email,
            'avatar_url', f.customer_avatar_url,
            'account_status', f.customer_account_status
          ),
          'provider', jsonb_build_object(
            'id', f.provider_id,
            'user_id', f.provider_user_id,
            'display_name', f.provider_name,
            'slug', f.provider_slug,
            'verification_status', f.provider_verification_status,
            'avatar_url', f.provider_avatar_url
          ),
          'service', jsonb_build_object(
            'id', f.service_id,
            'slug', f.service_slug,
            'title_ar', f.service_title_ar,
            'title_en', f.service_title_en
          )
        )
        ORDER BY
          CASE WHEN f.has_active_dispute THEN 0 ELSE 1 END ASC,
          CASE f.expiry_state
            WHEN 'overdue' THEN 0
            WHEN 'expiring_soon' THEN 1
            ELSE 2
          END ASC,
          f.created_at DESC,
          f.id DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'auto_cancel_days', v_auto_cancel_days,
    'warning_hours', v_warning_hours,
    'stats', COALESCE(
      v_stats,
      jsonb_build_object(
        'total', 0, 'pending', 0, 'accepted', 0, 'in_progress', 0,
        'delivered', 0, 'revision_requested', 0, 'completed', 0,
        'rejected', 0, 'cancelled', 0, 'active_disputes', 0, 'evidence_holds', 0,
        'overdue_pending', 0, 'expiring_soon_pending', 0
      )
    ),
    'filter_options', jsonb_build_object(
      'customers', v_customers,
      'providers', v_providers
    )
  );
END;
$$;


--
-- Name: admin_list_services(text, text, uuid, uuid, text, text, uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_services(p_search text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_category_id uuid DEFAULT NULL::uuid, p_subcategory_id uuid DEFAULT NULL::uuid, p_pricing_model text DEFAULT 'all'::text, p_city text DEFAULT NULL::text, p_provider_id uuid DEFAULT NULL::uuid, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_status text := lower(btrim(COALESCE(p_status, 'all')));
  v_pricing text := lower(btrim(COALESCE(p_pricing_model, 'all')));
  v_city text := NULLIF(btrim(COALESCE(p_city, '')), '');
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_limit, 20), 100));
  v_offset integer := GREATEST(0, COALESCE(p_offset, 0));
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
  v_summary jsonb;
  v_categories jsonb := '[]'::jsonb;
  v_subcategories jsonb := '[]'::jsonb;
  v_cities jsonb := '[]'::jsonb;
  v_providers jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.can_read_admin_services() THEN
    RAISE EXCEPTION 'FORBIDDEN: services:read permission required.';
  END IF;

  IF v_status NOT IN ('all', 'published', 'draft', 'inactive') THEN
    v_status := 'all';
  END IF;

  IF v_pricing NOT IN ('all', 'fixed', 'starting_at', 'hourly', 'custom_quote') THEN
    v_pricing := 'all';
  END IF;

  SELECT jsonb_build_object(
    'total', count(*)::bigint,
    'published', count(*) FILTER (WHERE s.status = 'published')::bigint,
    'draft', count(*) FILTER (WHERE s.status = 'draft')::bigint,
    'inactive', count(*) FILTER (WHERE s.status = 'inactive')::bigint,
    'with_active_requests', count(*) FILTER (
      WHERE EXISTS (
        SELECT 1
        FROM public.service_requests sr
        WHERE sr.service_id = s.id
          AND sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      )
    )::bigint
  )
  INTO v_summary
  FROM public.services s;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'name_ar', c.name_ar,
        'name_en', c.name_en,
        'is_active', c.is_active
      )
      ORDER BY c.sort_order ASC, c.name_en ASC
    ),
    '[]'::jsonb
  )
  INTO v_categories
  FROM public.categories c;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', sc.id,
        'category_id', sc.category_id,
        'name_ar', sc.name_ar,
        'name_en', sc.name_en,
        'is_active', sc.is_active
      )
      ORDER BY sc.sort_order ASC, sc.name_en ASC
    ),
    '[]'::jsonb
  )
  INTO v_subcategories
  FROM public.subcategories sc;

  SELECT COALESCE(
    jsonb_agg(city_val ORDER BY city_val ASC),
    '[]'::jsonb
  )
  INTO v_cities
  FROM (
    SELECT DISTINCT btrim(COALESCE(s.city, pp.city)) AS city_val
    FROM public.services s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    WHERE NULLIF(btrim(COALESCE(s.city, pp.city, '')), '') IS NOT NULL
    LIMIT 200
  ) city_rows;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', pp.id,
        'display_name', pp.display_name,
        'is_published', pp.is_published,
        'verification_status', pp.verification_status::text
      )
      ORDER BY pp.display_name ASC
    ),
    '[]'::jsonb
  )
  INTO v_providers
  FROM public.provider_profiles pp
  WHERE EXISTS (
    SELECT 1 FROM public.services s WHERE s.provider_id = pp.id
  );

  WITH req_agg AS (
    SELECT
      sr.service_id,
      count(*)::integer AS total_requests,
      count(*) FILTER (
        WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      )::integer AS active_requests,
      count(*) FILTER (WHERE sr.status = 'completed')::integer AS completed_requests
    FROM public.service_requests sr
    GROUP BY sr.service_id
  ),
  prov_rev_agg AS (
    SELECT
      r.provider_id,
      COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating,
      count(*)::integer AS total_reviews
    FROM public.reviews r
    WHERE r.is_visible = true
    GROUP BY r.provider_id
  ),
  filtered AS (
    SELECT
      s.id,
      s.slug,
      s.title_ar,
      s.title_en,
      s.description_ar,
      s.description_en,
      s.cover_image_url,
      s.pricing_model::text AS pricing_model,
      s.price_amount,
      s.currency_code,
      s.pricing_unit,
      s.delivery_type::text AS delivery_type,
      COALESCE(NULLIF(btrim(s.city), ''), NULLIF(btrim(pp.city), '')) AS city,
      COALESCE(NULLIF(btrim(s.area), ''), NULLIF(btrim(pp.area), '')) AS area,
      s.status::text AS status,
      s.is_active,
      s.created_at,
      s.updated_at,
      pp.id AS provider_id,
      pp.user_id AS provider_user_id,
      pp.display_name AS provider_display_name,
      pp.slug AS provider_slug,
      pr.avatar_url AS provider_avatar_url,
      pp.verification_status::text AS provider_verification_status,
      pp.is_published AS provider_is_published,
      COALESCE(pr.account_status, 'active') AS provider_account_status,
      COALESCE(pr.is_active, true) AS provider_profile_is_active,
      COALESCE(pra.average_rating, 0) AS provider_average_rating,
      COALESCE(pra.total_reviews, 0) AS provider_total_reviews,
      c.id AS category_id,
      c.name_ar AS category_name_ar,
      c.name_en AS category_name_en,
      c.is_active AS category_is_active,
      sc.id AS subcategory_id,
      sc.name_ar AS subcategory_name_ar,
      sc.name_en AS subcategory_name_en,
      sc.is_active AS subcategory_is_active,
      COALESCE(ra.total_requests, 0) AS requests_count,
      COALESCE(ra.active_requests, 0) AS active_requests_count,
      COALESCE(ra.completed_requests, 0) AS completed_requests_count,
      CASE
        WHEN s.status = 'published' THEN 'already_published'
        WHEN COALESCE(pr.is_active, false) = false OR COALESCE(pr.account_status, 'suspended') <> 'active' THEN 'provider_suspended'
        WHEN pp.is_published = false THEN 'provider_unpublished'
        WHEN COALESCE(pp.identity_verification_status, 'not_submitted') <> 'approved' THEN 'provider_identity_unapproved'
        WHEN COALESCE(pp.service_publication_restricted, false) = true THEN 'provider_publication_restricted'
        WHEN NOT COALESCE((public.evaluate_provider_readiness_internal(pp.id)->>'can_publish_service')::boolean, false) THEN 'provider_requirements_incomplete'
        WHEN c.is_active = false THEN 'category_inactive'
        WHEN s.subcategory_id IS NOT NULL AND COALESCE(sc.is_active, false) = false THEN 'subcategory_inactive'
        ELSE NULL
      END AS reactivation_block_reason,
      count(*) OVER() AS full_count
    FROM public.services s
    INNER JOIN public.provider_profiles pp ON pp.id = s.provider_id
    INNER JOIN public.profiles pr ON pr.id = pp.user_id
    INNER JOIN public.categories c ON c.id = s.category_id
    LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
    LEFT JOIN req_agg ra ON ra.service_id = s.id
    LEFT JOIN prov_rev_agg pra ON pra.provider_id = pp.id
    WHERE
      (v_status = 'all' OR s.status::text = v_status)
      AND (p_category_id IS NULL OR s.category_id = p_category_id)
      AND (p_subcategory_id IS NULL OR s.subcategory_id = p_subcategory_id)
      AND (v_pricing = 'all' OR s.pricing_model::text = v_pricing)
      AND (p_provider_id IS NULL OR s.provider_id = p_provider_id)
      AND (
        v_city IS NULL
        OR lower(btrim(COALESCE(s.city, pp.city, ''))) = lower(v_city)
      )
      AND (
        v_search IS NULL
        OR s.title_ar ILIKE '%' || v_search || '%'
        OR COALESCE(s.title_en, '') ILIKE '%' || v_search || '%'
        OR s.slug ILIKE '%' || v_search || '%'
        OR pp.display_name ILIKE '%' || v_search || '%'
        OR COALESCE(s.city, pp.city, '') ILIKE '%' || v_search || '%'
        OR c.name_ar ILIKE '%' || v_search || '%'
        OR c.name_en ILIKE '%' || v_search || '%'
      )
    ORDER BY s.created_at DESC, s.id DESC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(MAX(full_count), 0),
    COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'id', f.id,
          'slug', f.slug,
          'title_ar', f.title_ar,
          'title_en', f.title_en,
          'description_ar', f.description_ar,
          'description_en', f.description_en,
          'cover_image_url', f.cover_image_url,
          'pricing_model', f.pricing_model,
          'price_amount', f.price_amount,
          'currency_code', f.currency_code,
          'pricing_unit', f.pricing_unit,
          'delivery_type', f.delivery_type,
          'city', f.city,
          'area', f.area,
          'status', f.status,
          'is_active', f.is_active,
          'created_at', f.created_at,
          'updated_at', f.updated_at,
          'provider', jsonb_build_object(
            'id', f.provider_id,
            'user_id', f.provider_user_id,
            'display_name', f.provider_display_name,
            'slug', f.provider_slug,
            'avatar_url', f.provider_avatar_url,
            'verification_status', f.provider_verification_status,
            'is_published', f.provider_is_published,
            'account_status', f.provider_account_status,
            'profile_is_active', f.provider_profile_is_active,
            'average_rating', f.provider_average_rating,
            'total_reviews', f.provider_total_reviews
          ),
          'category', jsonb_build_object(
            'id', f.category_id,
            'name_ar', f.category_name_ar,
            'name_en', f.category_name_en,
            'is_active', f.category_is_active
          ),
          'subcategory', CASE
            WHEN f.subcategory_id IS NOT NULL THEN jsonb_build_object(
              'id', f.subcategory_id,
              'name_ar', f.subcategory_name_ar,
              'name_en', f.subcategory_name_en,
              'is_active', f.subcategory_is_active
            )
            ELSE NULL
          END,
          'requests_count', f.requests_count,
          'active_requests_count', f.active_requests_count,
          'completed_requests_count', f.completed_requests_count,
          'can_delete', (f.requests_count = 0),
          'can_reactivate', (f.status <> 'published' AND f.reactivation_block_reason IS NULL),
          'reactivation_block_reason', f.reactivation_block_reason
        )
        ORDER BY f.created_at DESC, f.id DESC
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items
  FROM filtered f;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count,
    'limit', v_limit,
    'offset', v_offset,
    'summary', COALESCE(
      v_summary,
      jsonb_build_object(
        'total', 0,
        'published', 0,
        'draft', 0,
        'inactive', 0,
        'with_active_requests', 0
      )
    ),
    'filter_options', jsonb_build_object(
      'categories', v_categories,
      'subcategories', v_subcategories,
      'cities', v_cities,
      'providers', v_providers
    )
  );
END;
$$;


--
-- Name: admin_list_system_announcements(integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_system_announcements(p_limit integer DEFAULT 20, p_offset integer DEFAULT 0) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 50);
  v_offset integer := GREATEST(COALESCE(p_offset, 0), 0);
  v_items jsonb := '[]'::jsonb;
  v_total_count bigint := 0;
BEGIN
  IF app_private.actor_id() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read permission required.';
  END IF;

  WITH paged_base AS (
    SELECT
      sa.*,
      creator.full_name AS created_by_name,
      target_u.full_name AS target_user_name,
      count(*) OVER()::bigint AS _total_rows
    FROM public.system_announcements sa
    LEFT JOIN public.profiles creator ON creator.id = sa.created_by
    LEFT JOIN public.profiles target_u ON target_u.id = sa.target_user_id
    ORDER BY sa.created_at DESC, sa.id DESC
    LIMIT v_limit
    OFFSET v_offset
  ),
  notif_stats AS (
    SELECT
      n.related_entity_id AS announcement_id,
      count(*)::integer AS delivered_count,
      count(*) FILTER (WHERE n.is_read = true)::integer AS read_count
    FROM public.notifications n
    WHERE n.type = 'system_announcement'
      AND n.related_entity_id IN (SELECT id FROM paged_base)
    GROUP BY n.related_entity_id
  )
  SELECT
    COALESCE(
      (SELECT max(_total_rows) FROM paged_base),
      (SELECT count(*)::bigint FROM public.system_announcements)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          jsonb_build_object(
            'id', pb.id,
            'title_ar', pb.title_ar,
            'body_ar', pb.body_ar,
            'title_en', pb.title_en,
            'body_en', pb.body_en,
            'audience', pb.audience,
            'target_user_id', pb.target_user_id,
            'target_user_name', pb.target_user_name,
            'recipient_count', pb.recipient_count,
            'delivered_count', COALESCE(ns.delivered_count, 0),
            'read_count', COALESCE(ns.read_count, 0),
            'read_rate_pct', CASE
              WHEN COALESCE(ns.delivered_count, 0) > 0
                THEN round((COALESCE(ns.read_count, 0)::numeric / ns.delivered_count::numeric) * 100, 1)
              ELSE NULL
            END,
            'created_by', pb.created_by,
            'created_by_name', pb.created_by_name,
            'created_at', pb.created_at
          )
          ORDER BY pb.created_at DESC, pb.id DESC
        )
        FROM paged_base pb
        LEFT JOIN notif_stats ns ON ns.announcement_id = pb.id
      ),
      '[]'::jsonb
    )
  INTO v_total_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_total_count
  );
END;
$$;


--
-- Name: admin_list_trust_ledger(text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_trust_ledger(p_filter text DEFAULT 'all'::text, p_search text DEFAULT NULL::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 20) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_filter text := lower(btrim(COALESCE(p_filter, 'all')));
  v_search text := NULLIF(btrim(COALESCE(p_search, '')), '');
  v_search_like text := CASE WHEN v_search IS NOT NULL THEN '%' || app_private.escape_ilike(v_search) || '%' ELSE NULL END;
  v_page integer := GREATEST(1, COALESCE(p_page, 1));
  v_size integer := LEAST(50, GREATEST(1, COALESCE(p_page_size, 20)));
  v_offset integer := (v_page - 1) * v_size;
  v_total bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:read permission required.';
  END IF;

  SELECT count(*) INTO v_total
  FROM public.trust_violation_ledger l
  LEFT JOIN public.profiles sp ON sp.id = l.subject_user_id
  WHERE (
      v_filter = 'all'
      OR (v_filter = 'pending_approval' AND l.approval_status = 'pending_approval')
      OR (v_filter = 'pending_appeals' AND l.appeal_status = 'pending')
      OR (v_filter = 'reversals' AND l.entry_kind = 'reversal')
    )
    AND (
      v_search_like IS NULL
      OR l.case_code ILIKE v_search_like ESCAPE '\'
      OR COALESCE(sp.full_name, '') ILIKE v_search_like ESCAPE '\'
      OR l.violation_category ILIKE v_search_like ESCAPE '\'
    );

  SELECT COALESCE(jsonb_agg(row_json ORDER BY row_rank ASC), '[]'::jsonb)
  INTO v_items
  FROM (
    SELECT
      row_number() OVER (ORDER BY l.created_at DESC, l.id DESC) AS row_rank,
      jsonb_build_object(
        'id', l.id,
        'caseCode', l.case_code,
        'subjectUserId', l.subject_user_id,
        'subjectName', sp.full_name,
        'roleContext', l.role_context,
        'entryKind', l.entry_kind,
        'reversesEntryId', l.reverses_entry_id,
        'violationCategory', l.violation_category,
        'severity', l.severity,
        'points', l.points,
        'policyVersion', l.policy_version,
        'evidenceReference', l.evidence_reference,
        'findingsSummary', l.findings_summary,
        'participantVisibleReason', l.participant_visible_reason,
        'decisionMakerId', l.decision_maker_id,
        'decisionMakerName', dp.full_name,
        'approvalStatus', l.approval_status,
        'approvedByName', ap.full_name,
        'effectiveAt', l.effective_at,
        'expiresAt', l.expires_at,
        'appealStatus', l.appeal_status,
        'appealReason', l.appeal_reason,
        'appealDecisionNote', l.appeal_decision_note,
        'relatedDisputeId', l.related_dispute_id,
        'relatedSafetyReportId', l.related_safety_report_id,
        'createdAt', l.created_at
      ) AS row_json
    FROM public.trust_violation_ledger l
    LEFT JOIN public.profiles sp ON sp.id = l.subject_user_id
    LEFT JOIN public.profiles dp ON dp.id = l.decision_maker_id
    LEFT JOIN public.profiles ap ON ap.id = l.approved_by
    WHERE (
        v_filter = 'all'
        OR (v_filter = 'pending_approval' AND l.approval_status = 'pending_approval')
        OR (v_filter = 'pending_appeals' AND l.appeal_status = 'pending')
        OR (v_filter = 'reversals' AND l.entry_kind = 'reversal')
      )
      AND (
        v_search_like IS NULL
        OR l.case_code ILIKE v_search_like ESCAPE '\'
        OR COALESCE(sp.full_name, '') ILIKE v_search_like ESCAPE '\'
        OR l.violation_category ILIKE v_search_like ESCAPE '\'
      )
    ORDER BY l.created_at DESC, l.id DESC
    LIMIT v_size OFFSET v_offset
  ) sub;

  RETURN jsonb_build_object('items', v_items, 'total', v_total, 'page', v_page, 'pageSize', v_size);
END;
$$;


--
-- Name: admin_list_users(text, text, text, integer, integer, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_list_users(p_search text DEFAULT NULL::text, p_status text DEFAULT 'all'::text, p_role text DEFAULT 'all'::text, p_limit integer DEFAULT 20, p_offset integer DEFAULT 0, p_account_type text DEFAULT 'all'::text, p_verification_status text DEFAULT 'all'::text, p_admin_role text DEFAULT 'all'::text, p_sort_by text DEFAULT 'created_desc'::text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_search text;
  v_status text;
  v_role text;
  v_account_type text;
  v_verification_status text;
  v_admin_role text;
  v_sort_by text;
  v_limit integer;
  v_offset integer;
  v_items jsonb := '[]'::jsonb;
  v_filtered_count bigint := 0;
  v_active_count bigint := 0;
  v_suspended_count bigint := 0;
  v_providers_count bigint := 0;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.has_admin_permission('users:read') THEN
    RAISE EXCEPTION 'Unauthorized: users:read permission required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  v_status := CASE WHEN p_status IN ('all', 'active', 'suspended') THEN p_status ELSE 'all' END;
  v_role := CASE WHEN p_role IN ('all', 'user', 'moderator', 'admin') THEN p_role ELSE 'all' END;
  v_account_type := CASE WHEN p_account_type IN ('all', 'customers', 'providers') THEN p_account_type ELSE 'all' END;
  v_verification_status := CASE
    WHEN p_verification_status IN ('all', 'pending', 'verified', 'unverified', 'rejected')
      THEN p_verification_status
    ELSE 'all'
  END;
  v_admin_role := CASE
    WHEN p_admin_role IN ('all', 'any_admin', 'none', 'super_admin', 'admin', 'support_admin')
      THEN p_admin_role
    ELSE 'all'
  END;
  v_sort_by := CASE
    WHEN p_sort_by IN ('created_desc', 'created_asc', 'name_asc', 'last_sign_in_desc')
      THEN p_sort_by
    ELSE 'created_desc'
  END;
  v_limit := LEAST(GREATEST(COALESCE(p_limit, 20), 1), 100);
  v_offset := GREATEST(COALESCE(p_offset, 0), 0);

  SELECT
    count(*) FILTER (WHERE p.account_status = 'active'),
    count(*) FILTER (WHERE p.account_status = 'suspended')
  INTO v_active_count, v_suspended_count
  FROM public.profiles p;

  SELECT count(*) INTO v_providers_count FROM public.provider_profiles;

  WITH filtered AS (
    SELECT
      p.id,
      p.full_name,
      COALESCE(p.email, au.email) AS email,
      p.contact_email,
      p.phone,
      p.avatar_url,
      CASE
        WHEN p.role = 'admin' OR ar.id IS NOT NULL THEN 'admin'
        ELSE p.role::text
      END AS role,
      CASE
        WHEN ar.id IS NOT NULL THEN ar.role
        WHEN p.role = 'admin' THEN 'super_admin'
        ELSE NULL
      END AS admin_role,
      (ar.id IS NULL AND p.role = 'admin') AS is_legacy_profile_admin,
      p.account_status,
      p.is_active,
      p.city,
      p.area,
      p.preferred_locale,
      au.last_sign_in_at,
      p.created_at,
      p.updated_at,
      p.suspended_at,
      p.suspension_reason,
      (pp.id IS NOT NULL) AS has_provider_profile,
      CASE
        WHEN pp.id IS NOT NULL THEN jsonb_build_object(
          'id', pp.id,
          'slug', pp.slug,
          'display_name', pp.display_name,
          'verification_status', pp.verification_status::text,
          'is_published', pp.is_published
        )
        ELSE NULL
      END AS provider_summary,
      count(*) OVER()::bigint AS _total_filtered
    FROM public.profiles p
    LEFT JOIN public.users au ON au.id = p.id
    LEFT JOIN public.provider_profiles pp ON pp.user_id = p.id
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE
      (v_status = 'all' OR p.account_status = v_status)
      AND (
        v_role = 'all'
        OR (v_role = 'admin' AND (p.role = 'admin' OR ar.id IS NOT NULL))
        OR (v_role <> 'admin' AND p.role::text = v_role AND ar.id IS NULL)
      )
      AND (
        v_account_type = 'all'
        OR (v_account_type = 'providers' AND pp.id IS NOT NULL)
        OR (v_account_type = 'customers' AND pp.id IS NULL)
      )
      AND (
        v_verification_status = 'all'
        OR (pp.id IS NOT NULL AND pp.verification_status::text = v_verification_status)
      )
      AND (
        v_admin_role = 'all'
        OR (v_admin_role = 'any_admin' AND (ar.id IS NOT NULL OR p.role = 'admin'))
        OR (v_admin_role = 'none' AND ar.id IS NULL AND p.role <> 'admin')
        OR (
          v_admin_role = 'super_admin'
          AND (
            ar.role = 'super_admin'
            OR (ar.id IS NULL AND p.role = 'admin')
          )
        )
        OR (v_admin_role = 'admin' AND ar.role = 'admin')
        OR (v_admin_role = 'support_admin' AND ar.role = 'support_admin')
      )
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(pp.display_name, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
  ),
  ordered AS (
    SELECT
      f.*,
      row_number() OVER (
        ORDER BY
          CASE WHEN v_sort_by = 'created_asc' THEN f.created_at END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'created_desc' THEN f.created_at END DESC NULLS LAST,
          CASE WHEN v_sort_by = 'name_asc' THEN lower(COALESCE(f.full_name, '')) END ASC NULLS LAST,
          CASE WHEN v_sort_by = 'last_sign_in_desc' THEN f.last_sign_in_at END DESC NULLS LAST,
          f.created_at DESC,
          f.id DESC
      ) AS _sort_ord
    FROM filtered f
  ),
  paged AS (
    SELECT *
    FROM ordered
    ORDER BY _sort_ord ASC
    LIMIT v_limit
    OFFSET v_offset
  )
  SELECT
    COALESCE(
      (SELECT max(_total_filtered) FROM paged),
      (SELECT count(*)::bigint FROM filtered)
    ),
    COALESCE(
      (
        SELECT jsonb_agg(
          to_jsonb(paged) - '_total_filtered' - '_sort_ord'
          ORDER BY paged._sort_ord ASC
        )
        FROM paged
      ),
      '[]'::jsonb
    )
  INTO v_filtered_count, v_items;

  RETURN jsonb_build_object(
    'items', v_items,
    'total_count', v_filtered_count,
    'active_count', v_active_count,
    'suspended_count', v_suspended_count,
    'providers_count', v_providers_count
  );
END;
$$;


--
-- Name: admin_manage_dispute_case(uuid, text, text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_manage_dispute_case(p_dispute_id uuid, p_action text, p_priority text DEFAULT NULL::text, p_assigned_admin_id uuid DEFAULT NULL::uuid, p_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_action text := lower(btrim(COALESCE(p_action, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_note, '')), '');
  v_target_assignee uuid;
  v_assignee_ok boolean := false;
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:manage permission required.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;
  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot manage a dispute on their own transaction.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'manage_dispute', true);

  IF v_action = 'assign' THEN
    v_target_assignee := COALESCE(p_assigned_admin_id, v_admin_id);
    IF v_target_assignee = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_target_assignee = v_provider_user_id) THEN
      RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot assign a dispute to a participant in the transaction.';
    END IF;

    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id = v_target_assignee
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (
            ar.role IN ('admin', 'support_admin')
            AND EXISTS (
              SELECT 1 FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) perm
              WHERE lower(btrim(perm)) IN ('disputes:read', 'disputes:manage', 'disputes:resolve')
            )
          )
        )
    ) INTO v_assignee_ok;

    IF NOT v_assignee_ok THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Assigned administrator does not hold active disputes permission.';
    END IF;

    UPDATE public.request_disputes
    SET assigned_admin_id = v_target_assignee,
        status = CASE WHEN status IN ('submitted', 'open') THEN 'under_review' ELSE status END,
        updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'set_priority' THEN
    IF p_priority NOT IN ('low', 'normal', 'high', 'urgent') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Invalid priority.';
    END IF;
    UPDATE public.request_disputes
    SET priority = p_priority, updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'request_evidence' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Please specify what additional evidence is requested.';
    END IF;
    UPDATE public.request_disputes
    SET status = 'awaiting_evidence', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'evidence_request', 'participants_and_admins', v_clean_note
    );
  ELSIF v_action = 'add_internal_note' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Internal note must be at least 5 characters.';
    END IF;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'internal_note', 'admins_only', v_clean_note
    );
  ELSIF v_action = 'mark_under_review' THEN
    UPDATE public.request_disputes
    SET status = 'under_review', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
  ELSIF v_action = 'request_response' THEN
    IF v_clean_note IS NULL OR char_length(v_clean_note) < 5 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Please explain what response is requested.';
    END IF;
    UPDATE public.request_disputes
    SET status = 'awaiting_response', assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id), updated_at = v_now
    WHERE id = v_dispute.id;
    INSERT INTO public.dispute_case_entries (
      dispute_id, author_id, author_role, entry_type, visibility, body
    ) VALUES (
      v_dispute.id, v_admin_id, 'admin', 'status_change', 'participants_and_admins', v_clean_note
    );
  ELSE
    RAISE EXCEPTION 'VALIDATION_ERROR: Unknown case management action.';
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'dispute_' || v_action,
    jsonb_build_object('status', v_dispute.status, 'priority', v_dispute.priority),
    jsonb_build_object('case_number', v_dispute.case_number, 'action', v_action, 'priority', p_priority, 'assigned_admin_id', v_target_assignee),
    v_clean_note
  );

  RETURN jsonb_build_object('ok', true, 'dispute_id', v_dispute.id, 'action', v_action);
END;
$$;


--
-- Name: admin_manage_safety_report(uuid, text, text, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_manage_safety_report(p_report_id uuid, p_status text, p_resolution_action text DEFAULT NULL::text, p_findings_summary text DEFAULT NULL::text, p_participant_visible_reason text DEFAULT NULL::text, p_internal_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_status text := lower(btrim(COALESCE(p_status, '')));
  v_action text := NULLIF(lower(btrim(COALESCE(p_resolution_action, ''))), '');
  v_findings text := NULLIF(btrim(COALESCE(p_findings_summary, '')), '');
  v_public_reason text := NULLIF(btrim(COALESCE(p_participant_visible_reason, '')), '');
  v_internal text := NULLIF(btrim(COALESCE(p_internal_note, '')), '');
  v_report public.safety_reports%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reports:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reports:manage permission required.';
  END IF;

  IF v_status NOT IN ('under_review', 'awaiting_evidence', 'resolved', 'dismissed') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid safety report status.';
  END IF;

  SELECT * INTO v_report FROM public.safety_reports WHERE id = p_report_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Safety report was not found.';
  END IF;

  IF v_status IN ('resolved', 'dismissed') THEN
    IF v_action IS NULL OR v_action NOT IN ('no_violation_found', 'warning_recorded', 'content_flagged_for_review', 'referred_to_trust_safety', 'dismissed') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: A documented resolution action is required to close a safety report.';
    END IF;
    IF v_findings IS NULL OR char_length(v_findings) < 10 THEN
      RAISE EXCEPTION 'REASON_REQUIRED: Evidence-based findings (at least 10 characters) are required.';
    END IF;
  END IF;

  UPDATE public.safety_reports
  SET
    status = v_status,
    assigned_admin_id = COALESCE(assigned_admin_id, v_admin_id),
    resolution_action = COALESCE(v_action, resolution_action),
    findings_summary = COALESCE(left(v_findings, 2000), findings_summary),
    participant_visible_reason = COALESCE(left(v_public_reason, 2000), participant_visible_reason),
    resolved_by = CASE WHEN v_status IN ('resolved', 'dismissed') THEN v_admin_id ELSE resolved_by END,
    resolved_at = CASE WHEN v_status IN ('resolved', 'dismissed') THEN v_now ELSE resolved_at END,
    updated_at = v_now
  WHERE id = v_report.id;

  IF v_internal IS NOT NULL THEN
    INSERT INTO public.safety_report_events (
      report_id, actor_id, actor_role, event_type, visibility, body
    ) VALUES (
      v_report.id, v_admin_id, 'admin', 'internal_note', 'admins_only', left(v_internal, 2000)
    );
  END IF;

  IF v_status IN ('resolved', 'dismissed') THEN
    INSERT INTO public.safety_report_events (
      report_id, actor_id, actor_role, event_type, visibility, body, metadata
    ) VALUES (
      v_report.id,
      v_admin_id,
      'admin',
      'decision',
      'reporter_and_admins',
      COALESCE(left(v_public_reason, 2000), 'تمت مراجعة البلاغ واتخاذ الإجراء الإداري المناسب.'),
      jsonb_build_object('resolution_action', v_action)
    );

    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_report.reporter_id,
      'safety_report_updated',
      'تحديث حول بلاغ الأمان ' || v_report.case_number,
      COALESCE(left(v_public_reason, 900), 'تمت مراجعة بلاغ الأمان وإغلاقه وفق سياسة المنصة.'),
      v_report.id,
      false
    );
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'safety_report',
    v_report.id::text,
    'manage_safety_report',
    jsonb_build_object('status', v_report.status),
    jsonb_build_object('case_number', v_report.case_number, 'status', v_status, 'resolution_action', v_action),
    v_findings
  );

  RETURN jsonb_build_object('ok', true, 'report_id', v_report.id, 'status', v_status);
END;
$$;


--
-- Name: admin_preview_expired_pending_requests(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_preview_expired_pending_requests(p_limit integer DEFAULT 25) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100);
  v_expiration_days integer := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled boolean := public.is_request_auto_cancel_enabled();
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz := v_now - make_interval(days => v_expiration_days);
  v_total_eligible bigint := 0;
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF app_private.actor_id() IS NULL
     OR NOT (
       public.has_admin_permission('settings:read')
       OR public.has_admin_permission('settings:manage')
       OR public.has_admin_permission('requests:read')
     ) THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:read or requests:read permission required.';
  END IF;

  SELECT count(*)::bigint
  INTO v_total_eligible
  FROM public.service_requests sr
  WHERE sr.status = 'pending'
    AND sr.created_at <= v_cutoff;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'service_title_ar', r.service_title_ar,
        'service_title_en', r.service_title_en,
        'customer_name', r.customer_name,
        'provider_name', r.provider_name,
        'created_at', r.created_at,
        'days_pending', r.days_pending
      )
      ORDER BY r.created_at ASC, r.id ASC
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM (
    SELECT
      sr.id,
      s.title_ar AS service_title_ar,
      s.title_en AS service_title_en,
      cust.full_name AS customer_name,
      pp.display_name AS provider_name,
      sr.created_at,
      GREATEST(0, floor(extract(epoch FROM (v_now - sr.created_at)) / 86400)::integer) AS days_pending
    FROM public.service_requests sr
    LEFT JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cust ON cust.id = sr.customer_id
    LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC, sr.id ASC
    LIMIT v_limit
  ) r;

  RETURN jsonb_build_object(
    'dry_run', true,
    'auto_cancel_enabled', v_auto_cancel_enabled,
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'evaluated_at', v_now,
    'total_eligible_count', v_total_eligible,
    'items', v_items
  );
END;
$$;


--
-- Name: admin_reactivate_service(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_reactivate_service(p_service_id uuid, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_provider record;
  v_category record;
  v_subcategory record;
  v_readiness jsonb;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id is required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  IF v_service.status = 'published' THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: service is already published.';
  END IF;

  SELECT
    pp.id,
    pp.user_id,
    pp.is_published,
    pp.identity_verification_status,
    pp.service_publication_restricted,
    COALESCE(p.is_active, false) AS profile_is_active,
    COALESCE(p.account_status, 'suspended') AS account_status,
    CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END AS preferred_locale
  INTO v_provider
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  IF NOT FOUND OR v_provider.profile_is_active = false OR v_provider.account_status <> 'active' THEN
    RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: cannot publish service because the provider account is suspended or inactive.';
  END IF;

  IF v_provider.is_published = false THEN
    RAISE EXCEPTION 'PROVIDER_UNPUBLISHED: cannot publish service while the provider profile is hidden from the marketplace.';
  END IF;

  -- Enforce centralized WP02 readiness (zero silent admin bypass of identity/security)
  v_readiness := public.evaluate_provider_readiness_internal(v_service.provider_id);

  IF COALESCE(v_provider.identity_verification_status, 'not_submitted') <> 'approved' THEN
    RAISE EXCEPTION 'PROVIDER_IDENTITY_UNAPPROVED: cannot reactivate service because provider identity verification is not approved.';
  END IF;

  IF COALESCE(v_provider.service_publication_restricted, false) = true THEN
    RAISE EXCEPTION 'PROVIDER_PUBLICATION_RESTRICTED: cannot reactivate service while an active service publication restriction applies to this provider.';
  END IF;

  IF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
    RAISE EXCEPTION 'PROVIDER_REQUIREMENTS_INCOMPLETE: cannot reactivate service while mandatory provider readiness requirements are incomplete.';
  END IF;

  SELECT id, is_active
  INTO v_category
  FROM public.categories
  WHERE id = v_service.category_id;

  IF NOT FOUND OR v_category.is_active = false THEN
    RAISE EXCEPTION 'CATEGORY_INACTIVE: cannot publish service while its category is inactive.';
  END IF;

  IF v_service.subcategory_id IS NOT NULL THEN
    SELECT id, category_id, is_active
    INTO v_subcategory
    FROM public.subcategories
    WHERE id = v_service.subcategory_id;

    IF NOT FOUND
       OR v_subcategory.is_active = false
       OR v_subcategory.category_id <> v_service.category_id THEN
      RAISE EXCEPTION 'SUBCATEGORY_INACTIVE: cannot publish service while its subcategory is inactive or mismatched.';
    END IF;
  END IF;

  UPDATE public.services
  SET status = 'published'
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'reactivate_service',
    jsonb_build_object(
      'status', v_service.status::text,
      'is_active', v_service.is_active,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    jsonb_build_object(
      'status', 'published',
      'is_active', true,
      'title_ar', v_service.title_ar,
      'title_en', v_service.title_en
    ),
    v_clean_reason
  );

  v_owner_locale := COALESCE(v_provider.preferred_locale, 'ar');
  IF v_owner_locale = 'en' THEN
    v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
    v_notif_title := 'Service Reactivated & Published';
    v_notif_message := left(
      format(
        'Your service "%s" has been reactivated by platform administration and is now visible in public listings.',
        v_service_label
      ),
      1000
    );
  ELSE
    v_service_label := v_service.title_ar;
    v_notif_title := 'تمت إعادة تفعيل خدمتك';
    v_notif_message := left(
      format(
        'قامت إدارة المنصة بإعادة تفعيل خدمتك "%s" وأصبحت ظاهرة مجدداً للعملاء.',
        v_service_label
      ),
      1000
    );
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'system_announcement',
    v_notif_title,
    v_notif_message,
    NULL,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'slug', v_service.slug,
    'previous_status', v_service.status::text,
    'status', 'published',
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;


--
-- Name: admin_reassign_category_services(uuid, uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_reassign_category_services(p_source_category_id uuid, p_target_category_id uuid, p_target_subcategory_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_source public.categories%ROWTYPE;
  v_target public.categories%ROWTYPE;
  v_target_sub public.subcategories%ROWTYPE;
  v_resolved_sub_id uuid := NULL;
  v_reassigned_services integer := 0;
  v_reassigned_providers integer := 0;
  v_first_lock uuid;
  v_second_lock uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_source_category_id IS NULL OR p_target_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: source and target category IDs are required.';
  END IF;

  IF p_source_category_id = p_target_category_id THEN
    RAISE EXCEPTION 'SAME_REASSIGN_TARGET: target category must differ from source category.';
  END IF;

  -- Lock categories in deterministic UUID order to prevent concurrent deadlocks
  v_first_lock := LEAST(p_source_category_id, p_target_category_id);
  v_second_lock := GREATEST(p_source_category_id, p_target_category_id);
  PERFORM id FROM public.categories WHERE id IN (v_first_lock, v_second_lock) ORDER BY id FOR UPDATE;

  SELECT * INTO v_source FROM public.categories WHERE id = p_source_category_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: source category does not exist.';
  END IF;

  SELECT * INTO v_target FROM public.categories WHERE id = p_target_category_id;
  IF NOT FOUND OR v_target.is_active <> true THEN
    RAISE EXCEPTION 'INVALID_REASSIGN_TARGET: target category must exist and be active.';
  END IF;

  IF p_target_subcategory_id IS NOT NULL THEN
    SELECT * INTO v_target_sub
    FROM public.subcategories
    WHERE id = p_target_subcategory_id
    FOR SHARE;

    IF NOT FOUND
       OR v_target_sub.category_id <> v_target.id
       OR v_target_sub.is_active <> true THEN
      RAISE EXCEPTION 'INVALID_REASSIGN_SUBCATEGORY_TARGET: target subcategory must be active and belong to target category.';
    END IF;
    v_resolved_sub_id := v_target_sub.id;
  END IF;

  UPDATE public.services
  SET
    category_id = v_target.id,
    subcategory_id = v_resolved_sub_id
  WHERE category_id = p_source_category_id;
  GET DIAGNOSTICS v_reassigned_services = ROW_COUNT;

  UPDATE public.provider_profiles
  SET primary_category_id = v_target.id
  WHERE primary_category_id = p_source_category_id;
  GET DIAGNOSTICS v_reassigned_providers = ROW_COUNT;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    p_source_category_id::text,
    'reassign_category_services',
    jsonb_build_object(
      'source_category_id', v_source.id,
      'source_slug', v_source.slug
    ),
    jsonb_build_object(
      'target_category_id', v_target.id,
      'target_slug', v_target.slug,
      'target_subcategory_id', v_resolved_sub_id,
      'reassigned_services_count', v_reassigned_services,
      'reassigned_providers_count', v_reassigned_providers
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'source_category_id', v_source.id,
    'source_slug', v_source.slug,
    'target_category_id', v_target.id,
    'target_slug', v_target.slug,
    'target_subcategory_id', v_resolved_sub_id,
    'reassigned_services_count', v_reassigned_services,
    'reassigned_providers_count', v_reassigned_providers
  );
END;
$$;


--
-- Name: admin_recategorize_service(uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_recategorize_service(p_service_id uuid, p_category_id uuid, p_subcategory_id uuid DEFAULT NULL::uuid, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_service public.services%ROWTYPE;
  v_old_cat record;
  v_old_sub record;
  v_new_cat record;
  v_new_sub record;
  v_provider_user_id uuid;
  v_owner_locale text := 'ar';
  v_service_label text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('services:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: services:manage permission required.';
  END IF;

  IF p_service_id IS NULL OR p_category_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: service_id and category_id are required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_service
  FROM public.services
  WHERE id = p_service_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service does not exist.';
  END IF;

  -- Validate target category exists & is active
  SELECT id, name_ar, name_en, is_active
  INTO v_new_cat
  FROM public.categories
  WHERE id = p_category_id;

  IF NOT FOUND OR v_new_cat.is_active = false THEN
    RAISE EXCEPTION 'INVALID_CATEGORY: target category does not exist or is inactive.';
  END IF;

  -- Validate optional target subcategory exists, is active, and belongs to target category
  IF p_subcategory_id IS NOT NULL THEN
    SELECT id, category_id, name_ar, name_en, is_active
    INTO v_new_sub
    FROM public.subcategories
    WHERE id = p_subcategory_id;

    IF NOT FOUND
       OR v_new_sub.is_active = false
       OR v_new_sub.category_id <> p_category_id THEN
      RAISE EXCEPTION 'INVALID_SUBCATEGORY: target subcategory must be active and belong to the chosen category.';
    END IF;
  END IF;

  IF v_service.category_id = p_category_id
     AND v_service.subcategory_id IS NOT DISTINCT FROM p_subcategory_id THEN
    RAISE EXCEPTION 'NO_CATEGORY_CHANGE: service is already assigned to this category and subcategory.';
  END IF;

  -- Load previous labels for rich audit snapshot
  SELECT id, name_ar, name_en
  INTO v_old_cat
  FROM public.categories
  WHERE id = v_service.category_id;

  IF v_service.subcategory_id IS NOT NULL THEN
    SELECT id, name_ar, name_en
    INTO v_old_sub
    FROM public.subcategories
    WHERE id = v_service.subcategory_id;
  END IF;

  UPDATE public.services
  SET
    category_id = p_category_id,
    subcategory_id = p_subcategory_id
  WHERE id = v_service.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service',
    v_service.id::text,
    'recategorize_service',
    jsonb_build_object(
      'category_id', v_service.category_id,
      'category_name_ar', v_old_cat.name_ar,
      'category_name_en', v_old_cat.name_en,
      'subcategory_id', v_service.subcategory_id,
      'subcategory_name_ar', CASE WHEN v_service.subcategory_id IS NOT NULL THEN v_old_sub.name_ar ELSE NULL END,
      'subcategory_name_en', CASE WHEN v_service.subcategory_id IS NOT NULL THEN v_old_sub.name_en ELSE NULL END
    ),
    jsonb_build_object(
      'category_id', v_new_cat.id,
      'category_name_ar', v_new_cat.name_ar,
      'category_name_en', v_new_cat.name_en,
      'subcategory_id', p_subcategory_id,
      'subcategory_name_ar', CASE WHEN p_subcategory_id IS NOT NULL THEN v_new_sub.name_ar ELSE NULL END,
      'subcategory_name_en', CASE WHEN p_subcategory_id IS NOT NULL THEN v_new_sub.name_en ELSE NULL END
    ),
    v_clean_reason
  );

  SELECT pp.user_id, CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_provider_user_id, v_owner_locale
  FROM public.provider_profiles pp
  INNER JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_service.provider_id;

  IF v_provider_user_id IS NOT NULL THEN
    v_owner_locale := COALESCE(v_owner_locale, 'ar');
    IF v_owner_locale = 'en' THEN
      v_service_label := COALESCE(NULLIF(btrim(v_service.title_en), ''), v_service.title_ar);
      v_notif_title := 'Service Category Updated';
      v_notif_message := left(
        format(
          'Platform administration moved your service "%s" to category "%s".',
          v_service_label,
          v_new_cat.name_en
        ),
        1000
      );
    ELSE
      v_service_label := v_service.title_ar;
      v_notif_title := 'تم تحديث تصنيف خدمتك';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتحديث تصنيف خدمتك "%s" إلى تصنيف "%s".',
          v_service_label,
          v_new_cat.name_ar
        ),
        1000
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'system_announcement',
      v_notif_title,
      v_notif_message,
      NULL,
      false
    )
    RETURNING id INTO v_notification_id;
  END IF;

  RETURN jsonb_build_object(
    'service_id', v_service.id,
    'category_id', p_category_id,
    'subcategory_id', p_subcategory_id,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id
  );
END;
$$;


--
-- Name: admin_record_identity_document_preview(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_record_identity_document_preview(p_submission_id uuid, p_document_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_doc public.provider_identity_documents%ROWTYPE;
  v_sub public.provider_identity_submissions%ROWTYPE;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_identity_review_permission() THEN
    RAISE EXCEPTION 'FORBIDDEN: identity:review permission required.';
  END IF;

  SELECT * INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity submission not found.';
  END IF;

  IF v_sub.documents_purged_at IS NOT NULL THEN
    RAISE EXCEPTION 'DOCUMENTS_PURGED: identity documents have been purged under retention policy.';
  END IF;

  SELECT * INTO v_doc
  FROM public.provider_identity_documents
  WHERE id = p_document_id
    AND submission_id = p_submission_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: identity document not found for this submission.';
  END IF;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    v_admin_id,
    'reviewer',
    'document_previewed',
    v_sub.status,
    v_sub.status,
    jsonb_build_object(
      'document_id', v_doc.id,
      'document_side', v_doc.document_side
    )
  );

  RETURN jsonb_build_object(
    'document_id', v_doc.id,
    'document_side', v_doc.document_side,
    'storage_path', v_doc.storage_path,
    'file_name', v_doc.file_name,
    'mime_type', v_doc.mime_type
  );
END;
$$;


--
-- Name: admin_record_trust_violation(uuid, text, text, text, text, text, uuid, uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_record_trust_violation(p_subject_user_id uuid, p_role_context text, p_violation_category text, p_evidence_reference text, p_findings_summary text, p_participant_visible_reason text, p_related_dispute_id uuid DEFAULT NULL::uuid, p_related_safety_report_id uuid DEFAULT NULL::uuid, p_related_request_id uuid DEFAULT NULL::uuid, p_incident_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_cat text := lower(btrim(COALESCE(p_violation_category, '')));
  v_role text := lower(btrim(COALESCE(p_role_context, 'both')));
  v_cat_cfg jsonb;
  v_severity text;
  v_points integer;
  v_exp_days integer;
  v_requires_approval boolean;
  v_appeal_days integer := COALESCE((v_policy->>'appeal_window_days')::integer, 14);
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_approval_status text;
  v_other_approver_exists boolean := false;
  v_now timestamptz := timezone('utc', now());
  v_entry_id uuid;
  v_case_code text;
  v_incident text := NULLIF(btrim(COALESCE(p_incident_key, '')), '');
  v_recalc jsonb := NULL;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:manage permission required.';
  END IF;

  IF p_subject_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: subject_user_id is required.';
  END IF;

  IF p_subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot record a violation against their own account.';
  END IF;

  -- Escalation guard covering BOTH explicit `admin_roles` AND legacy `profiles.role = 'admin'`
  IF NOT public.is_super_admin() AND (
    EXISTS (SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = p_subject_user_id AND ar.is_active = true)
    OR EXISTS (
      SELECT 1 FROM public.profiles tp
      WHERE tp.id = p_subject_user_id
        AND tp.role = 'admin'
        AND NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = tp.id)
    )
  ) THEN
    RAISE EXCEPTION 'ESCALATION_FORBIDDEN: Only a super administrator may enforce trust actions against another administrator.';
  END IF;

  IF p_related_dispute_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.request_disputes d
      WHERE d.id = p_related_dispute_id
        AND d.status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed')
    ) THEN
      RAISE EXCEPTION 'UNRESOLVED_CASE_FORBIDDEN: Misconduct points can only be linked to a resolved dispute case.';
    END IF;
    IF v_incident IS NULL THEN
      v_incident := 'dispute:' || p_related_dispute_id::text;
    END IF;
  END IF;

  IF p_related_safety_report_id IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM public.safety_reports sr
      WHERE sr.id = p_related_safety_report_id
        AND sr.status = 'resolved'
    ) THEN
      RAISE EXCEPTION 'UNRESOLVED_CASE_FORBIDDEN: Misconduct points can only be linked to a resolved safety report.';
    END IF;
    IF v_incident IS NULL THEN
      v_incident := 'report:' || p_related_safety_report_id::text;
    END IF;
  END IF;

  IF NULLIF(btrim(COALESCE(p_evidence_reference, '')), '') IS NULL
     OR char_length(btrim(COALESCE(p_findings_summary, ''))) < 15
     OR char_length(btrim(COALESCE(p_participant_visible_reason, ''))) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Documented evidence reference, objective findings (15+ chars), and participant-visible reason (10+ chars) are required.';
  END IF;

  v_cat_cfg := v_policy->'violation_catalog'->v_cat;
  IF v_cat_cfg IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unknown violation category.';
  END IF;

  v_severity := COALESCE(v_cat_cfg->>'severity', 'medium');
  v_points := GREATEST(1, COALESCE((v_cat_cfg->>'points')::integer, 15));
  v_exp_days := COALESCE((v_cat_cfg->>'expiration_days')::integer, 180);
  v_requires_approval := COALESCE((v_cat_cfg->>'requires_approval')::boolean, false);

  -- True dual-control: severe violations stay `pending_approval` whenever another `trust:approve`
  -- admin exists (prevents single-admin self-approval of critical sanctions).
  IF v_requires_approval THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.profiles p
      LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
      WHERE p.id <> v_admin_id
        AND p.id <> p_subject_user_id
        AND p.is_active = true
        AND p.account_status = 'active'
        AND (
          ar.role = 'super_admin'
          OR (NOT EXISTS (SELECT 1 FROM public.admin_roles ar_any WHERE ar_any.user_id = p.id) AND p.role = 'admin')
          OR (ar.role IN ('admin', 'support_admin') AND 'trust:approve' = ANY(COALESCE(ar.permissions, ARRAY[]::text[])))
        )
    ) INTO v_other_approver_exists;

    IF v_other_approver_exists OR NOT public.has_admin_permission('trust:approve') THEN
      v_approval_status := 'pending_approval';
    ELSE
      v_approval_status := 'approved';
    END IF;
  ELSE
    v_approval_status := 'approved';
  END IF;

  INSERT INTO public.trust_violation_ledger (
    subject_user_id,
    role_context,
    entry_kind,
    violation_category,
    related_dispute_id,
    related_safety_report_id,
    related_request_id,
    incident_key,
    severity,
    points,
    policy_version,
    evidence_reference,
    findings_summary,
    participant_visible_reason,
    decision_maker_id,
    approval_status,
    approved_by,
    approved_at,
    effective_at,
    expires_at,
    appeal_eligible_until
  ) VALUES (
    p_subject_user_id,
    v_role,
    'violation',
    v_cat,
    p_related_dispute_id,
    p_related_safety_report_id,
    p_related_request_id,
    v_incident,
    v_severity,
    v_points,
    v_policy_version,
    left(btrim(p_evidence_reference), 500),
    left(btrim(p_findings_summary), 2000),
    left(btrim(p_participant_visible_reason), 2000),
    v_admin_id,
    v_approval_status,
    CASE WHEN v_approval_status = 'approved' THEN v_admin_id ELSE NULL END,
    CASE WHEN v_approval_status = 'approved' THEN v_now ELSE NULL END,
    v_now,
    v_now + make_interval(days => v_exp_days),
    v_now + make_interval(days => v_appeal_days)
  ) RETURNING id, case_code INTO v_entry_id, v_case_code;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_entry_id::text,
    'record_trust_violation',
    NULL,
    jsonb_build_object(
      'case_code', v_case_code,
      'subject_user_id', p_subject_user_id,
      'violation_category', v_cat,
      'points', v_points,
      'approval_status', v_approval_status,
      'sole_approver_override', (v_requires_approval AND v_approval_status = 'approved')
    ),
    p_findings_summary
  );

  IF v_approval_status = 'approved' THEN
    v_recalc := public.recalculate_user_trust_enforcement(p_subject_user_id);

    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      p_subject_user_id,
      'trust_violation_finalized',
      'إشعار حول قرار الثقة والأمان (' || v_case_code || ')',
      left(btrim(p_participant_visible_reason), 900),
      v_entry_id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'entry_id', v_entry_id,
    'case_code', v_case_code,
    'approval_status', v_approval_status,
    'points', v_points,
    'enforcement', v_recalc
  );
END;
$$;


--
-- Name: admin_resolve_request_dispute(uuid, text, text, boolean, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_resolve_request_dispute(p_dispute_id uuid, p_resolution_outcome text, p_resolution_note text, p_keep_evidence_hold boolean DEFAULT false, p_findings_summary text DEFAULT NULL::text, p_participant_visible_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_outcome text := lower(btrim(COALESCE(p_resolution_outcome, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_resolution_note, '')), '');
  v_findings text := COALESCE(NULLIF(btrim(COALESCE(p_findings_summary, '')), ''), v_clean_note);
  v_public_reason text := COALESCE(NULLIF(btrim(COALESCE(p_participant_visible_reason, '')), ''), v_clean_note);
  v_keep_hold boolean := COALESCE(p_keep_evidence_hold, false);
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_appeal_days integer := COALESCE((v_policy->>'appeal_window_days')::integer, 7);
  v_retention_days integer := COALESCE((v_policy->>'post_closure_chat_retention_days')::integer, 7);
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_dispute public.request_disputes%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_provider_user_id uuid;
  v_gate jsonb;
  v_next_dispute_status text;
  v_next_order_status text;
  v_now timestamptz := timezone('utc', now());
  v_retention_until timestamptz;
  v_appeal_until timestamptz;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('disputes:resolve') THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:resolve permission required.';
  END IF;

  IF p_dispute_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: dispute_id is required.';
  END IF;

  IF v_outcome NOT IN (
    'return_for_revision',
    'dismiss_dispute',
    'restore_transaction',
    'resume_normal_workflow',
    'admin_cancel_order',
    'record_confirmed_settlement',
    'refer_trust_safety',
    'exceptional_complete_order'
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute resolution outcome.';
  END IF;

  IF v_clean_note IS NULL OR char_length(v_clean_note) < 10 OR char_length(v_clean_note) > 2000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: Evidence-based resolution reason (10..2000 characters) is required.';
  END IF;

  SELECT d.request_id INTO v_target_request_id FROM public.request_disputes d WHERE d.id = p_dispute_id;
  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute record was not found.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = v_target_request_id FOR UPDATE;
  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence') THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: This dispute has already been resolved.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: An administrator cannot resolve a dispute on their own transaction.';
  END IF;

  v_next_order_status := v_req.status;
  v_appeal_until := v_now + make_interval(days => v_appeal_days);
  v_retention_until := v_now + make_interval(days => GREATEST(v_retention_days, v_appeal_days));

  IF v_outcome IN ('restore_transaction', 'resume_normal_workflow') THEN
    v_next_dispute_status := 'resolved_resume';
  ELSIF v_outcome = 'dismiss_dispute' THEN
    v_next_dispute_status := 'dismissed';
  ELSIF v_outcome = 'return_for_revision' THEN
    IF v_req.status NOT IN ('delivered', 'in_progress', 'revision_requested') THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order can only be returned for revision from delivered or in_progress.';
    END IF;
    v_next_dispute_status := 'resolved';
    v_next_order_status := 'revision_requested';
  ELSIF v_outcome = 'admin_cancel_order' THEN
    IF v_req.status IN ('completed', 'rejected', 'cancelled') THEN
      RAISE EXCEPTION 'TERMINAL_STATUS_FORBIDDEN:%', v_req.status;
    END IF;
    v_next_dispute_status := 'resolved_cancelled';
    v_next_order_status := 'cancelled';
  ELSIF v_outcome IN ('record_confirmed_settlement', 'refer_trust_safety') THEN
    v_next_dispute_status := 'resolved';
    IF v_outcome = 'refer_trust_safety' THEN
      v_keep_hold := true;
    END IF;
  ELSIF v_outcome = 'exceptional_complete_order' THEN
    IF v_req.status <> 'delivered' OR v_req.current_delivery_id IS NULL THEN
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Exceptional completion requires valid delivered evidence.';
    END IF;
    SELECT * INTO v_delivery FROM public.request_deliveries
    WHERE id = v_req.current_delivery_id AND request_id = v_req.id FOR UPDATE;
    IF NOT FOUND OR v_delivery.review_status <> 'pending_review' THEN
      RAISE EXCEPTION 'DELIVERY_NOT_PENDING_REVIEW: Latest delivery must be valid and pending review.';
    END IF;
    v_gate := public.compute_request_payment_gate(v_req.id);
    IF COALESCE((v_gate->>'can_complete_order')::boolean, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'complete_block_reason', 'full_payment_required');
    END IF;
    v_next_dispute_status := 'resolved_completed';
    v_next_order_status := 'completed';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'resolve_dispute', true);
  PERFORM set_config('app.wp03_dispute_id', v_dispute.id::text, true);
  PERFORM set_config('app.wp03_dispute_resolution_note', left(v_public_reason, 1800), true);

  UPDATE public.request_disputes
  SET
    status = v_next_dispute_status,
    preserve_evidence_hold = true,
    findings_summary = left(v_findings, 2000),
    resolution_outcome = v_outcome,
    resolution_note = left(v_clean_note, 2000),
    participant_visible_reason = left(v_public_reason, 2000),
    resolved_by = v_admin_id,
    resolved_at = v_now,
    appeal_eligible_until = v_appeal_until,
    retention_release_at = CASE WHEN v_keep_hold THEN NULL ELSE v_retention_until END,
    updated_at = v_now
  WHERE id = v_dispute.id;

  IF v_outcome = 'exceptional_complete_order' THEN
    PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
    UPDATE public.request_deliveries
    SET review_status = 'accepted', reviewed_by = v_admin_id, reviewed_at = v_now
    WHERE id = v_delivery.id;
  END IF;

  UPDATE public.service_requests
  SET
    status = v_next_order_status,
    has_active_dispute = false,
    evidence_preservation_hold = true,
    active_dispute_id = NULL,
    completed_at = CASE WHEN v_outcome = 'exceptional_complete_order' THEN v_now ELSE completed_at END,
    completed_by = CASE WHEN v_outcome = 'exceptional_complete_order' THEN v_admin_id ELSE completed_by END,
    updated_at = v_now
  WHERE id = v_req.id;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_admin_id,
    'admin',
    'decision',
    'participants_and_admins',
    left(v_public_reason, 2000),
    jsonb_build_object(
      'resolution_outcome', v_outcome,
      'next_order_status', v_next_order_status,
      'appeal_eligible_until', v_appeal_until
    )
  );

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'request_dispute',
    v_dispute.id::text,
    'resolve_request_dispute',
    jsonb_build_object('dispute_status', v_dispute.status, 'order_status', v_req.status),
    jsonb_build_object(
      'case_number', v_dispute.case_number,
      'request_id', v_req.id,
      'resolution_outcome', v_outcome,
      'next_order_status', v_next_order_status,
      'dispute_status', v_next_dispute_status
    ),
    v_clean_note
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_req.customer_id,
    'dispute_resolved_for_customer',
    'تم البت في ملف النزاع ' || v_dispute.case_number,
    left(v_public_reason, 900),
    v_req.id,
    false
  );

  IF v_provider_user_id IS NOT NULL THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
    VALUES (
      v_provider_user_id,
      'dispute_resolved_for_provider',
      'تم البت في ملف النزاع ' || v_dispute.case_number,
      left(v_public_reason, 900),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute.id,
    'request_id', v_req.id,
    'case_number', v_dispute.case_number,
    'status', v_next_dispute_status,
    'dispute_status', v_next_dispute_status,
    'resolution_outcome', v_outcome,
    'order_status', v_next_order_status,
    'next_order_status', v_next_order_status,
    'evidence_preservation_hold', true,
    'appeal_eligible_until', v_appeal_until,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_reverse_trust_violation(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_reverse_trust_violation(p_entry_id uuid, p_reversal_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_reason text := NULLIF(btrim(COALESCE(p_reversal_reason, '')), '');
  v_orig public.trust_violation_ledger%ROWTYPE;
  v_rev_id uuid;
  v_rev_code text;
  v_recalc jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Documented reversal reason (10+ chars) is required.';
  END IF;

  SELECT * INTO v_orig FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_orig.entry_kind <> 'violation' THEN
    RAISE EXCEPTION 'NOT_FOUND: Original violation entry was not found.';
  END IF;

  IF v_orig.subject_user_id = v_admin_id THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot reverse your own violation record.';
  END IF;

  INSERT INTO public.trust_violation_ledger (
    subject_user_id,
    role_context,
    entry_kind,
    reverses_entry_id,
    violation_category,
    related_dispute_id,
    related_safety_report_id,
    related_request_id,
    severity,
    points,
    policy_version,
    evidence_reference,
    findings_summary,
    participant_visible_reason,
    decision_maker_id,
    approval_status,
    approved_by,
    approved_at,
    expires_at
  ) VALUES (
    v_orig.subject_user_id,
    v_orig.role_context,
    'reversal',
    v_orig.id,
    v_orig.violation_category,
    v_orig.related_dispute_id,
    v_orig.related_safety_report_id,
    v_orig.related_request_id,
    v_orig.severity,
    -1 * v_orig.points,
    v_orig.policy_version,
    'reversal_of:' || v_orig.case_code,
    left(v_reason, 2000),
    left(v_reason, 2000),
    v_admin_id,
    'approved',
    v_admin_id,
    timezone('utc', now()),
    v_orig.expires_at
  ) RETURNING id, case_code INTO v_rev_id, v_rev_code;

  v_recalc := public.recalculate_user_trust_enforcement(v_orig.subject_user_id);

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'trust_violation_ledger',
    v_rev_id::text,
    'reverse_trust_violation',
    jsonb_build_object('original_entry_id', v_orig.id, 'original_case_code', v_orig.case_code),
    jsonb_build_object('reversal_code', v_rev_code, 'points_restored', v_orig.points),
    v_reason
  );

  INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
  VALUES (
    v_orig.subject_user_id,
    'trust_appeal_resolved',
    'تم تصحيح وإلغاء نقاط مخالفة سابقة (' || v_orig.case_code || ')',
    left(v_reason, 900),
    v_rev_id,
    false
  );

  RETURN jsonb_build_object('reversal_id', v_rev_id, 'case_code', v_rev_code, 'enforcement', v_recalc);
END;
$$;


--
-- Name: admin_review_provider_verification(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_review_provider_verification(p_provider_id uuid, p_decision text, p_rejection_reason text DEFAULT NULL::text, p_verification_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_notes text := NULLIF(btrim(COALESCE(p_verification_notes, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_next_status public.provider_verification_status;
  v_next_verified_at timestamptz := NULL;
  v_next_rejection_reason text := NULL;
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:verify') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id is required.';
  END IF;

  IF v_decision NOT IN ('approve', 'reject', 'revoke') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: decision must be approve, reject, or revoke.';
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: verification_notes cannot exceed 2000 characters.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection_reason cannot exceed 1000 characters.';
  END IF;

  -- Lock target provider profile row for atomic transition
  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  -- Resolve provider owner's preferred locale ('ar' or 'en')
  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  IF v_decision = 'approve' THEN
    IF v_provider.verification_status = 'verified' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: provider is already verified.';
    END IF;
    v_next_status := 'verified';
    v_next_verified_at := v_now;
    v_next_rejection_reason := NULL;
    v_action_type := 'approve_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Approved';
      v_notif_message := format(
        'Congratulations! Your provider profile "%s" has been verified. The verified badge is now displayed on your public profile.',
        v_provider.display_name
      );
    ELSE
      v_notif_title := 'تم اعتماد توثيق ملف مقدم الخدمة';
      v_notif_message := format(
        'تهانينا! تم اعتماد توثيق ملفك المهني "%s" بنجاح، وأصبحت شارة التوثيق ظاهرة في صفحتك العامة.',
        v_provider.display_name
      );
    END IF;

  ELSIF v_decision = 'reject' THEN
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a rejection reason of at least 5 characters is required.';
    END IF;
    IF v_provider.verification_status = 'rejected' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: provider verification is already rejected.';
    END IF;
    v_next_status := 'rejected';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'reject_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Update';
      v_notif_message := left(
        format(
          'Your verification review for "%s" could not be approved at this time. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تحديث حول طلب توثيق مقدم الخدمة';
      v_notif_message := left(
        format(
          'تعذر اعتماد توثيق ملفك المهني "%s" حالياً. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;

  ELSE
    -- v_decision = 'revoke'
    IF v_provider.verification_status <> 'verified' THEN
      RAISE EXCEPTION 'INVALID_STATE_TRANSITION: only verified providers can have verification revoked.';
    END IF;
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a revocation reason of at least 5 characters is required.';
    END IF;
    v_next_status := 'unverified';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'revoke_provider_verification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Verification Revoked';
      v_notif_message := left(
        format(
          'The verification badge on your provider profile "%s" has been revoked by platform administration. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم إلغاء توثيق ملف مقدم الخدمة';
      v_notif_message := left(
        format(
          'تم إلغاء شارة التوثيق عن ملفك المهني "%s" من قبل إدارة المنصة. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  END IF;

  -- 1) Update provider_profiles (honors chk_provider_profiles_verified_timestamp)
  UPDATE public.provider_profiles
  SET
    verification_status = v_next_status,
    verified_at = v_next_verified_at,
    verified_by = v_admin_id,
    verification_notes = v_clean_notes,
    rejection_reason = v_next_rejection_reason
  WHERE id = v_provider.id;

  -- 2) Record immutable administrative audit entry
  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object(
      'verification_status', v_provider.verification_status::text,
      'verified_at', v_provider.verified_at,
      'verified_by', v_provider.verified_by,
      'verification_notes', v_provider.verification_notes,
      'rejection_reason', v_provider.rejection_reason
    ),
    jsonb_build_object(
      'verification_status', v_next_status::text,
      'verified_at', v_next_verified_at,
      'verified_by', v_admin_id,
      'verification_notes', v_clean_notes,
      'rejection_reason', v_next_rejection_reason
    ),
    COALESCE(v_next_rejection_reason, v_clean_notes)
  );

  -- 3) Insert localized `verification_updated` notification in the same transaction
  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'user_id', v_provider.user_id,
    'previous_status', v_provider.verification_status::text,
    'verification_status', v_next_status::text,
    'verified_at', v_next_verified_at,
    'verified_by', v_admin_id,
    'verification_notes', v_clean_notes,
    'rejection_reason', v_next_rejection_reason,
    'notification_id', v_notification_id,
    'notification_locale', v_owner_locale,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_review_qualification(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_review_qualification(p_qualification_id uuid, p_decision text, p_rejection_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_qual public.qualifications%ROWTYPE;
  v_provider record;
  v_owner_locale text := 'ar';
  v_next_status public.qualification_verification_status;
  v_next_verified_at timestamptz := NULL;
  v_next_rejection_reason text := NULL;
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:verify') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required.';
  END IF;

  IF p_qualification_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: qualification_id is required.';
  END IF;

  IF v_decision NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: decision must be approve or reject.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: rejection_reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_qual
  FROM public.qualifications
  WHERE id = p_qualification_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: qualification does not exist.';
  END IF;

  SELECT
    pp.id,
    pp.user_id,
    pp.slug,
    pp.display_name,
    CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END AS preferred_locale
  INTO v_provider
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = v_qual.provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: owning provider profile does not exist.';
  END IF;

  v_owner_locale := COALESCE(v_provider.preferred_locale, 'ar');

  IF v_decision = 'approve' THEN
    IF v_qual.verification_status = 'verified' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: qualification is already verified.';
    END IF;
    v_next_status := 'verified';
    v_next_verified_at := v_now;
    v_next_rejection_reason := NULL;
    v_action_type := 'approve_qualification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Qualification Approved';
      v_notif_message := left(
        format(
          'Your qualification "%s" has been verified and approved by platform administration.',
          v_qual.title
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم اعتماد المؤهل المهني';
      v_notif_message := left(
        format(
          'تمت مراجعة واعتماد مؤهلك "%s" بنجاح من قبل إدارة المنصة.',
          v_qual.title
        ),
        1000
      );
    END IF;

  ELSE
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 THEN
      RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: a rejection reason of at least 5 characters is required.';
    END IF;
    IF v_qual.verification_status = 'rejected' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: qualification is already rejected.';
    END IF;
    v_next_status := 'rejected';
    v_next_verified_at := NULL;
    v_next_rejection_reason := v_clean_reason;
    v_action_type := 'reject_qualification';

    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Qualification Review Update';
      v_notif_message := left(
        format(
          'Your qualification "%s" was not approved. Reason: %s',
          v_qual.title,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تحديث حول مراجعة المؤهل المهني';
      v_notif_message := left(
        format(
          'تعذر اعتماد مؤهلك "%s". السبب: %s',
          v_qual.title,
          v_clean_reason
        ),
        1000
      );
    END IF;
  END IF;

  -- 1) Update qualification
  UPDATE public.qualifications
  SET
    verification_status = v_next_status,
    verified_at = v_next_verified_at,
    verified_by = v_admin_id,
    rejection_reason = v_next_rejection_reason
  WHERE id = v_qual.id;

  -- 2) Record audit log
  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'qualification',
    v_qual.id::text,
    v_action_type,
    jsonb_build_object(
      'provider_id', v_qual.provider_id,
      'title', v_qual.title,
      'verification_status', v_qual.verification_status::text,
      'verified_at', v_qual.verified_at,
      'verified_by', v_qual.verified_by,
      'rejection_reason', v_qual.rejection_reason
    ),
    jsonb_build_object(
      'provider_id', v_qual.provider_id,
      'title', v_qual.title,
      'verification_status', v_next_status::text,
      'verified_at', v_next_verified_at,
      'verified_by', v_admin_id,
      'rejection_reason', v_next_rejection_reason
    ),
    v_next_rejection_reason
  );

  -- 3) Insert localized `verification_updated` notification
  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'qualification_id', v_qual.id,
    'provider_id', v_provider.id,
    'provider_slug', v_provider.slug,
    'previous_status', v_qual.verification_status::text,
    'verification_status', v_next_status::text,
    'verified_at', v_next_verified_at,
    'verified_by', v_admin_id,
    'rejection_reason', v_next_rejection_reason,
    'notification_id', v_notification_id,
    'notification_locale', v_owner_locale,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_search_promotable_users(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_search_promotable_users(p_search text DEFAULT NULL::text, p_limit integer DEFAULT 15) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_search text;
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit, 15), 1), 25);
  v_items jsonb := '[]'::jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  v_search := NULLIF(btrim(COALESCE(p_search, '')), '');
  IF v_search IS NOT NULL THEN
    v_search := replace(replace(replace(v_search, '\', '\\'), '%', '\%'), '_', '\_');
  END IF;

  WITH candidates AS (
    SELECT
      p.id,
      p.full_name,
      COALESCE(p.email, au.email) AS email,
      p.avatar_url,
      p.account_status,
      p.is_active AS profile_is_active,
      p.role::text AS profile_role,
      ar.role AS existing_admin_role,
      ar.is_active AS existing_admin_active,
      (
        (ar.id IS NOT NULL AND ar.is_active = true)
        OR (ar.id IS NULL AND p.role = 'admin')
      ) AS is_currently_active_admin,
      p.created_at
    FROM public.profiles p
    INNER JOIN public.users au ON au.id = p.id
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id
    WHERE p.id <> v_admin_id
      AND (
        v_search IS NULL
        OR p.full_name ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.email, au.email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
        OR COALESCE(p.contact_email, '') ILIKE ('%' || v_search || '%') ESCAPE '\'
      )
    ORDER BY
      (p.is_active = true AND p.account_status = 'active') DESC,
      ((ar.id IS NOT NULL AND ar.is_active = true) OR (ar.id IS NULL AND p.role = 'admin')) ASC,
      p.created_at DESC
    LIMIT v_limit
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'user_id', c.id,
        'full_name', c.full_name,
        'email', c.email,
        'avatar_url', c.avatar_url,
        'account_status', c.account_status,
        'profile_is_active', c.profile_is_active,
        'profile_role', c.profile_role,
        'existing_admin_role', c.existing_admin_role,
        'existing_admin_active', c.existing_admin_active,
        'is_currently_active_admin', c.is_currently_active_admin,
        'created_at', c.created_at
      )
    ),
    '[]'::jsonb
  )
  INTO v_items
  FROM candidates c;

  RETURN jsonb_build_object('items', v_items);
END;
$$;


--
-- Name: admin_send_system_announcement(text, text, text, text, text, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_send_system_announcement(p_title_ar text, p_body_ar text, p_title_en text, p_body_en text, p_audience text, p_target_user_id uuid DEFAULT NULL::uuid, p_idempotency_key text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_title_ar text := btrim(COALESCE(p_title_ar, ''));
  v_body_ar text := btrim(COALESCE(p_body_ar, ''));
  v_title_en text := btrim(COALESCE(p_title_en, ''));
  v_body_en text := btrim(COALESCE(p_body_en, ''));
  v_audience text := lower(btrim(COALESCE(p_audience, '')));
  v_idem_key text := NULLIF(btrim(COALESCE(p_idempotency_key, '')), '');
  v_announcement_id uuid;
  v_created_at timestamptz;
  v_target_active boolean := false;
  v_last_id uuid := '00000000-0000-0000-0000-000000000000'::uuid;
  v_batch_size constant integer := 500;
  v_batch_inserted integer := 0;
  v_total_inserted integer := 0;
  v_next_cursor uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('settings:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: settings:manage permission required to send system announcements.';
  END IF;

  IF char_length(v_title_ar) < 1 OR char_length(v_title_ar) > 250
     OR char_length(v_title_en) < 1 OR char_length(v_title_en) > 250
     OR char_length(v_body_ar) < 1 OR char_length(v_body_ar) > 1000
     OR char_length(v_body_en) < 1 OR char_length(v_body_en) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Arabic and English announcement titles and bodies are required within allowed length bounds.';
  END IF;

  IF v_audience NOT IN ('all', 'providers', 'specific_user') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported announcement audience "%".', v_audience;
  END IF;

  IF v_audience = 'specific_user' AND p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required when audience is specific_user.';
  END IF;

  IF v_audience <> 'specific_user' AND p_target_user_id IS NOT NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id must be null for broadcast audiences.';
  END IF;

  -- Prevent duplicate submissions via idempotency key or identical recent dispatch
  IF v_idem_key IS NOT NULL AND EXISTS (
    SELECT 1 FROM public.system_announcements WHERE idempotency_key = v_idem_key
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_ANNOUNCEMENT: this announcement request has already been processed.';
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.system_announcements sa
    WHERE sa.created_by = v_admin_id
      AND sa.audience = v_audience
      AND sa.target_user_id IS NOT DISTINCT FROM p_target_user_id
      AND sa.title_ar = v_title_ar
      AND sa.title_en = v_title_en
      AND sa.created_at >= timezone('utc', now()) - interval '2 minutes'
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_ANNOUNCEMENT: an identical announcement was sent moments ago.';
  END IF;

  IF v_audience = 'specific_user' THEN
    SELECT (p.is_active = true AND p.account_status = 'active')
    INTO v_target_active
    FROM public.profiles p
    WHERE p.id = p_target_user_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
    END IF;

    IF NOT COALESCE(v_target_active, false) THEN
      RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: cannot send announcement to a suspended or inactive account.';
    END IF;
  END IF;

  INSERT INTO public.system_announcements (
    title_ar,
    body_ar,
    title_en,
    body_en,
    audience,
    target_user_id,
    idempotency_key,
    recipient_count,
    created_by
  ) VALUES (
    v_title_ar,
    v_body_ar,
    v_title_en,
    v_body_en,
    v_audience,
    p_target_user_id,
    v_idem_key,
    0,
    v_admin_id
  )
  RETURNING id, created_at INTO v_announcement_id, v_created_at;

  -- Safe keyset-batched dispatch (500 recipients per chunk) with per-recipient dedup
  IF v_audience = 'specific_user' THEN
    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    )
    SELECT
      p.id,
      'system_announcement',
      CASE WHEN p.preferred_locale = 'en' THEN v_title_en ELSE v_title_ar END,
      CASE WHEN p.preferred_locale = 'en' THEN v_body_en ELSE v_body_ar END,
      v_announcement_id,
      false
    FROM public.profiles p
    WHERE p.id = p_target_user_id
      AND p.is_active = true
      AND p.account_status = 'active';
    GET DIAGNOSTICS v_total_inserted = ROW_COUNT;
  ELSE
    LOOP
      WITH chunk AS (
        SELECT
          p.id,
          COALESCE(p.preferred_locale, 'ar') AS locale
        FROM public.profiles p
        WHERE p.id > v_last_id
          AND p.is_active = true
          AND p.account_status = 'active'
          AND (
            v_audience = 'all'
            OR (
              v_audience = 'providers'
              AND EXISTS (
                SELECT 1
                FROM public.provider_profiles pp
                WHERE pp.user_id = p.id
              )
            )
          )
        ORDER BY p.id ASC
        LIMIT v_batch_size
      ),
      inserted AS (
        INSERT INTO public.notifications (
          recipient_id,
          type,
          title,
          message,
          related_entity_id,
          is_read
        )
        SELECT
          c.id,
          'system_announcement',
          CASE WHEN c.locale = 'en' THEN v_title_en ELSE v_title_ar END,
          CASE WHEN c.locale = 'en' THEN v_body_en ELSE v_body_ar END,
          v_announcement_id,
          false
        FROM chunk c
        WHERE NOT EXISTS (
          SELECT 1
          FROM public.notifications n
          WHERE n.recipient_id = c.id
            AND n.type = 'system_announcement'
            AND n.related_entity_id = v_announcement_id
        )
        RETURNING recipient_id
      )
      SELECT
        (SELECT count(*)::integer FROM inserted),
        (SELECT max(id) FROM chunk)
      INTO v_batch_inserted, v_next_cursor;

      EXIT WHEN v_next_cursor IS NULL;

      v_total_inserted := v_total_inserted + COALESCE(v_batch_inserted, 0);
      v_last_id := v_next_cursor;
    END LOOP;
  END IF;

  UPDATE public.system_announcements
  SET recipient_count = v_total_inserted
  WHERE id = v_announcement_id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'announcement',
    v_announcement_id::text,
    'send_system_announcement',
    NULL,
    jsonb_build_object(
      'announcement_id', v_announcement_id,
      'audience', v_audience,
      'target_user_id', p_target_user_id,
      'recipient_count', v_total_inserted,
      'title_ar', v_title_ar,
      'title_en', v_title_en
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'id', v_announcement_id,
    'audience', v_audience,
    'target_user_id', p_target_user_id,
    'recipient_count', v_total_inserted,
    'created_at', v_created_at
  );
END;
$$;


--
-- Name: admin_set_admin_role_status(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_admin_role_status(p_target_user_id uuid, p_is_active boolean, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_was_active_super boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb;
  v_action_type text;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL OR p_is_active IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id and is_active are required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot revoke or modify their own administrative role.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN public.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF NOT v_has_existing AND v_profile.profile_role <> 'admin' THEN
    RAISE EXCEPTION 'NOT_FOUND: target user has no administrative role assignment.';
  END IF;

  IF p_is_active = false THEN
    IF v_has_existing AND v_existing.is_active = false AND v_profile.profile_role <> 'admin' THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already inactive.';
    END IF;

    v_was_active_super := (
      (v_has_existing AND v_existing.is_active = true AND v_existing.role = 'super_admin')
      OR (
        (NOT v_has_existing OR v_existing.is_active = false)
        AND v_profile.profile_role = 'admin'
        AND v_profile.is_active = true
        AND v_profile.account_status = 'active'
      )
    );

    IF v_was_active_super
       AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot deactivate the last active super administrator.';
    END IF;

    IF v_has_existing THEN
      v_prev_snapshot := jsonb_build_object(
        'id', v_existing.id,
        'user_id', v_existing.user_id,
        'role', v_existing.role,
        'permissions', v_existing.permissions,
        'is_active', v_existing.is_active,
        'profile_role', v_profile.profile_role
      );

      UPDATE public.admin_roles
      SET
        is_active = false,
        assigned_by = v_admin_id
      WHERE id = v_existing.id
      RETURNING * INTO v_saved;
    ELSE
      v_prev_snapshot := jsonb_build_object(
        'user_id', p_target_user_id,
        'role', 'admin',
        'permissions', ARRAY['all']::text[],
        'is_active', true,
        'is_legacy_profile_admin', true,
        'profile_role', v_profile.profile_role
      );

      INSERT INTO public.admin_roles (
        user_id,
        role,
        permissions,
        is_active,
        notes,
        assigned_by
      ) VALUES (
        p_target_user_id,
        'super_admin',
        ARRAY['*']::text[],
        false,
        v_clean_reason,
        v_admin_id
      )
      RETURNING * INTO v_saved;
    END IF;

    -- Close legacy `profiles.role = 'admin'` fallback atomically so deactivated
    -- admins can never retain residual privileges.
    IF v_profile.profile_role = 'admin' THEN
      UPDATE public.profiles
      SET role = 'user'
      WHERE id = p_target_user_id;
    END IF;

    v_action_type := 'deactivate_admin_role';
  ELSE
    -- Reactivating an inactive administrative role
    IF NOT v_has_existing THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already active.';
    END IF;

    IF v_existing.is_active = true THEN
      RAISE EXCEPTION 'NO_STATUS_CHANGE: administrative role is already active.';
    END IF;

    IF v_profile.is_active <> true OR v_profile.account_status <> 'active' THEN
      RAISE EXCEPTION 'TARGET_ACCOUNT_INACTIVE: reactivate the user account before re-enabling administrative privileges.';
    END IF;

    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active
    );

    UPDATE public.admin_roles
    SET
      is_active = true,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;

    v_action_type := 'reactivate_admin_role';
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    v_action_type,
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;


--
-- Name: admin_set_provider_publication_status(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_provider_publication_status(p_provider_id uuid, p_is_published boolean, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_notification_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:manage permission required.';
  END IF;

  IF p_provider_id IS NULL OR p_is_published IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id and is_published are required.';
  END IF;

  IF p_is_published = false AND (v_clean_reason IS NULL OR char_length(v_clean_reason) < 5) THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a reason of at least 5 characters is required when unpublishing a provider profile.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_provider.is_published = p_is_published THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: provider publication status is already set to this value.';
  END IF;

  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  v_action_type := CASE
    WHEN p_is_published THEN 'publish_provider_profile'
    ELSE 'unpublish_provider_profile'
  END;

  UPDATE public.provider_profiles
  SET is_published = p_is_published
  WHERE id = v_provider.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object('is_published', v_provider.is_published),
    jsonb_build_object('is_published', p_is_published),
    v_clean_reason
  );

  IF p_is_published = false THEN
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Profile Unpublished';
      v_notif_message := left(
        format(
          'Your provider profile "%s" has been temporarily hidden from the public marketplace by administration. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم إخفاء ملف مقدم الخدمة مؤقتاً';
      v_notif_message := left(
        format(
          'تم إخفاء ملفك المهني "%s" من الظهور العام بواسطة إدارة المنصة. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  ELSE
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Provider Profile Republished';
      v_notif_message := left(
        format(
          'Your provider profile "%s" is visible in the public marketplace again.',
          v_provider.display_name
        ),
        1000
      );
    ELSE
      v_notif_title := 'تمت إعادة نشر ملف مقدم الخدمة';
      v_notif_message := left(
        format(
          'تمت إعادة إظهار ملفك المهني "%s" في الدليل العام للمنصة.',
          v_provider.display_name
        ),
        1000
      );
    END IF;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'is_published', p_is_published,
    'reason', v_clean_reason,
    'notification_id', v_notification_id,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_set_provider_service_restriction(uuid, boolean, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_provider_service_restriction(p_provider_id uuid, p_restrict_creation boolean, p_restrict_publication boolean, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_provider public.provider_profiles%ROWTYPE;
  v_owner_locale text := 'ar';
  v_now timestamptz := timezone('utc', now());
  v_has_any_restriction boolean := (COALESCE(p_restrict_creation, false) OR COALESCE(p_restrict_publication, false));
  v_action_type text;
  v_notif_title text;
  v_notif_message text;
  v_audit_id uuid;
  v_notification_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('providers:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: providers:manage permission required.';
  END IF;

  IF p_provider_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: a clear administrative reason of at least 10 characters is required.';
  END IF;

  IF char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 1000 characters.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE id = p_provider_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_provider.service_creation_restricted = COALESCE(p_restrict_creation, false)
     AND v_provider.service_publication_restricted = COALESCE(p_restrict_publication, false) THEN
    RAISE EXCEPTION 'NO_STATUS_CHANGE: provider service restriction flags are already set to these values.';
  END IF;

  SELECT CASE WHEN p.preferred_locale = 'en' THEN 'en' ELSE 'ar' END
  INTO v_owner_locale
  FROM public.profiles p
  WHERE p.id = v_provider.user_id;
  v_owner_locale := COALESCE(v_owner_locale, 'ar');

  v_action_type := CASE
    WHEN v_has_any_restriction THEN 'restrict_provider_services'
    ELSE 'lift_provider_service_restriction'
  END;

  PERFORM set_config('app.provider_restriction_rpc_context', '1', true);

  UPDATE public.provider_profiles
  SET
    service_creation_restricted = COALESCE(p_restrict_creation, false),
    service_publication_restricted = COALESCE(p_restrict_publication, false),
    service_restriction_reason = CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END,
    service_restricted_at = CASE WHEN v_has_any_restriction THEN v_now ELSE NULL END,
    service_restricted_by = CASE WHEN v_has_any_restriction THEN v_admin_id ELSE NULL END
  WHERE id = v_provider.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'provider',
    v_provider.id::text,
    v_action_type,
    jsonb_build_object(
      'service_creation_restricted', v_provider.service_creation_restricted,
      'service_publication_restricted', v_provider.service_publication_restricted,
      'service_restriction_reason', v_provider.service_restriction_reason
    ),
    jsonb_build_object(
      'service_creation_restricted', COALESCE(p_restrict_creation, false),
      'service_publication_restricted', COALESCE(p_restrict_publication, false),
      'service_restriction_reason', CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END
    ),
    v_clean_reason
  );

  IF v_has_any_restriction THEN
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Service Creation or Publication Restricted';
      v_notif_message := left(
        format(
          'Administration has applied a service restriction on your provider account "%s". Existing active orders remain accessible so you can fulfill current commitments. Reason: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    ELSE
      v_notif_title := 'تقييد مؤقت لإضافة أو نشر الخدمات';
      v_notif_message := left(
        format(
          'قامت إدارة المنصة بتطبيق تقييد مؤقت على إضافة أو نشر الخدمات لحسابك "%s". يمكنك الاستمرار في متابعة وتنفيذ طلباتك الحالية دون انقطاع. السبب: %s',
          v_provider.display_name,
          v_clean_reason
        ),
        1000
      );
    END IF;
  ELSE
    IF v_owner_locale = 'en' THEN
      v_notif_title := 'Service Restriction Lifted';
      v_notif_message := left(
        format(
          'The administrative service restriction on your provider account "%s" has been lifted. You may create and publish services once all mandatory requirements are satisfied.',
          v_provider.display_name
        ),
        1000
      );
    ELSE
      v_notif_title := 'تم رفع التقييد عن إضافة ونشر الخدمات';
      v_notif_message := left(
        format(
          'تم رفع التقييد الإداري عن حسابك "%s". يمكنك الآن إضافة ونشر الخدمات عند استيفاء جميع المتطلبات الإلزامية.',
          v_provider.display_name
        ),
        1000
      );
    END IF;
  END IF;

  INSERT INTO public.notifications (
    recipient_id,
    type,
    title,
    message,
    related_entity_id,
    is_read
  ) VALUES (
    v_provider.user_id,
    'verification_updated',
    v_notif_title,
    v_notif_message,
    v_provider.id,
    false
  )
  RETURNING id INTO v_notification_id;

  RETURN jsonb_build_object(
    'provider_id', v_provider.id,
    'slug', v_provider.slug,
    'service_creation_restricted', COALESCE(p_restrict_creation, false),
    'service_publication_restricted', COALESCE(p_restrict_publication, false),
    'service_restriction_reason', CASE WHEN v_has_any_restriction THEN v_clean_reason ELSE NULL END,
    'audit_log_id', v_audit_id,
    'notification_id', v_notification_id,
    'readiness', public.evaluate_provider_readiness_internal(v_provider.id)
  );
END;
$$;


--
-- Name: admin_set_request_evidence_hold(uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_request_evidence_hold(p_request_id uuid, p_hold boolean, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_next_hold boolean := COALESCE(p_hold, false);
  v_req public.service_requests%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL
     OR NOT (public.has_admin_permission('disputes:manage') OR public.has_admin_permission('disputes:resolve')) THEN
    RAISE EXCEPTION 'FORBIDDEN: disputes:manage or disputes:resolve permission required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'REASON_REQUIRED: A documented reason (10..1000 characters) is required.';
  END IF;

  SELECT * INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_next_hold = false
     AND (
       COALESCE(v_req.has_active_dispute, false) = true
       OR EXISTS (
         SELECT 1
         FROM public.request_disputes d
         WHERE d.request_id = v_req.id
           AND (
             d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
             OR d.appeal_status = 'pending'
             OR (d.appeal_eligible_until IS NOT NULL AND d.appeal_eligible_until > v_now)
           )
       )
     ) THEN
    RAISE EXCEPTION 'ACTIVE_DISPUTE_REQUIRES_HOLD: Evidence preservation hold cannot be lifted while an unresolved dispute or active appeal window remains open.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);

  IF v_next_hold = false THEN
    UPDATE public.request_disputes
    SET preserve_evidence_hold = false
    WHERE request_id = v_req.id
      AND status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed')
      AND preserve_evidence_hold = true;
  END IF;

  UPDATE public.service_requests
  SET evidence_preservation_hold = v_next_hold
  WHERE id = v_req.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    CASE WHEN v_next_hold THEN 'enable_evidence_hold' ELSE 'lift_evidence_hold' END,
    jsonb_build_object('evidence_preservation_hold', v_req.evidence_preservation_hold),
    jsonb_build_object('evidence_preservation_hold', v_next_hold),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'evidence_preservation_hold', v_next_hold,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_set_request_trust_attribution(uuid, boolean, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_request_trust_attribution(p_request_id uuid, p_provider_attributable_failure boolean, p_exclude_from_trust_metrics boolean, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL
     OR NOT (public.has_admin_permission('trust:manage') OR public.has_admin_permission('disputes:resolve')) THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:manage or disputes:resolve permission required.';
  END IF;

  IF p_request_id IS NULL OR v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and documented reason (10+ chars) are required.';
  END IF;

  SELECT * INTO v_req FROM public.service_requests WHERE id = p_request_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;
  IF v_admin_id = v_req.customer_id OR (v_provider_user_id IS NOT NULL AND v_admin_id = v_provider_user_id) THEN
    RAISE EXCEPTION 'CONFLICT_OF_INTEREST: Cannot alter trust attribution on your own transaction.';
  END IF;

  IF COALESCE(p_provider_attributable_failure, false) = true AND v_req.status <> 'cancelled' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_attributable_failure can only be set on cancelled transactions.';
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'trust_attribution', true);

  UPDATE public.service_requests
  SET
    provider_attributable_failure = COALESCE(p_provider_attributable_failure, false),
    exclude_from_trust_metrics = COALESCE(p_exclude_from_trust_metrics, false)
  WHERE id = v_req.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'service_request',
    v_req.id::text,
    'set_request_trust_attribution',
    jsonb_build_object(
      'provider_attributable_failure', v_req.provider_attributable_failure,
      'exclude_from_trust_metrics', v_req.exclude_from_trust_metrics
    ),
    jsonb_build_object(
      'provider_attributable_failure', COALESCE(p_provider_attributable_failure, false),
      'exclude_from_trust_metrics', COALESCE(p_exclude_from_trust_metrics, false)
    ),
    v_clean_reason
  );

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'provider_attributable_failure', COALESCE(p_provider_attributable_failure, false),
    'exclude_from_trust_metrics', COALESCE(p_exclude_from_trust_metrics, false),
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_set_user_account_status(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_set_user_account_status(p_target_user_id uuid, p_new_status text, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_admin_name text;
  v_admin_email text;
  v_previous_status text;
  v_target_role text;
  v_target_admin_role text;
  v_target_is_admin boolean := false;
  v_target_is_super_admin boolean := false;
  v_clean_reason text;
  v_action_type text;
  v_updated_profile record;
  v_audit_row record;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('users:manage') THEN
    RAISE EXCEPTION 'Unauthorized: users:manage permission required.';
  END IF;

  IF p_new_status NOT IN ('active', 'suspended') THEN
    RAISE EXCEPTION 'Validation error: invalid account status "%".', p_new_status;
  END IF;

  IF p_target_user_id = v_admin_id AND p_new_status = 'suspended' THEN
    RAISE EXCEPTION 'Validation error: administrators cannot suspend their own account.';
  END IF;

  v_clean_reason := NULLIF(btrim(COALESCE(p_reason, '')), '');

  -- WP-09: Mandatory suspension reason (>= 10 chars) enforced at database layer
  IF p_new_status = 'suspended' THEN
    IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 10 THEN
      RAISE EXCEPTION 'REASON_REQUIRED: suspension reason of at least 10 characters is required.';
    END IF;
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Validation error: suspension reason cannot exceed 500 characters.';
  END IF;

  SELECT p.account_status, p.role::text
  INTO v_previous_status, v_target_role
  FROM public.profiles p
  WHERE p.id = p_target_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Not found: target user account does not exist.';
  END IF;

  IF v_previous_status = p_new_status THEN
    RAISE EXCEPTION 'No status change: account is already %.', p_new_status;
  END IF;

  SELECT ar.role
  INTO v_target_admin_role
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
    AND ar.is_active = true
  ORDER BY
    CASE ar.role
      WHEN 'super_admin' THEN 3
      WHEN 'admin' THEN 2
      WHEN 'support_admin' THEN 1
      ELSE 0
    END DESC
  LIMIT 1;

  v_target_is_admin := (v_target_role = 'admin' OR v_target_admin_role IS NOT NULL);
  v_target_is_super_admin := (
    v_target_admin_role = 'super_admin'
    OR (v_target_role = 'admin' AND v_target_admin_role IS NULL)
  );

  IF v_target_is_admin AND NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'Forbidden: only super administrators may modify the status of an administrator account.';
  END IF;

  IF p_new_status = 'suspended' AND v_target_is_admin THEN
    IF v_target_is_super_admin
       AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'Validation error: cannot suspend the last active super administrator.';
    END IF;

    IF app_private.count_active_admins(p_target_user_id) = 0 THEN
      RAISE EXCEPTION 'Validation error: cannot suspend the last active administrator.';
    END IF;
  END IF;

  IF p_new_status = 'suspended' AND NOT (public.is_super_admin() OR public.has_admin_permission('trust:approve')) THEN
    IF EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp ON pp.id = sr.provider_id
      WHERE sr.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
        AND (sr.customer_id = p_target_user_id OR pp.user_id = p_target_user_id)
    ) THEN
      RAISE EXCEPTION 'ACTIVE_TRANSACTIONS_REQUIRE_TRUST_APPROVE: Accounts with active in-flight transactions require super_admin or trust:approve authorization to suspend so counterparty obligations are protected.';
    END IF;
  END IF;

  v_action_type := CASE
    WHEN p_new_status = 'suspended' THEN 'suspend_user'
    ELSE 'reactivate_user'
  END;

  UPDATE public.profiles
  SET
    account_status = p_new_status,
    is_active = (p_new_status = 'active'),
    suspended_at = CASE WHEN p_new_status = 'suspended' THEN timezone('utc', now()) ELSE NULL END,
    suspended_by = CASE WHEN p_new_status = 'suspended' THEN v_admin_id ELSE NULL END,
    suspension_reason = CASE WHEN p_new_status = 'suspended' THEN v_clean_reason ELSE NULL END
  WHERE id = p_target_user_id
  RETURNING id, account_status, is_active, suspended_at, suspension_reason
  INTO v_updated_profile;

  IF p_new_status = 'suspended' THEN
    PERFORM public.revoke_user_auth_sessions(p_target_user_id);
  END IF;

  INSERT INTO public.admin_audit_logs (
    admin_id,
    target_user_id,
    action_type,
    previous_status,
    new_status,
    reason
  ) VALUES (
    v_admin_id,
    p_target_user_id,
    v_action_type,
    v_previous_status,
    p_new_status,
    v_clean_reason
  )
  RETURNING id, admin_id, target_user_id, action_type, previous_status, new_status, reason, created_at
  INTO v_audit_row;

  SELECT p.full_name, COALESCE(p.email, au.email)
  INTO v_admin_name, v_admin_email
  FROM public.profiles p
  LEFT JOIN public.users au ON au.id = p.id
  WHERE p.id = v_admin_id;

  RETURN jsonb_build_object(
    'target_user_id', v_updated_profile.id,
    'account_status', v_updated_profile.account_status,
    'is_active', v_updated_profile.is_active,
    'suspended_at', v_updated_profile.suspended_at,
    'suspension_reason', v_updated_profile.suspension_reason,
    'audit_log', jsonb_build_object(
      'id', v_audit_row.id,
      'admin_id', v_audit_row.admin_id,
      'admin_name', v_admin_name,
      'admin_email', v_admin_email,
      'target_user_id', v_audit_row.target_user_id,
      'action_type', v_audit_row.action_type,
      'previous_status', v_audit_row.previous_status,
      'new_status', v_audit_row.new_status,
      'reason', v_audit_row.reason,
      'created_at', v_audit_row.created_at
    )
  );
END;
$$;


--
-- Name: admin_swap_category_order(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_swap_category_order(p_first_category_id uuid, p_second_category_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_first public.categories%ROWTYPE;
  v_second public.categories%ROWTYPE;
  v_first_new_order integer;
  v_second_new_order integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('categories:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: categories:manage permission required.';
  END IF;

  IF p_first_category_id IS NULL
     OR p_second_category_id IS NULL
     OR p_first_category_id = p_second_category_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: two distinct category IDs are required.';
  END IF;

  PERFORM id
  FROM public.categories
  WHERE id IN (p_first_category_id, p_second_category_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_first FROM public.categories WHERE id = p_first_category_id;
  SELECT * INTO v_second FROM public.categories WHERE id = p_second_category_id;

  IF v_first.id IS NULL OR v_second.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: one or both categories do not exist.';
  END IF;

  IF v_first.sort_order = v_second.sort_order THEN
    v_first_new_order := LEAST(v_first.sort_order + 1, 9999);
    v_second_new_order := GREATEST(v_second.sort_order - 1, 0);
    IF v_first_new_order = v_second_new_order THEN
      v_first_new_order := 1;
      v_second_new_order := 0;
    END IF;
  ELSE
    v_first_new_order := v_second.sort_order;
    v_second_new_order := v_first.sort_order;
  END IF;

  PERFORM set_config('app.skip_category_row_audit', 'true', true);

  UPDATE public.categories
  SET sort_order = v_first_new_order
  WHERE id = v_first.id;

  UPDATE public.categories
  SET sort_order = v_second_new_order
  WHERE id = v_second.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'category',
    v_first.id::text,
    'reorder_category',
    jsonb_build_object(
      'first_category_id', v_first.id,
      'first_sort_order', v_first.sort_order,
      'second_category_id', v_second.id,
      'second_sort_order', v_second.sort_order
    ),
    jsonb_build_object(
      'first_category_id', v_first.id,
      'first_sort_order', v_first_new_order,
      'second_category_id', v_second.id,
      'second_sort_order', v_second_new_order
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'first_category_id', v_first.id,
    'first_slug', v_first.slug,
    'first_sort_order', v_first_new_order,
    'second_category_id', v_second.id,
    'second_slug', v_second.slug,
    'second_sort_order', v_second_new_order
  );
END;
$$;


--
-- Name: admin_swap_location_order(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_swap_location_order(p_first_location_id uuid, p_second_location_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_first public.locations%ROWTYPE;
  v_second public.locations%ROWTYPE;
  v_first_new_order integer;
  v_second_new_order integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('locations:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: locations:manage permission required.';
  END IF;

  IF p_first_location_id IS NULL
     OR p_second_location_id IS NULL
     OR p_first_location_id = p_second_location_id THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: two distinct location IDs are required.';
  END IF;

  PERFORM id
  FROM public.locations
  WHERE id IN (p_first_location_id, p_second_location_id)
  ORDER BY id
  FOR UPDATE;

  SELECT * INTO v_first FROM public.locations WHERE id = p_first_location_id;
  SELECT * INTO v_second FROM public.locations WHERE id = p_second_location_id;

  IF v_first.id IS NULL OR v_second.id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: one or both locations do not exist.';
  END IF;

  IF v_first.sort_order = v_second.sort_order THEN
    v_first_new_order := LEAST(v_first.sort_order + 1, 9999);
    v_second_new_order := GREATEST(v_second.sort_order - 1, 0);
    IF v_first_new_order = v_second_new_order THEN
      v_first_new_order := 1;
      v_second_new_order := 0;
    END IF;
  ELSE
    v_first_new_order := v_second.sort_order;
    v_second_new_order := v_first.sort_order;
  END IF;

  PERFORM set_config('app.skip_location_row_audit', 'true', true);

  UPDATE public.locations SET sort_order = v_first_new_order WHERE id = v_first.id;
  UPDATE public.locations SET sort_order = v_second_new_order WHERE id = v_second.id;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'location',
    v_first.id::text,
    'reorder_location',
    jsonb_build_object(
      'first_location_id', v_first.id,
      'first_sort_order', v_first.sort_order,
      'second_location_id', v_second.id,
      'second_sort_order', v_second.sort_order
    ),
    jsonb_build_object(
      'first_location_id', v_first.id,
      'first_sort_order', v_first_new_order,
      'second_location_id', v_second.id,
      'second_sort_order', v_second_new_order
    ),
    NULL
  );

  RETURN jsonb_build_object(
    'first_location_id', v_first.id,
    'first_sort_order', v_first_new_order,
    'second_location_id', v_second.id,
    'second_sort_order', v_second_new_order
  );
END;
$$;


--
-- Name: admin_unhide_review(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_unhide_review(p_review_id uuid, p_reason text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_review public.reviews%ROWTYPE;
  v_provider_slug text;
  v_avg_rating numeric := 0;
  v_visible_count integer := 0;
  v_audit_id uuid;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('reviews:manage') THEN
    RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required.';
  END IF;

  IF p_review_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: review_id is required.';
  END IF;

  IF v_clean_reason IS NOT NULL AND char_length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: reason cannot exceed 500 characters.';
  END IF;

  SELECT *
  INTO v_review
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: review does not exist.';
  END IF;

  IF v_review.is_visible = true THEN
    RAISE EXCEPTION 'ALREADY_VISIBLE: review is already visible.';
  END IF;

  UPDATE public.reviews
  SET
    is_visible = true,
    moderated_by = v_admin_id,
    moderated_at = v_now,
    moderation_reason = v_clean_reason
  WHERE id = v_review.id;

  v_audit_id := app_private.record_admin_activity(
    v_admin_id,
    'review',
    v_review.id::text,
    'unhide_review',
    jsonb_build_object(
      'is_visible', v_review.is_visible,
      'moderated_by', v_review.moderated_by,
      'moderated_at', v_review.moderated_at,
      'moderation_reason', v_review.moderation_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    jsonb_build_object(
      'is_visible', true,
      'moderated_by', v_admin_id,
      'moderated_at', v_now,
      'moderation_reason', v_clean_reason,
      'provider_id', v_review.provider_id,
      'customer_id', v_review.customer_id,
      'rating', v_review.rating
    ),
    v_clean_reason
  );

  SELECT pp.slug INTO v_provider_slug
  FROM public.provider_profiles pp
  WHERE pp.id = v_review.provider_id;

  SELECT
    COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0),
    count(*)::integer
  INTO v_avg_rating, v_visible_count
  FROM public.reviews r
  WHERE r.provider_id = v_review.provider_id
    AND r.is_visible = true;

  RETURN jsonb_build_object(
    'review_id', v_review.id,
    'provider_id', v_review.provider_id,
    'provider_slug', v_provider_slug,
    'service_request_id', v_review.service_request_id,
    'is_visible', true,
    'moderated_by', v_admin_id,
    'moderated_at', v_now,
    'moderation_reason', v_clean_reason,
    'provider_average_rating', v_avg_rating,
    'provider_visible_reviews_count', v_visible_count,
    'audit_log_id', v_audit_id
  );
END;
$$;


--
-- Name: admin_update_admin_role(uuid, text, text[], text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_admin_role(p_target_user_id uuid, p_role text, p_permissions text[] DEFAULT ARRAY[]::text[], p_notes text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_clean_role text := lower(btrim(COALESCE(p_role, '')));
  v_clean_notes text := NULLIF(btrim(COALESCE(p_notes, '')), '');
  v_normalized_perms text[];
  v_profile record;
  v_existing public.admin_roles%ROWTYPE;
  v_has_existing boolean := false;
  v_was_active_super boolean := false;
  v_saved public.admin_roles%ROWTYPE;
  v_prev_snapshot jsonb;
BEGIN
  IF v_admin_id IS NULL OR NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: super_admin privileges required.';
  END IF;

  IF p_target_user_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: target_user_id is required.';
  END IF;

  IF p_target_user_id = v_admin_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot modify their own administrative role.';
  END IF;

  IF v_clean_role NOT IN ('super_admin', 'admin', 'support_admin') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid administrative role "%".', v_clean_role;
  END IF;

  IF v_clean_notes IS NOT NULL AND char_length(v_clean_notes) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: assignment notes cannot exceed 500 characters.';
  END IF;

  v_normalized_perms := app_private.normalize_admin_permissions(v_clean_role, p_permissions);

  SELECT
    p.id,
    p.full_name,
    COALESCE(p.email, au.email) AS email,
    p.role::text AS profile_role,
    p.is_active,
    p.account_status
  INTO v_profile
  FROM public.profiles p
  LEFT JOIN public.users au ON au.id = p.id
  WHERE p.id = p_target_user_id
  FOR UPDATE OF p;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'USER_NOT_FOUND: target user does not exist.';
  END IF;

  SELECT *
  INTO v_existing
  FROM public.admin_roles ar
  WHERE ar.user_id = p_target_user_id
  FOR UPDATE;

  v_has_existing := FOUND;

  IF NOT v_has_existing AND v_profile.profile_role <> 'admin' THEN
    RAISE EXCEPTION 'NOT_FOUND: target user has no administrative role assignment.';
  END IF;

  v_was_active_super := (
    (v_has_existing AND v_existing.is_active = true AND v_existing.role = 'super_admin')
    OR (
      NOT v_has_existing
      AND v_profile.profile_role = 'admin'
      AND v_profile.is_active = true
      AND v_profile.account_status = 'active'
    )
  );

  IF v_was_active_super
     AND v_clean_role <> 'super_admin'
     AND app_private.count_active_super_admins(p_target_user_id) = 0 THEN
    RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote the last active super administrator.';
  END IF;

  IF v_has_existing THEN
    v_prev_snapshot := jsonb_build_object(
      'id', v_existing.id,
      'user_id', v_existing.user_id,
      'role', v_existing.role,
      'permissions', v_existing.permissions,
      'is_active', v_existing.is_active,
      'notes', v_existing.notes
    );

    UPDATE public.admin_roles
    SET
      role = v_clean_role,
      permissions = v_normalized_perms,
      notes = v_clean_notes,
      assigned_by = v_admin_id
    WHERE id = v_existing.id
    RETURNING * INTO v_saved;
  ELSE
    -- Materialize legacy profile admin into explicit `public.admin_roles` row
    v_prev_snapshot := jsonb_build_object(
      'user_id', p_target_user_id,
      'role', 'admin',
      'permissions', ARRAY['all']::text[],
      'is_active', (v_profile.is_active = true AND v_profile.account_status = 'active'),
      'is_legacy_profile_admin', true
    );

    INSERT INTO public.admin_roles (
      user_id,
      role,
      permissions,
      is_active,
      notes,
      assigned_by
    ) VALUES (
      p_target_user_id,
      v_clean_role,
      v_normalized_perms,
      (v_profile.is_active = true AND v_profile.account_status = 'active'),
      v_clean_notes,
      v_admin_id
    )
    RETURNING * INTO v_saved;
  END IF;

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'admin_role',
    p_target_user_id::text,
    'update_admin_role',
    v_prev_snapshot,
    jsonb_build_object(
      'id', v_saved.id,
      'user_id', v_saved.user_id,
      'target_email', v_profile.email,
      'target_name', v_profile.full_name,
      'role', v_saved.role,
      'permissions', v_saved.permissions,
      'is_active', v_saved.is_active,
      'notes', v_saved.notes
    ),
    v_clean_notes
  );

  RETURN jsonb_build_object(
    'id', v_saved.id,
    'user_id', v_saved.user_id,
    'role', v_saved.role,
    'permissions', v_saved.permissions,
    'is_active', v_saved.is_active,
    'notes', v_saved.notes,
    'assigned_by', v_saved.assigned_by,
    'created_at', v_saved.created_at,
    'updated_at', v_saved.updated_at
  );
END;
$$;


--
-- Name: admin_update_trust_enforcement_policy(integer, integer, integer, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.admin_update_trust_enforcement_policy(p_min_sample_size integer, p_success_rate_window_days integer, p_appeal_window_days integer, p_thresholds jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_existing jsonb;
  v_next_version integer;
  v_next_value jsonb;
  v_normal_max integer;
  v_warning_max integer;
  v_targeted_max integer;
  v_tx_max integer;
  v_susp_max integer;
  v_elevated_min integer;
BEGIN
  IF v_admin_id IS NULL OR NOT public.has_admin_permission('trust:approve') THEN
    RAISE EXCEPTION 'FORBIDDEN: trust:approve permission required.';
  END IF;

  IF p_min_sample_size IS NULL OR p_min_sample_size < 3 OR p_min_sample_size > 100 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: min_sample_size must be between 3 and 100.';
  END IF;

  IF p_success_rate_window_days IS NOT NULL AND (p_success_rate_window_days < 30 OR p_success_rate_window_days > 1825) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: success_rate_window_days must be null or between 30 and 1825.';
  END IF;

  IF p_appeal_window_days IS NULL OR p_appeal_window_days < 3 OR p_appeal_window_days > 60 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: appeal_window_days must be between 3 and 60.';
  END IF;

  v_normal_max := (p_thresholds->>'normal_max')::integer;
  v_warning_max := (p_thresholds->>'warning_max')::integer;
  v_targeted_max := (p_thresholds->>'targeted_restriction_max')::integer;
  v_tx_max := (p_thresholds->>'transaction_restriction_max')::integer;
  v_susp_max := (p_thresholds->>'temporary_suspension_max')::integer;
  v_elevated_min := (p_thresholds->>'elevated_review_min')::integer;

  IF v_normal_max IS NULL OR v_warning_max IS NULL OR v_targeted_max IS NULL
     OR v_tx_max IS NULL OR v_susp_max IS NULL OR v_elevated_min IS NULL
     OR NOT (
       v_normal_max >= 0
       AND v_normal_max < v_warning_max
       AND v_warning_max < v_targeted_max
       AND v_targeted_max < v_tx_max
       AND v_tx_max < v_susp_max
       AND v_susp_max < v_elevated_min
     ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: thresholds must be strictly increasing positive bounds.';
  END IF;

  SELECT value INTO v_existing
  FROM public.platform_settings
  WHERE key = 'trust_enforcement_policy'
  FOR UPDATE;

  v_existing := COALESCE(v_existing, public.get_trust_enforcement_policy());
  v_next_version := COALESCE((v_existing->>'policy_version')::integer, 1) + 1;

  v_next_value := v_existing || jsonb_build_object(
    'policy_version', v_next_version,
    'min_sample_size', p_min_sample_size,
    'success_rate_window_days', p_success_rate_window_days,
    'appeal_window_days', p_appeal_window_days,
    'thresholds', jsonb_build_object(
      'normal_max', v_normal_max,
      'warning_max', v_warning_max,
      'targeted_restriction_max', v_targeted_max,
      'transaction_restriction_max', v_tx_max,
      'temporary_suspension_max', v_susp_max,
      'elevated_review_min', v_elevated_min
    )
  );

  PERFORM set_config('app.wp06_rpc_context', 'update_trust_policy', true);

  INSERT INTO public.platform_settings (key, value, description, updated_by)
  VALUES (
    'trust_enforcement_policy',
    v_next_value,
    'WP06 versioned trust metrics, misconduct points catalog, progressive enforcement thresholds, and expiration windows.',
    v_admin_id
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value,
      updated_by = EXCLUDED.updated_by,
      updated_at = timezone('utc', now());

  PERFORM set_config('app.wp06_rpc_context', '', true);

  PERFORM app_private.record_admin_activity(
    v_admin_id,
    'platform_setting',
    'trust_enforcement_policy',
    'update_trust_policy',
    v_existing,
    v_next_value,
    'Updated trust enforcement policy to version ' || v_next_version::text
  );

  RETURN v_next_value;
END;
$$;


--
-- Name: approve_request_financial_agreement(uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.approve_request_financial_agreement(p_request_id uuid, p_expected_version integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_provider_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_expected_version IS NULL OR p_expected_version < 1 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid request_id and expected_version are required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer who owns this request can approve the financial agreement.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Financial agreement can only be approved on accepted or active legacy requests.';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Financial agreement is already approved.';
  END IF;

  IF v_req.agreement_status <> 'proposed' THEN
    RAISE EXCEPTION 'AGREEMENT_NOT_PROPOSED: Provider must propose financial terms before customer approval.';
  END IF;

  IF v_req.agreement_version IS DISTINCT FROM p_expected_version THEN
    RAISE EXCEPTION 'AGREEMENT_VERSION_MISMATCH: Agreement terms were updated. Please review the latest proposal before approving.';
  END IF;

  IF NOT (
    (v_req.payment_timing = 'free_service' AND v_req.agreement_is_free = true AND v_req.agreed_amount = 0)
    OR (v_req.agreement_is_free = false AND v_req.agreed_amount IS NOT NULL AND v_req.agreed_amount > 0)
  ) THEN
    RAISE EXCEPTION 'INVALID_AGREEMENT_STATE: Agreement amount is missing or invalid.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'approve_agreement', true);

  UPDATE public.service_requests
  SET
    agreement_status = 'approved',
    agreement_approved_at = timezone('utc', now()),
    agreement_approved_by = v_uid
  WHERE id = v_req.id;

  -- Notify provider
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NOT NULL THEN
    SELECT COALESCE(p.preferred_locale, 'ar') INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_provider_user_id;

    SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
    INTO v_service_title_ar, v_service_title_en
    FROM public.services s
    WHERE s.id = v_req.service_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_provider_user_id,
      'agreement_approved',
      CASE
        WHEN v_provider_locale = 'en' THEN 'Customer approved the financial agreement'
        ELSE 'وافق العميل على الاتفاق المالي'
      END,
      left(
        CASE
          WHEN v_provider_locale = 'en' THEN format(
            'The customer approved the financial agreement for "%s". Terms are now locked.',
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'وافق العميل على الاتفاق المالي لخدمة "%s" وأصبحت الشروط مثبتة.',
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  RETURN public.compute_request_payment_gate(v_req.id);
END;
$$;


--
-- Name: assign_dispute_case_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_dispute_case_number() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.case_number IS NULL OR btrim(NEW.case_number) = '' THEN
    NEW.case_number := 'DSP-' || to_char(timezone('utc', now()), 'YYYY') || '-' || lpad(nextval('public.dispute_case_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: assign_safety_report_case_number(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_safety_report_case_number() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.case_number IS NULL OR btrim(NEW.case_number) = '' THEN
    NEW.case_number := 'RPT-' || to_char(timezone('utc', now()), 'YYYY') || '-' || lpad(nextval('public.safety_report_number_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: assign_trust_violation_code(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_trust_violation_code() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.case_code IS NULL OR btrim(NEW.case_code) = '' THEN
    NEW.case_code := CASE WHEN NEW.entry_kind = 'reversal' THEN 'REV-' ELSE 'VIO-' END
      || to_char(timezone('utc', now()), 'YYYY')
      || '-'
      || lpad(nextval('public.trust_violation_code_seq')::text, 6, '0');
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: attach_dispute_evidence(uuid, text, text, text, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.attach_dispute_evidence(p_dispute_id uuid, p_storage_path text, p_file_name text, p_mime_type text, p_file_size integer, p_description text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_path text := btrim(COALESCE(p_storage_path, ''));
  v_clean_name text := left(regexp_replace(btrim(COALESCE(p_file_name, 'evidence')), '[\x00-\x1f"\\/]+', '_', 'g'), 255);
  v_clean_mime text := lower(btrim(COALESCE(p_mime_type, '')));
  v_clean_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_max_files integer := COALESCE((v_policy->>'max_evidence_files_per_case')::integer, 10);
  v_max_bytes integer := COALESCE((v_policy->>'max_evidence_file_bytes')::integer, 10485760);
  v_existing_count integer := 0;
  v_obj_size integer;
  v_obj_mime text;
  v_evidence_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF v_clean_path = '' OR v_clean_path LIKE '%..%' OR v_clean_path LIKE '/%' OR v_clean_path LIKE '%\%' THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage path is invalid.';
  END IF;

  IF v_clean_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain') THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Unsupported evidence file type.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Evidence can only be attached to active or appealed dispute cases.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
  ELSIF public.has_admin_permission('disputes:manage') THEN
    v_actor_role := 'admin';
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: You are not authorized to attach evidence to this case.';
  END IF;

  IF v_clean_path NOT LIKE (v_dispute.id::text || '/' || v_uid::text || '/%') THEN
    RAISE EXCEPTION 'INVALID_EVIDENCE_PATH: Storage object must belong to this dispute case and uploader.';
  END IF;

  SELECT count(*) INTO v_existing_count
  FROM public.dispute_case_evidence
  WHERE dispute_id = v_dispute.id;

  IF v_existing_count >= v_max_files THEN
    RAISE EXCEPTION 'EVIDENCE_LIMIT_REACHED: Maximum evidence files reached for this case.';
  END IF;

  SELECT
    CASE WHEN COALESCE(o.metadata->>'size', '') ~ '^[0-9]+$' THEN (o.metadata->>'size')::integer ELSE 0 END,
    lower(btrim(COALESCE(o.metadata->>'mimetype', '')))
  INTO v_obj_size, v_obj_mime
  FROM app_private.file_inventory o
  WHERE o.bucket_id = 'dispute-evidence'
    AND o.name = v_clean_path;

  IF NOT FOUND OR v_obj_size IS NULL OR v_obj_size <= 0 THEN
    RAISE EXCEPTION 'EVIDENCE_OBJECT_MISSING: Uploaded evidence file could not be verified in private storage.';
  END IF;

  IF v_obj_size > v_max_bytes THEN
    RAISE EXCEPTION 'EVIDENCE_FILE_TOO_LARGE: Evidence file exceeds maximum allowed size.';
  END IF;

  IF v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf', 'text/plain')
     OR v_obj_mime <> v_clean_mime THEN
    RAISE EXCEPTION 'UNSUPPORTED_EVIDENCE_MIME: Verified storage MIME type does not match allowed type.';
  END IF;

  INSERT INTO public.dispute_case_evidence (
    dispute_id,
    request_id,
    uploaded_by,
    uploader_role,
    storage_path,
    file_name,
    mime_type,
    file_size,
    description,
    visibility
  ) VALUES (
    v_dispute.id,
    v_req.id,
    v_uid,
    v_actor_role,
    v_clean_path,
    v_clean_name,
    v_obj_mime,
    v_obj_size,
    left(v_clean_desc, 500),
    'participants_and_admins'
  ) RETURNING id INTO v_evidence_id;

  RETURN jsonb_build_object(
    'evidence_id', v_evidence_id,
    'dispute_id', v_dispute.id,
    'file_size', v_obj_size
  );
END;
$_$;


--
-- Name: can_manage_platform_settings(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_manage_platform_settings() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.has_admin_permission('settings:manage');
$$;


--
-- Name: can_read_admin_payments(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_read_admin_payments() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    public.has_admin_permission('payments:read')
    OR public.can_read_admin_requests();
$$;


--
-- Name: can_read_admin_providers(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_read_admin_providers() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    public.has_admin_permission('providers:read')
    OR public.has_admin_permission('providers:verify')
    OR public.has_admin_permission('providers:manage');
$$;


--
-- Name: can_read_admin_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_read_admin_requests() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    public.has_admin_permission('requests:read')
    OR public.has_admin_permission('requests:manage');
$$;


--
-- Name: can_read_admin_reviews(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_read_admin_reviews() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    public.has_admin_permission('reviews:read')
    OR public.has_admin_permission('reviews:manage');
$$;


--
-- Name: can_read_admin_services(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.can_read_admin_services() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    public.has_admin_permission('services:read')
    OR public.has_admin_permission('services:manage');
$$;


--
-- Name: cancel_expired_pending_service_requests(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.cancel_expired_pending_service_requests(p_batch_limit integer DEFAULT 200) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_effective_limit integer;
  v_expiration_days integer;
  v_auto_cancel_enabled boolean;
  v_now timestamptz := timezone('utc', now());
  v_cutoff timestamptz;
  v_cancelled_count integer := 0;
  v_cancelled_ids uuid[] := ARRAY[]::uuid[];
  v_has_more boolean := false;
BEGIN
  IF app_private.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'Unauthorized: automatic request cancellation may only be invoked by scheduled server jobs.';
  END IF;

  IF NOT pg_try_advisory_xact_lock(hashtext('dalilak_auto_cancel_expired_requests')) THEN
    RAISE EXCEPTION 'EXECUTION_IN_PROGRESS: another auto-cancellation job is currently executing.';
  END IF;

  v_effective_limit := LEAST(GREATEST(COALESCE(p_batch_limit, 200), 1), 1000);
  v_expiration_days := public.get_request_auto_cancel_days();
  v_auto_cancel_enabled := public.is_request_auto_cancel_enabled();
  v_cutoff := v_now - make_interval(days => v_expiration_days);

  IF NOT v_auto_cancel_enabled THEN
    RETURN jsonb_build_object(
      'cancelled_count', 0,
      'cancelled_request_ids', '[]'::jsonb,
      'expiration_days', v_expiration_days,
      'cutoff_at', v_cutoff,
      'batch_limit', v_effective_limit,
      'has_more', false,
      'skipped_disabled', true,
      'executed_at', v_now
    );
  END IF;

  PERFORM set_config('app.request_auto_cancel_active', 'true', true);
  PERFORM set_config('app.request_auto_cancel_days', v_expiration_days::text, true);

  WITH eligible AS (
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status = 'pending'
      AND sr.created_at <= v_cutoff
    ORDER BY sr.created_at ASC
    LIMIT v_effective_limit
    FOR UPDATE SKIP LOCKED
  ),
  cancelled AS (
    UPDATE public.service_requests sr
    SET status = 'cancelled', updated_at = v_now
    FROM eligible e
    WHERE sr.id = e.id AND sr.status = 'pending'
    RETURNING sr.id
  )
  SELECT count(*)::integer, COALESCE(array_agg(id), ARRAY[]::uuid[])
  INTO v_cancelled_count, v_cancelled_ids
  FROM cancelled;

  SELECT EXISTS (
    SELECT 1 FROM public.service_requests sr
    WHERE sr.status = 'pending' AND sr.created_at <= v_cutoff
  ) INTO v_has_more;

  INSERT INTO public.platform_settings (key, value, description)
  VALUES (
    'request_auto_cancel_last_run',
    jsonb_build_object(
      'last_run_at', v_now,
      'last_cancelled_count', v_cancelled_count,
      'triggered_by', NULL,
      'triggered_by_name', 'cron',
      'trigger_source', 'cron'
    ),
    'Latest recorded automatic or manual execution metadata for expired pending service request cancellation.'
  )
  ON CONFLICT (key) DO UPDATE
  SET value = EXCLUDED.value, updated_by = NULL;

  RETURN jsonb_build_object(
    'cancelled_count', v_cancelled_count,
    'cancelled_request_ids', to_jsonb(v_cancelled_ids),
    'expiration_days', v_expiration_days,
    'cutoff_at', v_cutoff,
    'batch_limit', v_effective_limit,
    'has_more', v_has_more,
    'executed_at', v_now
  );
END;
$$;


--
-- Name: check_review_eligibility(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_review_eligibility() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider_user_id uuid;
  v_req record;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
       OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
       OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id THEN
      RAISE EXCEPTION 'Review ownership and linked service_request_id cannot be modified.';
    END IF;
  END IF;

  SELECT user_id INTO v_provider_user_id
  FROM public.provider_profiles
  WHERE id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to review their own profile';
  END IF;

  IF NEW.service_request_id IS NULL THEN
    RAISE EXCEPTION 'A completed service_request_id is required to submit a review.';
  END IF;

  SELECT id, customer_id, provider_id, status
  INTO v_req
  FROM public.service_requests
  WHERE id = NEW.service_request_id;

  IF v_req.id IS NULL THEN
    RAISE EXCEPTION 'Linked service request does not exist.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM NEW.customer_id
     OR v_req.provider_id IS DISTINCT FROM NEW.provider_id THEN
    RAISE EXCEPTION 'Review customer and provider must match the linked service request.';
  END IF;

  IF v_req.status <> 'completed' THEN
    RAISE EXCEPTION 'Reviews are permitted only after the service request is completed.';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: check_service_request_eligibility(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_service_request_eligibility() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider_user_id uuid;
  v_customer_active boolean := false;
  v_provider_active boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT (p.is_active = true AND p.account_status = 'active')
    INTO v_customer_active
    FROM public.profiles p
    WHERE p.id = NEW.customer_id;

    IF NOT COALESCE(v_customer_active, false) THEN
      RAISE EXCEPTION 'Suspended or deactivated accounts cannot create service requests';
    END IF;
  END IF;

  SELECT
    pp.user_id,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_provider_user_id, v_provider_active
  FROM public.provider_profiles pp
  JOIN public.profiles p ON p.id = pp.user_id
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NOT NULL AND v_provider_user_id = NEW.customer_id THEN
    RAISE EXCEPTION 'Providers are not permitted to submit service requests to themselves';
  END IF;

  IF TG_OP = 'INSERT' AND NOT COALESCE(v_provider_active, false) THEN
    RAISE EXCEPTION 'Cannot submit service requests to a suspended provider account';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: claim_identity_screening_jobs(text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_identity_screening_jobs(p_worker_id text, p_batch_size integer DEFAULT 5, p_stale_lock_minutes integer DEFAULT 10) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_batch_size, 5), 20));
  v_stale_cutoff timestamptz := v_now - make_interval(mins => GREATEST(2, COALESCE(p_stale_lock_minutes, 10)));
  v_worker text := left(COALESCE(NULLIF(btrim(p_worker_id), ''), 'worker'), 80);
  v_claimed jsonb := '[]'::jsonb;
BEGIN
  -- Reclaim crashed/stale processing locks within max_attempts
  UPDATE public.provider_identity_screening_jobs
  SET
    status = CASE WHEN attempt_count >= max_attempts THEN 'manual_fallback' ELSE 'queued' END,
    locked_at = NULL,
    locked_by = NULL,
    next_run_at = v_now,
    last_error_code = COALESCE(last_error_code, 'STALE_LOCK_RECOVERED')
  WHERE status = 'processing'
    AND locked_at < v_stale_cutoff;

  WITH candidates AS (
    SELECT j.id
    FROM public.provider_identity_screening_jobs j
    WHERE j.status = 'queued'
      AND j.next_run_at <= v_now
      AND j.attempt_count < j.max_attempts
    ORDER BY j.next_run_at ASC, j.created_at ASC
    LIMIT v_limit
    FOR UPDATE SKIP LOCKED
  ),
  updated AS (
    UPDATE public.provider_identity_screening_jobs j
    SET
      status = 'processing',
      attempt_count = j.attempt_count + 1,
      locked_at = v_now,
      locked_by = v_worker,
      started_at = COALESCE(j.started_at, v_now)
    FROM candidates c
    WHERE j.id = c.id
    RETURNING j.*
  )
  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'job_id', u.id,
        'submission_id', u.submission_id,
        'provider_id', u.provider_id,
        'attempt_count', u.attempt_count,
        'max_attempts', u.max_attempts,
        'idempotency_key', u.idempotency_key
      )
    ),
    '[]'::jsonb
  )
  INTO v_claimed
  FROM updated u;

  RETURN v_claimed;
END;
$$;


--
-- Name: complete_identity_screening_job(uuid, text, text, jsonb, text, text, text, text, numeric, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.complete_identity_screening_job(p_job_id uuid, p_outcome text, p_screening_mode text, p_report jsonb DEFAULT NULL::jsonb, p_review_queue text DEFAULT 'detailed_review'::text, p_review_priority text DEFAULT 'normal'::text, p_model text DEFAULT NULL::text, p_screening_version text DEFAULT NULL::text, p_estimated_cost_usd numeric DEFAULT 0, p_error_code text DEFAULT NULL::text, p_error_message text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_job public.provider_identity_screening_jobs%ROWTYPE;
  v_sub public.provider_identity_submissions%ROWTYPE;
  v_outcome text := lower(btrim(COALESCE(p_outcome, '')));
  v_mode text := CASE WHEN p_screening_mode = 'external_ai_vision' THEN 'external_ai_vision' ELSE 'local_only' END;
  v_queue text := CASE
    WHEN p_review_queue IN ('ready_quick_review', 'detailed_review', 'resubmission_suggested', 'technical_failure')
      THEN p_review_queue
    ELSE 'detailed_review'
  END;
  v_priority text := CASE
    WHEN p_review_priority IN ('low', 'normal', 'high', 'urgent')
      THEN p_review_priority
    ELSE 'normal'
  END;
  v_should_retry boolean := false;
  v_next_job_status text;
  v_next_sub_status text;
  v_next_screening_status text;
  v_audit_action text;
BEGIN
  SELECT * INTO v_job
  FROM public.provider_identity_screening_jobs
  WHERE id = p_job_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: screening job not found.';
  END IF;

  SELECT * INTO v_sub
  FROM public.provider_identity_submissions
  WHERE id = v_job.submission_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: submission not found.';
  END IF;

  -- Never overwrite a human reviewer's final decision!
  IF v_sub.status IN ('approved', 'rejected', 'resubmission_required') THEN
    UPDATE public.provider_identity_screening_jobs
    SET status = 'completed', locked_at = NULL, locked_by = NULL, completed_at = v_now
    WHERE id = v_job.id;

    RETURN jsonb_build_object('skipped_finalized', true, 'submission_id', v_sub.id);
  END IF;

  IF v_outcome = 'completed' THEN
    v_next_job_status := 'completed';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'completed';
    v_audit_action := 'screening_completed';
  ELSIF v_outcome = 'retryable_error' AND v_job.attempt_count < v_job.max_attempts THEN
    v_should_retry := true;
    v_next_job_status := 'queued';
    v_next_sub_status := v_sub.status;
    v_next_screening_status := 'pending';
    v_audit_action := 'screening_failed';
  ELSIF v_outcome = 'skipped_budget' THEN
    v_next_job_status := 'skipped_budget';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'skipped';
    v_queue := 'detailed_review';
    v_audit_action := 'screening_failed';
  ELSE
    -- Permanent technical failure -> ALWAYS falls back to manual human review, NEVER auto-rejects!
    v_next_job_status := 'manual_fallback';
    v_next_sub_status := CASE WHEN v_sub.status = 'under_review' THEN 'under_review' ELSE 'screening_completed' END;
    v_next_screening_status := 'failed';
    v_queue := 'technical_failure';
    v_audit_action := 'screening_failed';
  END IF;

  UPDATE public.provider_identity_screening_jobs
  SET
    status = v_next_job_status,
    screening_mode = v_mode,
    locked_at = NULL,
    locked_by = NULL,
    next_run_at = CASE
      WHEN v_should_retry THEN v_now + make_interval(mins => GREATEST(2, v_job.attempt_count * 3))
      ELSE next_run_at
    END,
    completed_at = CASE WHEN v_should_retry THEN NULL ELSE v_now END,
    last_error_code = left(NULLIF(btrim(COALESCE(p_error_code, '')), ''), 64),
    last_error_message = left(NULLIF(btrim(COALESCE(p_error_message, '')), ''), 280),
    estimated_cost_usd = GREATEST(0, COALESCE(p_estimated_cost_usd, 0))
  WHERE id = v_job.id;

  IF NOT v_should_retry THEN
    UPDATE public.provider_identity_submissions
    SET
      status = v_next_sub_status,
      screening_status = v_next_screening_status,
      review_queue = v_queue,
      review_priority = v_priority,
      screening_report = COALESCE(p_report, screening_report),
      screening_model = COALESCE(left(NULLIF(btrim(COALESCE(p_model, '')), ''), 120), screening_model),
      screening_version = COALESCE(left(NULLIF(btrim(COALESCE(p_screening_version, '')), ''), 40), screening_version),
      screening_completed_at = v_now
    WHERE id = v_sub.id;

    PERFORM set_config('app.identity_rpc_context', '1', true);
    UPDATE public.provider_profiles
    SET identity_verification_status = v_next_sub_status
    WHERE id = v_sub.provider_id;
  END IF;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_sub.id,
    v_sub.provider_id,
    NULL,
    'system',
    v_audit_action,
    v_sub.status,
    v_next_sub_status,
    jsonb_build_object(
      'job_status', v_next_job_status,
      'screening_mode', v_mode,
      'review_queue', v_queue,
      'error_code', p_error_code
    )
  );

  RETURN jsonb_build_object(
    'job_id', v_job.id,
    'submission_id', v_sub.id,
    'job_status', v_next_job_status,
    'submission_status', v_next_sub_status,
    'review_queue', v_queue
  );
END;
$$;


--
-- Name: compute_request_payment_gate(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.compute_request_payment_gate(p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_confirmed_amount numeric(12, 2) := 0;
  v_pending_amount numeric(12, 2) := 0;
  v_mismatched_confirmed_count integer := 0;
  v_total_agreed numeric(12, 2) := NULL;
  v_effective_upfront numeric(12, 2) := 0;
  v_remaining_amount numeric(12, 2) := NULL;
  v_remaining_before_start numeric(12, 2) := NULL;
  v_can_start boolean := false;
  v_start_reason text := NULL;
  v_can_complete boolean := false;
  v_complete_reason text := NULL;
  v_has_confirmed_any boolean := false;
BEGIN
  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid IS NOT NULL THEN
    IF v_uid IS DISTINCT FROM v_req.customer_id
       AND v_uid IS DISTINCT FROM v_provider_user_id
       AND NOT public.can_read_admin_requests()
       AND NOT public.can_read_admin_payments() THEN
      RAISE EXCEPTION 'FORBIDDEN: Not authorized to inspect payment gates for this request.';
    END IF;
  END IF;

  -- Strictly aggregate ONLY confirmed receipts matching request_id + agreed_currency
  -- (and matching agreement_version when present). Pending, rejected, mismatched-currency,
  -- and other-request receipts are unconditionally excluded.
  SELECT
    COALESCE(
      ROUND(
        SUM(pr.transferred_amount) FILTER (
          WHERE pr.status = 'confirmed'
            AND pr.currency_code = v_req.agreed_currency
            AND (pr.agreement_version IS NULL OR pr.agreement_version = v_req.agreement_version)
        ),
        2
      ),
      0::numeric(12, 2)
    ),
    COALESCE(
      ROUND(
        SUM(pr.transferred_amount) FILTER (
          WHERE pr.status = 'pending_review'
            AND pr.currency_code = v_req.agreed_currency
        ),
        2
      ),
      0::numeric(12, 2)
    ),
    COALESCE(
      COUNT(*) FILTER (
        WHERE pr.status = 'confirmed'
          AND pr.currency_code <> v_req.agreed_currency
      ),
      0
    )::integer,
    EXISTS (
      SELECT 1
      FROM public.payment_receipts pr2
      WHERE pr2.request_id = p_request_id
        AND pr2.status = 'confirmed'
    )
  INTO
    v_confirmed_amount,
    v_pending_amount,
    v_mismatched_confirmed_count,
    v_has_confirmed_any
  FROM public.payment_receipts pr
  WHERE pr.request_id = p_request_id;

  IF v_req.agreement_status <> 'approved' THEN
    v_total_agreed := v_req.agreed_amount;
    v_effective_upfront := v_req.upfront_required_amount;
    v_remaining_amount := CASE
      WHEN v_total_agreed IS NOT NULL THEN GREATEST(0::numeric(12, 2), ROUND(v_total_agreed - v_confirmed_amount, 2))
      ELSE NULL
    END;
    v_remaining_before_start := GREATEST(0::numeric(12, 2), ROUND(v_effective_upfront - v_confirmed_amount, 2));
    v_can_start := false;
    v_start_reason := CASE
      WHEN v_req.agreement_status = 'proposed' THEN 'agreement_pending_customer_approval'
      ELSE 'agreement_not_configured'
    END;
    v_can_complete := false;
    v_complete_reason := v_start_reason;

  ELSIF v_req.payment_timing = 'free_service'
        AND v_req.agreement_is_free = true
        AND v_req.agreed_amount = 0 THEN
    v_total_agreed := 0::numeric(12, 2);
    v_effective_upfront := 0::numeric(12, 2);
    v_remaining_amount := 0::numeric(12, 2);
    v_remaining_before_start := 0::numeric(12, 2);
    v_can_start := true;
    v_start_reason := NULL;
    v_can_complete := true;
    v_complete_reason := NULL;

  ELSIF v_req.agreed_amount IS NULL OR v_req.agreed_amount <= 0 THEN
    -- Safety rule: NULL or non-positive price is NEVER treated as a free service
    v_total_agreed := NULL;
    v_effective_upfront := 0::numeric(12, 2);
    v_remaining_amount := NULL;
    v_remaining_before_start := NULL;
    v_can_start := false;
    v_start_reason := 'missing_agreed_amount';
    v_can_complete := false;
    v_complete_reason := 'missing_agreed_amount';

  ELSE
    v_total_agreed := ROUND(v_req.agreed_amount, 2);

    IF v_req.payment_timing = 'upfront_full' THEN
      v_effective_upfront := v_total_agreed;
    ELSIF v_req.payment_timing = 'partial_deposit' THEN
      v_effective_upfront := ROUND(v_req.upfront_required_amount, 2);
      IF v_effective_upfront <= 0 OR v_effective_upfront >= v_total_agreed THEN
        -- Invalid deposit bounds fail closed
        v_can_start := false;
        v_start_reason := 'invalid_deposit_configuration';
        v_can_complete := false;
        v_complete_reason := 'invalid_deposit_configuration';
      END IF;
    ELSIF v_req.payment_timing = 'upon_completion' THEN
      v_effective_upfront := 0::numeric(12, 2);
    ELSE
      v_effective_upfront := GREATEST(0::numeric(12, 2), LEAST(ROUND(v_req.upfront_required_amount, 2), v_total_agreed));
    END IF;

    v_remaining_amount := GREATEST(0::numeric(12, 2), ROUND(v_total_agreed - v_confirmed_amount, 2));
    v_remaining_before_start := GREATEST(0::numeric(12, 2), ROUND(v_effective_upfront - v_confirmed_amount, 2));

    IF v_start_reason IS NULL THEN
      IF v_confirmed_amount >= v_effective_upfront THEN
        v_can_start := true;
        v_start_reason := NULL;
      ELSE
        v_can_start := false;
        v_start_reason := CASE
          WHEN v_req.payment_timing = 'partial_deposit' THEN 'deposit_payment_required'
          ELSE 'upfront_payment_required'
        END;
      END IF;
    END IF;

    IF v_complete_reason IS NULL THEN
      IF v_confirmed_amount >= v_total_agreed THEN
        v_can_complete := true;
        v_complete_reason := NULL;
      ELSE
        v_can_complete := false;
        v_complete_reason := 'full_payment_required';
      END IF;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'request_status', v_req.status,
    'agreement_status', v_req.agreement_status,
    'agreement_version', v_req.agreement_version,
    'agreement_is_free', v_req.agreement_is_free,
    'agreement_locked', (v_req.agreement_status = 'approved' OR v_has_confirmed_any),
    'payment_timing', v_req.payment_timing,
    'agreed_currency', v_req.agreed_currency,
    'total_agreed_amount', v_total_agreed,
    'upfront_required_amount', v_effective_upfront,
    'confirmed_amount', v_confirmed_amount,
    'pending_review_amount', v_pending_amount,
    'remaining_amount', v_remaining_amount,
    'remaining_before_start', v_remaining_before_start,
    'mismatched_currency_confirmed_count', v_mismatched_confirmed_count,
    'can_start_execution', v_can_start,
    'start_block_reason', v_start_reason,
    'can_complete_order', v_can_complete,
    'complete_block_reason', v_complete_reason
  );
END;
$$;


--
-- Name: confirm_request_delivery_and_complete(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.confirm_request_delivery_and_complete(p_request_id uuid, p_expected_delivery_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
  v_gate jsonb;
  v_completed_at timestamptz := timezone('utc', now());
  v_has_open_dispute boolean := false;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_expected_delivery_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and expected_delivery_id are required.';
  END IF;

  -- Lock parent service_requests FIRST (serializes double-click, dispute open & receipt confirm)
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer owner can confirm delivery receipt and complete this order.';
  END IF;

  IF v_req.status = 'completed' THEN
    RAISE EXCEPTION 'ALREADY_COMPLETED: This order has already been completed.';
  END IF;

  IF v_req.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Order must be in delivered status before customer receipt confirmation.';
  END IF;

  -- WP03: Block completion while any unresolved dispute blocks the transaction
  SELECT EXISTS (
    SELECT 1
    FROM public.request_disputes d
    WHERE d.request_id = v_req.id
      AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
  ) INTO v_has_open_dispute;

  IF COALESCE(v_req.has_active_dispute, false) = true OR v_has_open_dispute THEN
    RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot complete this order while an unresolved administrative dispute is open.';
  END IF;

  IF v_req.current_delivery_id IS NULL OR v_req.current_delivery_id IS DISTINCT FROM p_expected_delivery_id THEN
    RAISE EXCEPTION 'STALE_DELIVERY_VERSION: A newer delivery version exists. Please refresh and review the latest delivery.';
  END IF;

  SELECT *
  INTO v_delivery
  FROM public.request_deliveries
  WHERE id = p_expected_delivery_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'DELIVERY_NOT_FOUND: Valid delivery submission was not found.';
  END IF;

  IF v_delivery.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_NOT_PENDING_REVIEW: This delivery has already been reviewed or has a pending revision.';
  END IF;

  v_gate := public.compute_request_payment_gate(v_req.id);

  IF COALESCE((v_gate->>'can_complete_order')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'complete_block_reason', 'full_payment_required');
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'confirm_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_delivery.version_number::text, true);

  UPDATE public.request_deliveries
  SET
    review_status = 'accepted',
    reviewed_by = v_uid,
    reviewed_at = v_completed_at
  WHERE id = v_delivery.id;

  UPDATE public.service_requests
  SET
    status = 'completed',
    completed_at = v_completed_at,
    completed_by = v_uid
  WHERE id = v_req.id
    AND status = 'delivered';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery.id,
    'version_number', v_delivery.version_number,
    'status', 'completed',
    'completed_at', v_completed_at,
    'payment_gate', v_gate
  );
END;
$$;


--
-- Name: current_user_role(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.current_user_role() RETURNS public.platform_role
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT p.role
  FROM public.profiles p
  WHERE p.id = app_private.actor_id()
    AND p.is_active = true
    AND p.account_status = 'active';
$$;


--
-- Name: enforce_service_provider_eligibility(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_service_provider_eligibility() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_owner_user_id uuid;
  v_eval jsonb;
  v_first_reason text;
  v_is_publishing boolean := false;
  v_cat_active boolean := false;
  v_sub_valid boolean := false;
  v_is_admin_manager boolean := false;
  v_is_paid_remote_service boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT pp.user_id INTO v_owner_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  v_is_admin_manager := (
    public.has_admin_permission('services:manage')
    AND v_uid IS DISTINCT FROM v_owner_user_id
  );

  v_is_paid_remote_service := (
    COALESCE(NEW.delivery_type::text, 'in_person') IN ('remote', 'both')
    AND (NEW.price_amount IS NULL OR NEW.price_amount > 0)
  );

  IF TG_OP = 'INSERT' THEN
    IF v_owner_user_id IS NULL OR NOT app_private.is_account_active(v_owner_user_id) THEN
      RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: suspended or inactive accounts cannot create services.';
    END IF;

    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_create_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_CREATE:%: provider must complete mandatory readiness requirements before creating a service.', v_first_reason;
    END IF;

    IF NEW.status = 'published' OR NEW.is_active = true THEN
      IF NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
        v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing a service.', v_first_reason;
      END IF;

      IF v_is_paid_remote_service AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF NEW.provider_id IS DISTINCT FROM OLD.provider_id THEN
    RAISE EXCEPTION 'FORBIDDEN: service ownership cannot be transferred.';
  END IF;

  IF NOT v_is_admin_manager THEN
    IF v_owner_user_id IS NULL OR NOT app_private.is_account_active(v_owner_user_id) THEN
      RAISE EXCEPTION 'PROVIDER_ACCOUNT_SUSPENDED: suspended or inactive accounts cannot modify services.';
    END IF;
  END IF;

  v_is_publishing := (
    (OLD.status IS DISTINCT FROM 'published' AND NEW.status = 'published')
    OR (OLD.is_active = false AND NEW.is_active = true)
  );

  IF v_is_publishing THEN
    v_eval := public.evaluate_provider_readiness_internal(NEW.provider_id);

    IF NOT COALESCE((v_eval->>'can_publish_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_eval->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing or reactivating a service.', v_first_reason;
    END IF;

    IF v_is_paid_remote_service AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
    END IF;
  ELSIF OLD.status = 'published' AND NEW.status = 'published' AND NOT v_is_admin_manager THEN
    IF EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id
        AND pp.service_publication_restricted = true
    ) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:service_publication_restricted: cannot update published service while a publication restriction is active.';
    END IF;

    -- WP07 (P2-3): Enforce valid payment method on ANY published paid-remote edit (including free -> paid)
    IF v_is_paid_remote_service
       AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:remote_payment_method_required: paid remote services require at least one valid active payment-receiving method.';
    END IF;
  END IF;

  -- Validate active category/subcategory when publishing OR changing taxonomy on a published service
  IF v_is_publishing OR (
    NEW.status = 'published'
    AND (NEW.category_id IS DISTINCT FROM OLD.category_id OR NEW.subcategory_id IS DISTINCT FROM OLD.subcategory_id)
  ) THEN
    SELECT COALESCE(c.is_active, false) INTO v_cat_active
    FROM public.categories c WHERE c.id = NEW.category_id;

    IF NOT COALESCE(v_cat_active, false) THEN
      RAISE EXCEPTION 'CATEGORY_INACTIVE: cannot publish service while its category is inactive.';
    END IF;

    IF NEW.subcategory_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.subcategories sc
        WHERE sc.id = NEW.subcategory_id
          AND sc.category_id = NEW.category_id
          AND sc.is_active = true
      ) INTO v_sub_valid;

      IF NOT v_sub_valid THEN
        RAISE EXCEPTION 'SUBCATEGORY_INACTIVE: cannot publish service while its subcategory is inactive or mismatched.';
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_trust_restrictions_on_requests(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_trust_restrictions_on_requests() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider_user_id uuid;
  v_eval jsonb;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NOT NULL AND NEW.customer_id = v_provider_user_id THEN
      RAISE EXCEPTION 'SELF_ORDER_FORBIDDEN: Users cannot submit service requests to their own provider profile.';
    END IF;

    v_eval := app_private.evaluate_user_trust_capability_internal(NEW.customer_id, 'create_service_request');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_new_requests');
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    IF v_provider_user_id IS NOT NULL THEN
      v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'accept_order');
      IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
        RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_accept_orders');
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: enforce_trust_restrictions_on_services(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.enforce_trust_restrictions_on_services() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_provider_user_id uuid;
  v_eval jsonb;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Skip ONLY for trusted admin moderation acting on ANOTHER user's service (blocks admin-as-provider self-bypass)
  IF v_actor_id IS NOT NULL
     AND v_actor_id IS DISTINCT FROM v_provider_user_id
     AND public.has_admin_permission('services:manage') THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' THEN
    v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'create_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_create_services');
    END IF;
  END IF;

  IF (NEW.status = 'published' OR NEW.is_active = true)
     AND (TG_OP = 'INSERT' OR (OLD.status IS DISTINCT FROM 'published' AND COALESCE(OLD.is_active, false) = false)) THEN
    v_eval := app_private.evaluate_user_trust_capability_internal(v_provider_user_id, 'publish_service');
    IF COALESCE((v_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_eval->>'restriction_type', 'restrict_publish_services');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: evaluate_provider_readiness_internal(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluate_provider_readiness_internal(p_provider_id uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_policy jsonb := public.get_provider_readiness_policy();
  v_terms_version text := COALESCE(v_policy->>'current_terms_version', '2026-12-v1');
  v_require_payment boolean := COALESCE((v_policy->>'require_payment_method')::boolean, true);
  v_pp public.provider_profiles%ROWTYPE;
  v_profile public.profiles%ROWTYPE;
  v_cat_active boolean := false;
  v_active_payment_methods integer := 0;
  v_qualifications_count integer := 0;
  v_portfolio_count integer := 0;
  v_published_services_count integer := 0;
  v_draft_services_count integer := 0;
  v_inactive_services_count integer := 0;
  v_identity_rejection_reason text := NULL;
  v_identity_resubmission_instructions text := NULL;

  v_req_active_account boolean := false;
  v_req_personal_info boolean := false;
  v_req_professional_info boolean := false;
  v_req_specialization_category boolean := false;
  v_req_identity_status text := 'missing';
  v_req_identity_detail text := 'identity_not_submitted';
  v_req_terms boolean := false;
  v_req_terms_detail text := 'terms_not_accepted';
  v_req_payment boolean := false;
  v_req_no_restriction boolean := true;
  v_req_restriction_detail text := NULL;

  v_mandatory jsonb := '[]'::jsonb;
  v_completed text[] := ARRAY[]::text[];
  v_missing text[] := ARRAY[]::text[];
  v_pending_admin text[] := ARRAY[]::text[];
  v_blocked text[] := ARRAY[]::text[];
  v_blocking_reasons text[] := ARRAY[]::text[];
  v_total_mandatory integer := 8;
  v_completed_count integer := 0;
  v_percentage integer := 0;
  v_can_create boolean := false;
  v_can_publish boolean := false;
  v_can_access_orders boolean := false;
  v_has_clean_skills boolean := false;
  v_has_headline boolean := false;
  v_has_bio boolean := false;
  v_has_experience boolean := false;
BEGIN
  IF p_provider_id IS NULL THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'provider_id', NULL,
      'completion_percentage', 0,
      'can_create_service', false,
      'can_publish_service', false,
      'can_access_existing_orders', false,
      'completed_requirements', '[]'::jsonb,
      'missing_requirements', jsonb_build_array('professional_info'),
      'pending_admin_requirements', '[]'::jsonb,
      'blocked_requirements', '[]'::jsonb,
      'blocking_reasons', jsonb_build_array('provider_profile_missing'),
      'current_terms_version', v_terms_version,
      'require_payment_method', v_require_payment
    );
  END IF;

  SELECT *
  INTO v_pp
  FROM public.provider_profiles
  WHERE id = p_provider_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'provider_id', p_provider_id,
      'completion_percentage', 0,
      'can_create_service', false,
      'can_publish_service', false,
      'can_access_existing_orders', false,
      'completed_requirements', '[]'::jsonb,
      'missing_requirements', jsonb_build_array('professional_info'),
      'pending_admin_requirements', '[]'::jsonb,
      'blocked_requirements', '[]'::jsonb,
      'blocking_reasons', jsonb_build_array('provider_profile_missing'),
      'current_terms_version', v_terms_version,
      'require_payment_method', v_require_payment
    );
  END IF;

  SELECT *
  INTO v_profile
  FROM public.profiles
  WHERE id = v_pp.user_id;

  IF v_pp.primary_category_id IS NOT NULL THEN
    SELECT COALESCE(c.is_active, false)
    INTO v_cat_active
    FROM public.categories c
    WHERE c.id = v_pp.primary_category_id;
  END IF;

  -- WP03: Count strictly valid, active receiving payment methods with verified identifier format
  SELECT count(*)::integer
  INTO v_active_payment_methods
  FROM public.provider_payment_methods pm
  WHERE pm.provider_id = v_pp.id
    AND pm.is_active = true
    AND char_length(btrim(COALESCE(pm.provider_name, ''))) >= 2
    AND char_length(btrim(COALESCE(pm.beneficiary_name, ''))) >= 2
    AND public.is_valid_provider_payment_method_identifier(pm.method_type, pm.account_identifier);

  SELECT count(*)::integer
  INTO v_qualifications_count
  FROM public.qualifications q
  WHERE q.provider_id = v_pp.id;

  SELECT count(*)::integer
  INTO v_portfolio_count
  FROM public.portfolio_items pi
  WHERE pi.provider_id = v_pp.id;

  SELECT
    count(*) FILTER (WHERE s.status = 'published')::integer,
    count(*) FILTER (WHERE s.status = 'draft')::integer,
    count(*) FILTER (WHERE s.status = 'inactive')::integer
  INTO v_published_services_count, v_draft_services_count, v_inactive_services_count
  FROM public.services s
  WHERE s.provider_id = v_pp.id;

  IF v_pp.identity_submission_id IS NOT NULL THEN
    SELECT s.rejection_reason, s.resubmission_instructions
    INTO v_identity_rejection_reason, v_identity_resubmission_instructions
    FROM public.provider_identity_submissions s
    WHERE s.id = v_pp.identity_submission_id;
  END IF;

  v_req_active_account := (
    v_profile.id IS NOT NULL
    AND COALESCE(v_profile.is_active, false) = true
    AND COALESCE(v_profile.account_status, 'suspended') = 'active'
  );

  v_req_personal_info := (
    v_profile.id IS NOT NULL
    AND char_length(btrim(COALESCE(v_profile.full_name, ''))) >= 2
  );

  v_has_headline := (
    char_length(btrim(COALESCE(v_pp.headline_ar, ''))) >= 5
    OR char_length(btrim(COALESCE(v_pp.headline_en, ''))) >= 5
  );
  v_has_bio := (
    char_length(btrim(COALESCE(v_pp.bio_ar, ''))) >= 20
    OR char_length(btrim(COALESCE(v_pp.bio_en, ''))) >= 20
  );
  SELECT EXISTS (
    SELECT 1
    FROM unnest(COALESCE(v_pp.skills, ARRAY[]::text[])) AS sk
    WHERE char_length(btrim(sk)) > 0
  ) INTO v_has_clean_skills;

  v_req_professional_info := (
    char_length(btrim(COALESCE(v_pp.display_name, ''))) >= 2
    AND char_length(btrim(COALESCE(v_pp.city, ''))) >= 2
    AND char_length(btrim(COALESCE(v_pp.area, ''))) >= 2
    AND v_has_headline
    AND v_has_bio
    AND v_has_clean_skills
  );

  v_req_specialization_category := (
    v_pp.primary_category_id IS NOT NULL
    AND COALESCE(v_cat_active, false) = true
    AND char_length(btrim(COALESCE(v_pp.primary_specialization, ''))) >= 2
  );

  IF COALESCE(v_pp.identity_verification_status, 'not_submitted') = 'approved' THEN
    v_req_identity_status := 'completed';
    v_req_identity_detail := 'identity_approved';
  ELSIF v_pp.identity_verification_status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') THEN
    v_req_identity_status := 'pending_admin';
    v_req_identity_detail := 'identity_pending_review';
  ELSIF v_pp.identity_verification_status = 'resubmission_required' THEN
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_resubmission_required';
  ELSIF v_pp.identity_verification_status = 'rejected' THEN
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_rejected';
  ELSE
    v_req_identity_status := 'missing';
    v_req_identity_detail := 'identity_not_submitted';
  END IF;

  IF v_pp.provider_terms_accepted_at IS NOT NULL
     AND v_pp.provider_terms_version = v_terms_version THEN
    v_req_terms := true;
    v_req_terms_detail := 'terms_accepted';
  ELSIF v_pp.provider_terms_accepted_at IS NOT NULL THEN
    v_req_terms := false;
    v_req_terms_detail := 'terms_version_outdated';
  ELSE
    v_req_terms := false;
    v_req_terms_detail := 'terms_not_accepted';
  END IF;

  v_req_payment := (NOT v_require_payment) OR (v_active_payment_methods >= 1);

  v_req_no_restriction := (
    COALESCE(v_pp.service_creation_restricted, false) = false
    AND COALESCE(v_pp.service_publication_restricted, false) = false
  );
  IF v_pp.service_creation_restricted AND v_pp.service_publication_restricted THEN
    v_req_restriction_detail := 'service_creation_and_publication_restricted';
  ELSIF v_pp.service_creation_restricted THEN
    v_req_restriction_detail := 'service_creation_restricted';
  ELSIF v_pp.service_publication_restricted THEN
    v_req_restriction_detail := 'service_publication_restricted';
  END IF;

  IF v_req_active_account THEN
    v_completed := array_append(v_completed, 'active_account');
  ELSE
    v_blocked := array_append(v_blocked, 'active_account');
    v_blocking_reasons := array_append(v_blocking_reasons, 'account_suspended');
  END IF;

  IF v_req_personal_info THEN
    v_completed := array_append(v_completed, 'personal_info');
  ELSE
    v_missing := array_append(v_missing, 'personal_info');
    v_blocking_reasons := array_append(v_blocking_reasons, 'personal_info_incomplete');
  END IF;

  IF v_req_professional_info THEN
    v_completed := array_append(v_completed, 'professional_info');
  ELSE
    v_missing := array_append(v_missing, 'professional_info');
    v_blocking_reasons := array_append(v_blocking_reasons, 'professional_info_incomplete');
  END IF;

  IF v_req_specialization_category THEN
    v_completed := array_append(v_completed, 'specialization_category');
  ELSE
    v_missing := array_append(v_missing, 'specialization_category');
    IF v_pp.primary_category_id IS NOT NULL AND NOT COALESCE(v_cat_active, false) THEN
      v_blocking_reasons := array_append(v_blocking_reasons, 'category_inactive');
    ELSE
      v_blocking_reasons := array_append(v_blocking_reasons, 'specialization_category_incomplete');
    END IF;
  END IF;

  IF v_req_identity_status = 'completed' THEN
    v_completed := array_append(v_completed, 'identity_verification');
  ELSIF v_req_identity_status = 'pending_admin' THEN
    v_pending_admin := array_append(v_pending_admin, 'identity_verification');
    v_blocking_reasons := array_append(v_blocking_reasons, 'identity_pending_review');
  ELSE
    v_missing := array_append(v_missing, 'identity_verification');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_identity_detail);
  END IF;

  IF v_req_terms THEN
    v_completed := array_append(v_completed, 'provider_terms');
  ELSE
    v_missing := array_append(v_missing, 'provider_terms');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_terms_detail);
  END IF;

  IF v_req_payment THEN
    v_completed := array_append(v_completed, 'payment_method');
  ELSE
    v_missing := array_append(v_missing, 'payment_method');
    v_blocking_reasons := array_append(v_blocking_reasons, 'payment_method_required');
  END IF;

  IF v_req_no_restriction THEN
    v_completed := array_append(v_completed, 'no_active_restriction');
  ELSE
    v_blocked := array_append(v_blocked, 'no_active_restriction');
    v_blocking_reasons := array_append(v_blocking_reasons, v_req_restriction_detail);
  END IF;

  v_completed_count := COALESCE(array_length(v_completed, 1), 0);
  v_percentage := ROUND((v_completed_count::numeric / v_total_mandatory::numeric) * 100)::integer;

  v_can_create := (
    v_req_active_account
    AND v_req_personal_info
    AND v_req_professional_info
    AND v_req_specialization_category
    AND v_req_identity_status = 'completed'
    AND v_req_terms
    AND v_req_payment
    AND COALESCE(v_pp.service_creation_restricted, false) = false
  );

  v_can_publish := (
    v_can_create
    AND COALESCE(v_pp.service_publication_restricted, false) = false
  );

  v_can_access_orders := v_req_active_account;

  v_has_experience := (
    COALESCE(v_pp.years_of_experience, 0) > 0
    OR char_length(btrim(COALESCE(v_pp.experience_summary, ''))) >= 10
  );

  v_mandatory := jsonb_build_array(
    jsonb_build_object(
      'key', 'active_account',
      'status', CASE WHEN v_req_active_account THEN 'completed' ELSE 'blocked' END,
      'detail_code', CASE WHEN v_req_active_account THEN 'account_active' ELSE 'account_suspended' END
    ),
    jsonb_build_object(
      'key', 'personal_info',
      'status', CASE WHEN v_req_personal_info THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE WHEN v_req_personal_info THEN 'personal_info_complete' ELSE 'personal_info_incomplete' END
    ),
    jsonb_build_object(
      'key', 'professional_info',
      'status', CASE WHEN v_req_professional_info THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE WHEN v_req_professional_info THEN 'professional_info_complete' ELSE 'professional_info_incomplete' END
    ),
    jsonb_build_object(
      'key', 'specialization_category',
      'status', CASE WHEN v_req_specialization_category THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE
        WHEN v_req_specialization_category THEN 'specialization_category_complete'
        WHEN v_pp.primary_category_id IS NOT NULL AND NOT COALESCE(v_cat_active, false) THEN 'category_inactive'
        ELSE 'specialization_category_incomplete'
      END
    ),
    jsonb_build_object(
      'key', 'identity_verification',
      'status', v_req_identity_status,
      'detail_code', v_req_identity_detail,
      'reason_text', CASE
        WHEN v_req_identity_detail = 'identity_rejected' THEN v_identity_rejection_reason
        WHEN v_req_identity_detail = 'identity_resubmission_required' THEN v_identity_resubmission_instructions
        ELSE NULL
      END
    ),
    jsonb_build_object(
      'key', 'provider_terms',
      'status', CASE WHEN v_req_terms THEN 'completed' ELSE 'missing' END,
      'detail_code', v_req_terms_detail
    ),
    jsonb_build_object(
      'key', 'payment_method',
      'status', CASE WHEN v_req_payment THEN 'completed' ELSE 'missing' END,
      'detail_code', CASE
        WHEN NOT v_require_payment THEN 'payment_method_optional'
        WHEN v_req_payment THEN 'payment_method_active'
        ELSE 'payment_method_required'
      END
    ),
    jsonb_build_object(
      'key', 'no_active_restriction',
      'status', CASE WHEN v_req_no_restriction THEN 'completed' ELSE 'blocked' END,
      'detail_code', COALESCE(v_req_restriction_detail, 'no_active_restriction'),
      'reason_text', CASE WHEN NOT v_req_no_restriction THEN v_pp.service_restriction_reason ELSE NULL END
    )
  );

  RETURN jsonb_build_object(
    'has_provider_profile', true,
    'provider_id', v_pp.id,
    'completion_percentage', v_percentage,
    'completed_mandatory_count', v_completed_count,
    'total_mandatory_count', v_total_mandatory,
    'can_create_service', v_can_create,
    'can_publish_service', v_can_publish,
    'can_access_existing_orders', v_can_access_orders,
    'mandatory_requirements', v_mandatory,
    'completed_requirements', to_jsonb(v_completed),
    'missing_requirements', to_jsonb(v_missing),
    'pending_admin_requirements', to_jsonb(v_pending_admin),
    'blocked_requirements', to_jsonb(v_blocked),
    'blocking_reasons', to_jsonb(v_blocking_reasons),
    'optional_enhancements', jsonb_build_array(
      jsonb_build_object('key', 'qualifications', 'completed', (v_qualifications_count > 0), 'count', v_qualifications_count),
      jsonb_build_object('key', 'portfolio', 'completed', (v_portfolio_count > 0), 'count', v_portfolio_count),
      jsonb_build_object('key', 'experience', 'completed', v_has_experience, 'count', COALESCE(v_pp.years_of_experience, 0))
    ),
    'current_terms_version', v_terms_version,
    'accepted_terms_version', v_pp.provider_terms_version,
    'terms_accepted_at', v_pp.provider_terms_accepted_at,
    'require_payment_method', v_require_payment,
    'active_payment_methods_count', v_active_payment_methods,
    'identity_verification_status', COALESCE(v_pp.identity_verification_status, 'not_submitted'),
    'service_creation_restricted', COALESCE(v_pp.service_creation_restricted, false),
    'service_publication_restricted', COALESCE(v_pp.service_publication_restricted, false),
    'service_restriction_reason', v_pp.service_restriction_reason,
    'service_restricted_at', v_pp.service_restricted_at,
    'published_services_count', v_published_services_count,
    'draft_services_count', v_draft_services_count,
    'inactive_services_count', v_inactive_services_count
  );
END;
$$;


--
-- Name: evaluate_user_trust_capability(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.evaluate_user_trust_capability(p_user_id uuid, p_capability text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_role text := app_private.actor_class();
BEGIN
  IF v_uid IS DISTINCT FROM p_user_id
     AND NOT public.has_admin_permission('trust:read') THEN
    RAISE EXCEPTION 'FORBIDDEN: cannot inspect trust enforcement status of another user.';
  END IF;

  RETURN app_private.evaluate_user_trust_capability_internal(p_user_id, p_capability);
END;
$$;


--
-- Name: expire_stale_deadline_extensions(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.expire_stale_deadline_extensions() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.current_stage_type IS DISTINCT FROM OLD.current_stage_type
     OR NEW.status IS DISTINCT FROM OLD.status THEN
    UPDATE public.request_deadline_extensions
    SET
      status = 'expired',
      reviewed_at = timezone('utc', now()),
      review_note = COALESCE(review_note, 'auto_expired_on_stage_change'),
      updated_at = timezone('utc', now())
    WHERE request_id = NEW.id
      AND status = 'pending_approval'
      AND (NEW.current_stage_type IS NULL OR stage_type IS DISTINCT FROM NEW.current_stage_type);
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: get_admin_platform_stats(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_admin_platform_stats() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_cutoff_7d timestamptz := v_now - interval '7 days';
  v_cutoff_30d timestamptz := v_now - interval '30 days';
  v_auto_cancel_days integer := 30;
  v_expiration_cutoff timestamptz;
  v_result jsonb;
BEGIN
  IF app_private.actor_id() IS NULL OR NOT public.is_active_admin() THEN
    RAISE EXCEPTION 'Access denied: administrator privileges required.';
  END IF;

  v_auto_cancel_days := COALESCE(public.get_request_auto_cancel_days(), 30);
  v_expiration_cutoff := v_now - make_interval(days => v_auto_cancel_days);

  WITH user_stats AS (
    SELECT
      count(*)::bigint AS total_users,
      count(*) FILTER (WHERE is_active = true AND account_status = 'active')::bigint AS active_users,
      count(*) FILTER (WHERE is_active = false OR account_status = 'suspended')::bigint AS suspended_users,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_users_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_users_30d
    FROM public.profiles
  ),
  provider_stats AS (
    SELECT
      count(*)::bigint AS total_providers,
      count(*) FILTER (WHERE verification_status = 'verified')::bigint AS verified_providers,
      count(*) FILTER (WHERE verification_status = 'pending')::bigint AS pending_providers,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_providers_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_providers_30d
    FROM public.provider_profiles
  ),
  category_stats AS (
    SELECT
      count(*)::bigint AS total_categories,
      count(*) FILTER (WHERE is_active = true)::bigint AS active_categories
    FROM public.categories
  ),
  qualification_stats AS (
    SELECT
      count(*) FILTER (WHERE verification_status = 'pending')::bigint AS pending_qualifications
    FROM public.qualifications
  ),
  service_stats AS (
    SELECT
      count(*)::bigint AS total_services
    FROM public.services
  ),
  request_stats AS (
    SELECT
      count(*)::bigint AS total_service_requests,
      count(*) FILTER (WHERE status = 'pending')::bigint AS pending_requests,
      count(*) FILTER (WHERE status = 'pending' AND created_at <= v_expiration_cutoff)::bigint AS expired_pending_requests,
      count(*) FILTER (WHERE created_at >= v_cutoff_7d)::bigint AS new_requests_7d,
      count(*) FILTER (WHERE created_at >= v_cutoff_30d)::bigint AS new_requests_30d
    FROM public.service_requests
  ),
  review_stats AS (
    SELECT
      count(*)::bigint AS total_reviews
    FROM public.reviews
  ),
  receipt_stats AS (
    SELECT
      count(*) FILTER (WHERE status = 'pending_review')::bigint AS pending_payment_receipts
    FROM public.payment_receipts
  )
  SELECT jsonb_build_object(
    'total_users', u.total_users,
    'active_users', u.active_users,
    'suspended_users', u.suspended_users,
    'total_providers', p.total_providers,
    'verified_providers', p.verified_providers,
    'pending_providers', p.pending_providers,
    'total_categories', c.total_categories,
    'active_categories', c.active_categories,
    'pending_qualifications', q.pending_qualifications,
    'total_services', s.total_services,
    'total_service_requests', r.total_service_requests,
    'pending_requests', r.pending_requests,
    'expired_pending_requests', r.expired_pending_requests,
    'total_reviews', rv.total_reviews,
    'pending_payment_receipts', pr.pending_payment_receipts,
    'new_users_7d', u.new_users_7d,
    'new_users_30d', u.new_users_30d,
    'new_providers_7d', p.new_providers_7d,
    'new_providers_30d', p.new_providers_30d,
    'new_requests_7d', r.new_requests_7d,
    'new_requests_30d', r.new_requests_30d
  )
  INTO v_result
  FROM user_stats u
  CROSS JOIN provider_stats p
  CROSS JOIN category_stats c
  CROSS JOIN qualification_stats q
  CROSS JOIN service_stats s
  CROSS JOIN request_stats r
  CROSS JOIN review_stats rv
  CROSS JOIN receipt_stats pr;

  RETURN v_result;
END;
$$;


--
-- Name: get_auth_user_for_otp(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_auth_user_for_otp(p_email text) RETURNS TABLE(user_id uuid, email text, email_confirmed_at timestamp with time zone)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO ''
    AS $$
  select u.id as user_id, u.email::text, u.email_verified_at AS email_confirmed_at
  from public.users u
  where lower(u.email) = lower(trim(p_email))
  limit 1;
$$;


--
-- Name: get_daily_ai_spend_usd(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_daily_ai_spend_usd() RETURNS numeric
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(SUM(estimated_cost_usd), 0)::numeric
  FROM public.ai_usage_logs
  WHERE created_at >= date_trunc('day', timezone('utc', now()))
    AND estimated_cost_usd > 0;
$$;


--
-- Name: get_dispute_resolution_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_dispute_resolution_policy() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_raw jsonb;
BEGIN
  SELECT value INTO v_raw
  FROM public.platform_settings
  WHERE key = 'dispute_resolution_policy';

  RETURN jsonb_build_object(
    'policy_version', GREATEST(1, COALESCE((v_raw->>'policy_version')::integer, 1)),
    'post_completion_eligibility_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'post_completion_eligibility_days')::integer, 7))),
    'appeal_window_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'appeal_window_days')::integer, 7))),
    'max_reports_per_24h', LEAST(25, GREATEST(1, COALESCE((v_raw->>'max_reports_per_24h')::integer, 5))),
    'max_evidence_files_per_case', LEAST(20, GREATEST(1, COALESCE((v_raw->>'max_evidence_files_per_case')::integer, 10))),
    'max_evidence_file_bytes', LEAST(15728640, GREATEST(1048576, COALESCE((v_raw->>'max_evidence_file_bytes')::integer, 10485760))),
    'post_closure_chat_retention_days', LEAST(30, GREATEST(1, COALESCE((v_raw->>'post_closure_chat_retention_days')::integer, 7)))
  );
END;
$$;


--
-- Name: get_my_trust_center(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_trust_center() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_active_points integer := 0;
  v_violations jsonb := '[]'::jsonb;
  v_restrictions jsonb := '[]'::jsonb;
  v_provider_id uuid := NULL;
  v_provider_metrics jsonb := NULL;
  v_account_status text := 'active';
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sign-in required.';
  END IF;

  SELECT COALESCE(account_status, 'active') INTO v_account_status
  FROM public.profiles WHERE id = v_uid;

  SELECT id INTO v_provider_id FROM public.provider_profiles WHERE user_id = v_uid;

  IF v_provider_id IS NOT NULL THEN
    SELECT jsonb_build_object(
      'successfulCount', m.successful_count,
      'eligibleFinalizedCount', m.eligible_finalized_count,
      'successRatePercent', m.success_rate_percent,
      'minSampleSize', m.min_sample_size,
      'hasSufficientSample', m.has_sufficient_sample,
      'calculationPeriod', m.calculation_period,
      'identityVerificationStatus', m.identity_verification_status
    ) INTO v_provider_metrics
    FROM app_private.get_provider_trust_metrics_internal(ARRAY[v_provider_id], false) m;
  END IF;

  SELECT COALESCE(SUM(l.points), 0)::integer INTO v_active_points
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = v_uid
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1 FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    );

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', l.id,
    'caseCode', l.case_code,
    'entryKind', l.entry_kind,
    'reversesEntryId', l.reverses_entry_id,
    'roleContext', l.role_context,
    'violationCategory', l.violation_category,
    'severity', l.severity,
    'points', l.points,
    'policyVersion', l.policy_version,
    'participantVisibleReason', l.participant_visible_reason,
    'effectiveAt', l.effective_at,
    'expiresAt', l.expires_at,
    'appealStatus', l.appeal_status,
    'appealEligibleUntil', l.appeal_eligible_until,
    'appealDecisionNote', l.appeal_decision_note,
    'appealDecidedAt', l.appeal_decided_at
  ) ORDER BY l.effective_at DESC), '[]'::jsonb)
  INTO v_violations
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = v_uid
    AND l.approval_status = 'approved';

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', r.id,
    'restrictionType', r.restriction_type,
    'roleScope', r.role_scope,
    'source', r.source,
    'reasonVisible', r.reason_visible,
    'isActive', (r.is_active AND (r.expires_at IS NULL OR r.expires_at > v_now)),
    'startsAt', r.starts_at,
    'expiresAt', r.expires_at,
    'liftedAt', r.lifted_at
  ) ORDER BY r.created_at DESC), '[]'::jsonb)
  INTO v_restrictions
  FROM public.user_trust_restrictions r
  WHERE r.user_id = v_uid;

  RETURN jsonb_build_object(
    'accountStatus', v_account_status,
    'activePoints', v_active_points,
    'thresholds', v_policy->'thresholds',
    'policyVersion', COALESCE((v_policy->>'policy_version')::integer, 1),
    'violations', v_violations,
    'restrictions', v_restrictions,
    'providerMetrics', v_provider_metrics
  );
END;
$$;


--
-- Name: get_order_chat_unread_counts(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_order_chat_unread_counts(p_request_ids uuid[]) RETURNS TABLE(request_id uuid, unread_count integer)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
BEGIN
  IF v_uid IS NULL
     OR p_request_ids IS NULL
     OR array_length(p_request_ids, 1) IS NULL
     OR NOT public.is_account_active(v_uid) THEN
    RETURN;
  END IF;

  RETURN QUERY
  SELECT
    sr.id AS request_id,
    COUNT(m.id)::integer AS unread_count
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp
    ON pp.id = sr.provider_id
  LEFT JOIN public.request_chat_read_states rs
    ON rs.request_id = sr.id
   AND rs.user_id = v_uid
  LEFT JOIN public.request_messages lrm
    ON lrm.id = rs.last_read_message_id
  JOIN public.request_messages m
    ON m.request_id = sr.id
   AND m.sender_id <> v_uid
   AND (
     rs.user_id IS NULL
     OR (
       lrm.id IS NOT NULL
       AND (m.created_at, m.id) > (lrm.created_at, lrm.id)
     )
     OR (
       lrm.id IS NULL
       AND m.created_at > rs.last_read_at
     )
   )
  WHERE sr.id = ANY(p_request_ids)
    AND public.is_open_order_chat_status(sr.status)
    AND (
      sr.customer_id = v_uid
      OR pp.user_id = v_uid
    )
  GROUP BY sr.id;
END;
$$;


--
-- Name: get_provider_own_identity_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_provider_own_identity_status() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_provider public.provider_profiles%ROWTYPE;
  v_latest public.provider_identity_submissions%ROWTYPE;
  v_docs jsonb := '[]'::jsonb;
  v_total_versions integer := 0;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
  END IF;

  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE user_id = v_uid;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', false,
      'status', 'not_submitted',
      'submission', NULL
    );
  END IF;

  SELECT count(*)::integer
  INTO v_total_versions
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id;

  SELECT *
  INTO v_latest
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id
  ORDER BY submission_version DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN jsonb_build_object(
      'has_provider_profile', true,
      'provider_id', v_provider.id,
      'status', 'not_submitted',
      'verified_at', v_provider.identity_verified_at,
      'total_versions', 0,
      'can_submit', true,
      'submission', NULL
    );
  END IF;

  SELECT COALESCE(
    jsonb_agg(
      jsonb_build_object(
        'document_side', d.document_side,
        'file_name', d.file_name,
        'mime_type', d.mime_type,
        'file_size_bytes', d.file_size_bytes,
        'created_at', d.created_at
      )
      ORDER BY d.document_side ASC
    ),
    '[]'::jsonb
  )
  INTO v_docs
  FROM public.provider_identity_documents d
  WHERE d.submission_id = v_latest.id;

  RETURN jsonb_build_object(
    'has_provider_profile', true,
    'provider_id', v_provider.id,
    'status', v_latest.status,
    'verified_at', v_provider.identity_verified_at,
    'total_versions', v_total_versions,
    'can_submit', (v_latest.status IN ('not_submitted', 'resubmission_required', 'rejected')),
    'submission', jsonb_build_object(
      'id', v_latest.id,
      'document_type', v_latest.document_type,
      'submission_version', v_latest.submission_version,
      'status', v_latest.status,
      'submitted_at', v_latest.submitted_at,
      'decision_at', v_latest.decision_at,
      'rejection_reason', CASE WHEN v_latest.status = 'rejected' THEN v_latest.rejection_reason ELSE NULL END,
      'resubmission_instructions', CASE WHEN v_latest.status = 'resubmission_required' THEN v_latest.resubmission_instructions ELSE NULL END,
      'documents_purged', (v_latest.documents_purged_at IS NOT NULL),
      'documents', v_docs
    )
  );
END;
$$;


--
-- Name: get_provider_readiness(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_provider_readiness(p_provider_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_target_provider_id uuid := p_provider_id;
  v_owner_user_id uuid;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: authentication required.';
  END IF;

  IF v_target_provider_id IS NULL THEN
    SELECT pp.id
    INTO v_target_provider_id
    FROM public.provider_profiles pp
    WHERE pp.user_id = v_uid;

    IF v_target_provider_id IS NULL THEN
      RETURN public.evaluate_provider_readiness_internal(NULL);
    END IF;

    RETURN public.evaluate_provider_readiness_internal(v_target_provider_id);
  END IF;

  SELECT pp.user_id
  INTO v_owner_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_target_provider_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: provider profile does not exist.';
  END IF;

  IF v_owner_user_id <> v_uid AND NOT public.can_read_admin_providers() THEN
    RAISE EXCEPTION 'FORBIDDEN: not authorized to inspect this provider readiness.';
  END IF;

  RETURN public.evaluate_provider_readiness_internal(v_target_provider_id);
END;
$$;


--
-- Name: get_provider_readiness_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_provider_readiness_policy() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_raw jsonb;
  v_terms_version text := '2026-12-v1';
  v_require_payment boolean := true;
  v_effective_at text := '2026-12-04T00:00:00Z';
  v_legacy_auto_unpublish boolean := false;
BEGIN
  SELECT ps.value
  INTO v_raw
  FROM public.platform_settings ps
  WHERE ps.key = 'provider_readiness_policy';

  IF v_raw IS NOT NULL AND jsonb_typeof(v_raw) = 'object' THEN
    IF NULLIF(btrim(COALESCE(v_raw->>'current_terms_version', '')), '') IS NOT NULL THEN
      v_terms_version := btrim(v_raw->>'current_terms_version');
    END IF;
    IF v_raw ? 'require_payment_method' AND jsonb_typeof(v_raw->'require_payment_method') = 'boolean' THEN
      v_require_payment := (v_raw->>'require_payment_method')::boolean;
    END IF;
    IF NULLIF(btrim(COALESCE(v_raw->>'enforcement_effective_at', '')), '') IS NOT NULL THEN
      v_effective_at := btrim(v_raw->>'enforcement_effective_at');
    END IF;
    IF v_raw ? 'legacy_auto_unpublish' AND jsonb_typeof(v_raw->'legacy_auto_unpublish') = 'boolean' THEN
      v_legacy_auto_unpublish := (v_raw->>'legacy_auto_unpublish')::boolean;
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'current_terms_version', v_terms_version,
    'require_payment_method', v_require_payment,
    'enforcement_effective_at', v_effective_at,
    'legacy_auto_unpublish', v_legacy_auto_unpublish
  );
END;
$$;


--
-- Name: get_public_provider_contact(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_public_provider_contact(p_provider_user_id uuid) RETURNS TABLE(phone text, contact_email text, is_phone_visible boolean, is_email_visible boolean)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    CASE WHEN p.is_phone_visible = true THEN p.phone ELSE NULL END AS phone,
    CASE WHEN p.is_email_visible = true THEN p.contact_email ELSE NULL END AS contact_email,
    COALESCE(p.is_phone_visible, false) AS is_phone_visible,
    COALESCE(p.is_email_visible, false) AS is_email_visible
  FROM public.profiles p
  JOIN public.provider_profiles pp ON pp.user_id = p.id
  WHERE p.id = p_provider_user_id
    AND p.is_active = true
    AND p.account_status = 'active'
    AND pp.is_published = true
  LIMIT 1;
$$;


--
-- Name: get_public_provider_trust_metrics(uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_public_provider_trust_metrics(p_provider_ids uuid[]) RETURNS TABLE(provider_id uuid, successful_count integer, provider_failure_count integer, eligible_finalized_count integer, success_rate_percent numeric, min_sample_size integer, has_sufficient_sample boolean, calculation_period text, identity_verification_status text)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT * FROM app_private.get_provider_trust_metrics_internal(p_provider_ids, true);
$$;


--
-- Name: get_recommendation_signals(uuid[], uuid[]); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_recommendation_signals(p_service_ids uuid[] DEFAULT ARRAY[]::uuid[], p_provider_ids uuid[] DEFAULT ARRAY[]::uuid[]) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_service_ids uuid[] := COALESCE(p_service_ids[1:100], ARRAY[]::uuid[]);
  v_provider_ids uuid[] := COALESCE(p_provider_ids[1:100], ARRAY[]::uuid[]);
  v_services_json jsonb := '[]'::jsonb;
  v_providers_json jsonb := '[]'::jsonb;
BEGIN
  IF cardinality(v_service_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'service_id', s.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_services_json
    FROM public.services s
    JOIN public.provider_profiles pp
      ON pp.id = s.provider_id
     AND pp.is_published = true
     AND COALESCE(pp.service_publication_restricted, false) = false
    JOIN public.profiles prof
      ON prof.id = pp.user_id
     AND prof.is_active = true
     AND prof.account_status = 'active'
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.service_id = s.id
    ) sr_agg ON true
    WHERE s.id = ANY(v_service_ids)
      AND s.status = 'published'
      AND s.is_active = true;
  END IF;

  IF cardinality(v_provider_ids) > 0 THEN
    SELECT COALESCE(
      jsonb_agg(
        jsonb_build_object(
          'provider_id', pp.id,
          'total_requests', COALESCE(sr_agg.total_requests, 0),
          'completed_requests', COALESCE(sr_agg.completed_requests, 0),
          'recent_requests_30d', COALESCE(sr_agg.recent_requests_30d, 0),
          'qualifications_count', COALESCE(q_agg.qualifications_count, 0),
          'portfolio_count', COALESCE(pf_agg.portfolio_count, 0)
        )
      ),
      '[]'::jsonb
    )
    INTO v_providers_json
    FROM public.provider_profiles pp
    JOIN public.profiles prof
      ON prof.id = pp.user_id
     AND prof.is_active = true
     AND prof.account_status = 'active'
    LEFT JOIN LATERAL (
      SELECT
        count(*) FILTER (WHERE sr.status <> 'cancelled')::int AS total_requests,
        count(*) FILTER (WHERE sr.status = 'completed')::int AS completed_requests,
        count(*) FILTER (
          WHERE sr.status <> 'cancelled'
            AND sr.created_at >= timezone('utc', now()) - interval '30 days'
        )::int AS recent_requests_30d
      FROM public.service_requests sr
      WHERE sr.provider_id = pp.id
    ) sr_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS qualifications_count
      FROM public.qualifications q
      WHERE q.provider_id = pp.id
    ) q_agg ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS portfolio_count
      FROM public.portfolio_items pf
      WHERE pf.provider_id = pp.id
        AND pf.is_published = true
    ) pf_agg ON true
    WHERE pp.id = ANY(v_provider_ids)
      AND pp.is_published = true
      AND COALESCE(pp.service_publication_restricted, false) = false;
  END IF;

  RETURN jsonb_build_object(
    'services', v_services_json,
    'providers', v_providers_json
  );
END;
$$;


--
-- Name: get_request_auto_cancel_days(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_request_auto_cancel_days() RETURNS integer
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
  SELECT COALESCE(
    (
      SELECT (ps.value ->> 'days')::integer
      FROM public.platform_settings ps
      WHERE ps.key = 'request_auto_cancel_days'
        AND jsonb_typeof(ps.value) = 'object'
        AND (ps.value ->> 'days') ~ '^[0-9]+$'
        AND ((ps.value ->> 'days')::integer BETWEEN 1 AND 365)
    ),
    30
  );
$_$;


--
-- Name: get_request_counterpart_profile(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_request_counterpart_profile(p_request_id uuid) RETURNS TABLE(user_id uuid, counterpart_role text, full_name text, avatar_url text, city text, area text, phone text, contact_email text, is_phone_visible boolean, is_email_visible boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req record;
  v_counterpart_user_id uuid;
  v_counterpart_role text;
  v_is_active_coordination boolean := false;
  v_profile record;
  v_allow_phone boolean := false;
  v_allow_email boolean := false;
BEGIN
  IF v_uid IS NULL OR p_request_id IS NULL THEN
    RETURN;
  END IF;

  SELECT
    sr.id,
    sr.customer_id,
    sr.provider_id,
    sr.status,
    pp.user_id AS provider_user_id
  INTO v_req
  FROM public.service_requests sr
  JOIN public.provider_profiles pp ON pp.id = sr.provider_id
  WHERE sr.id = p_request_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_uid = v_req.customer_id THEN
    v_counterpart_user_id := v_req.provider_user_id;
    v_counterpart_role := 'provider';
  ELSIF v_uid = v_req.provider_user_id THEN
    v_counterpart_user_id := v_req.customer_id;
    v_counterpart_role := 'customer';
  ELSE
    RETURN;
  END IF;

  v_is_active_coordination := (
    v_req.status IN (
      'accepted',
      'in_progress',
      'delivered',
      'revision_requested',
      'completed'
    )
  );

  SELECT
    p.id,
    p.full_name,
    p.avatar_url,
    p.city,
    p.area,
    p.phone,
    p.contact_email,
    COALESCE(p.is_phone_visible, false) AS is_phone_visible,
    COALESCE(p.is_email_visible, false) AS is_email_visible,
    (p.is_active = true AND p.account_status = 'active') AS is_account_active
  INTO v_profile
  FROM public.profiles p
  WHERE p.id = v_counterpart_user_id;

  IF NOT FOUND THEN
    RETURN;
  END IF;

  IF v_profile.is_account_active THEN
    IF v_counterpart_role = 'provider' THEN
      v_allow_phone := v_profile.is_phone_visible;
      v_allow_email := v_profile.is_email_visible;
    ELSE
      v_allow_phone := v_is_active_coordination AND v_profile.is_phone_visible;
      v_allow_email := v_is_active_coordination AND v_profile.is_email_visible;
    END IF;
  END IF;

  RETURN QUERY SELECT
    v_profile.id,
    v_counterpart_role,
    v_profile.full_name,
    v_profile.avatar_url,
    v_profile.city,
    v_profile.area,
    CASE WHEN v_allow_phone THEN v_profile.phone ELSE NULL END,
    CASE WHEN v_allow_email THEN v_profile.contact_email ELSE NULL END,
    v_allow_phone,
    v_allow_email;
END;
$$;


--
-- Name: get_transaction_deadline_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_transaction_deadline_policy() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_val jsonb;
  v_auto_cancel_days integer := public.get_request_auto_cancel_days();
  v_policy_version integer := 1;
  v_response_reminder_hours integer := 24;
  v_payment_window_hours integer := 72;
  v_payment_review_target_hours integer := 48;
  v_delivery_review_window_hours integer := 72;
  v_revision_delivery_window_hours integer := 72;
  v_dispute_handling_target_hours integer := 72;
  v_reminder_before_hours integer := 24;
  v_max_extensions_per_request integer := 2;
  v_max_extension_hours integer := 168;
BEGIN
  SELECT ps.value
  INTO v_val
  FROM public.platform_settings ps
  WHERE ps.key = 'transaction_deadline_policy'
  LIMIT 1;

  IF v_val IS NOT NULL AND jsonb_typeof(v_val) = 'object' THEN
    IF (v_val->>'policy_version') ~ '^\d+$' THEN
      v_policy_version := GREATEST(1, (v_val->>'policy_version')::integer);
    END IF;
    IF (v_val->>'response_reminder_hours') ~ '^\d+$' THEN
      v_response_reminder_hours := LEAST(336, GREATEST(2, (v_val->>'response_reminder_hours')::integer));
    END IF;
    IF (v_val->>'payment_window_hours') ~ '^\d+$' THEN
      v_payment_window_hours := LEAST(720, GREATEST(6, (v_val->>'payment_window_hours')::integer));
    END IF;
    IF (v_val->>'payment_review_target_hours') ~ '^\d+$' THEN
      v_payment_review_target_hours := LEAST(336, GREATEST(4, (v_val->>'payment_review_target_hours')::integer));
    END IF;
    IF (v_val->>'delivery_review_window_hours') ~ '^\d+$' THEN
      v_delivery_review_window_hours := LEAST(720, GREATEST(12, (v_val->>'delivery_review_window_hours')::integer));
    END IF;
    IF (v_val->>'revision_delivery_window_hours') ~ '^\d+$' THEN
      v_revision_delivery_window_hours := LEAST(720, GREATEST(6, (v_val->>'revision_delivery_window_hours')::integer));
    END IF;
    IF (v_val->>'dispute_handling_target_hours') ~ '^\d+$' THEN
      v_dispute_handling_target_hours := LEAST(720, GREATEST(6, (v_val->>'dispute_handling_target_hours')::integer));
    END IF;
    IF (v_val->>'reminder_before_hours') ~ '^\d+$' THEN
      v_reminder_before_hours := LEAST(168, GREATEST(1, (v_val->>'reminder_before_hours')::integer));
    END IF;
    IF (v_val->>'max_extensions_per_request') ~ '^\d+$' THEN
      v_max_extensions_per_request := LEAST(5, GREATEST(0, (v_val->>'max_extensions_per_request')::integer));
    END IF;
    IF (v_val->>'max_extension_hours') ~ '^\d+$' THEN
      v_max_extension_hours := LEAST(720, GREATEST(6, (v_val->>'max_extension_hours')::integer));
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'policy_version', v_policy_version,
    'auto_cancel_pending_days', v_auto_cancel_days,
    'response_reminder_hours', v_response_reminder_hours,
    'payment_window_hours', v_payment_window_hours,
    'payment_review_target_hours', v_payment_review_target_hours,
    'delivery_review_window_hours', v_delivery_review_window_hours,
    'revision_delivery_window_hours', v_revision_delivery_window_hours,
    'dispute_handling_target_hours', v_dispute_handling_target_hours,
    'reminder_before_hours', v_reminder_before_hours,
    'max_extensions_per_request', v_max_extensions_per_request,
    'max_extension_hours', v_max_extension_hours
  );
END;
$_$;


--
-- Name: get_trust_enforcement_policy(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_trust_enforcement_policy() RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_raw jsonb;
BEGIN
  SELECT value INTO v_raw
  FROM public.platform_settings
  WHERE key = 'trust_enforcement_policy';

  RETURN COALESCE(
    v_raw,
    jsonb_build_object(
      'policy_version', 1,
      'min_sample_size', 10,
      'success_rate_window_days', NULL,
      'appeal_window_days', 14,
      'thresholds', jsonb_build_object(
        'normal_max', 9,
        'warning_max', 19,
        'targeted_restriction_max', 39,
        'transaction_restriction_max', 59,
        'temporary_suspension_max', 79,
        'elevated_review_min', 80
      ),
      'restriction_durations_days', jsonb_build_object(
        'targeted_restriction', 7,
        'transaction_restriction', 14,
        'temporary_suspension', 30
      )
    )
  );
END;
$$;


--
-- Name: guard_admin_role_assignment(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_admin_role_assignment() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_target_user_id uuid;
  v_target_was_legacy_super boolean := false;
BEGIN
  -- Background/service_role migrations (`app_private.actor_id() IS NULL`) remain permitted.
  IF v_actor_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  -- Strictly restrict all admin_roles writes to active super administrators.
  IF NOT public.is_super_admin() THEN
    RAISE EXCEPTION 'FORBIDDEN: only active super administrators may assign or modify administrative roles.';
  END IF;

  v_target_user_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.user_id ELSE NEW.user_id END;

  -- Anti-escalation & self-lockout protection: no administrator may modify their own role assignment.
  IF v_target_user_id = v_actor_id THEN
    RAISE EXCEPTION 'SELF_ROLE_MODIFICATION_FORBIDDEN: administrators cannot promote, modify, or revoke their own administrative role.';
  END IF;

  IF TG_OP IN ('INSERT', 'UPDATE') THEN
    -- Prevent `roles:manage` or wildcard escalation inside `support_admin` rows
    IF NEW.role = 'support_admin' AND EXISTS (
      SELECT 1
      FROM unnest(COALESCE(NEW.permissions, ARRAY[]::text[])) AS perm
      WHERE lower(btrim(perm)) IN ('roles:manage', '*', 'all')
    ) THEN
      RAISE EXCEPTION 'ESCALATION_FORBIDDEN: support_admin cannot be granted roles:manage or wildcard permissions.';
    END IF;
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.is_active = true AND NEW.role <> 'super_admin' THEN
      SELECT (p.role = 'admin' AND p.is_active = true AND p.account_status = 'active')
      INTO v_target_was_legacy_super
      FROM public.profiles p
      WHERE p.id = NEW.user_id;

      IF COALESCE(v_target_was_legacy_super, false)
         AND app_private.count_active_super_admins(NEW.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote the last active super administrator.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF NEW.user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: admin_roles.user_id cannot be reassigned to another user.';
    END IF;

    IF OLD.role = 'super_admin'
       AND OLD.is_active = true
       AND (NEW.role <> 'super_admin' OR NEW.is_active = false) THEN
      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot demote or deactivate the last active super administrator.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF OLD.role = 'super_admin' AND OLD.is_active = true THEN
      IF app_private.count_active_super_admins(OLD.user_id) = 0 THEN
        RAISE EXCEPTION 'LAST_SUPER_ADMIN_PROTECTED: cannot delete the last active super administrator.';
      END IF;
    END IF;

    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: guard_identity_audit_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_identity_audit_immutable() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  RAISE EXCEPTION 'FORBIDDEN: provider_identity_audit_logs is append-only and immutable.';
END;
$$;


--
-- Name: guard_platform_settings_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_platform_settings_mutation() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_wp06_ctx text := COALESCE(current_setting('app.wp06_rpc_context', true), '');
BEGIN
  IF v_uid IS NOT NULL THEN
    IF NEW.key = 'trust_enforcement_policy' THEN
      IF NOT (
        public.has_admin_permission('trust:approve')
        AND (v_wp06_ctx = 'update_trust_policy' OR public.is_super_admin())
      ) THEN
        RAISE EXCEPTION 'FORBIDDEN: trust_enforcement_policy may only be modified via admin_update_trust_enforcement_policy by a trust:approve administrator.';
      END IF;
    ELSIF NEW.key = 'dispute_resolution_policy' THEN
      IF NOT public.has_admin_permission('disputes:resolve') THEN
        RAISE EXCEPTION 'FORBIDDEN: dispute_resolution_policy requires disputes:resolve permission.';
      END IF;
    ELSIF NEW.key = 'identity_screening_policy' THEN
      IF NOT (public.is_super_admin() OR (public.has_identity_review_permission() AND public.can_manage_platform_settings())) THEN
        RAISE EXCEPTION 'FORBIDDEN: identity_screening_policy requires super_admin or identity:review + settings:manage.';
      END IF;
    ELSE
      IF NOT public.can_manage_platform_settings() THEN
        RAISE EXCEPTION 'Unauthorized: only authorized administrators may modify platform settings.';
      END IF;
    END IF;

    NEW.updated_by := v_uid;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_provider_favorites_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_provider_favorites_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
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


--
-- Name: guard_request_chat_read_states_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_request_chat_read_states_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp02_rpc_context', true), '');
  v_purge_active boolean := current_setting('app.wp02_chat_purge_active', true) = 'true';
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_purge_active OR app_private.actor_id() IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_DELETE: Chat read states are purged automatically when the order closes.';
  END IF;

  IF v_ctx NOT IN ('send_message', 'mark_read') THEN
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_MUTATION: Use mark_order_chat_read RPC to update read state.';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_request_deliveries_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_request_deliveries_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DELIVERY_IMMUTABLE: Delivery versions cannot be deleted.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF app_private.actor_id() IS NOT NULL AND v_ctx <> 'submit_delivery' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Deliveries must be submitted through submit_request_delivery.';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_REVIEW_IMMUTABLE: Reviewed deliveries cannot be altered.';
  END IF;

  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.submitted_by IS DISTINCT FROM OLD.submitted_by
     OR NEW.version_number IS DISTINCT FROM OLD.version_number
     OR NEW.delivery_mode IS DISTINCT FROM OLD.delivery_mode
     OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.completion_proof_note IS DISTINCT FROM OLD.completion_proof_note
     OR NEW.external_links IS DISTINCT FROM OLD.external_links
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DELIVERY_CONTENT_IMMUTABLE: Submitted delivery artifacts cannot be edited.';
  END IF;

  IF app_private.actor_id() IS NOT NULL AND v_ctx NOT IN ('request_revision', 'confirm_delivery') THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Delivery review state must be updated through authorized RPCs.';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_request_delivery_files_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_request_delivery_files_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' OR TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'DELIVERY_FILE_IMMUTABLE: Committed delivery files are permanently immutable.';
  END IF;

  IF app_private.actor_id() IS NOT NULL AND v_ctx <> 'submit_delivery' THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Delivery files must be attached through submit_request_delivery.';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_request_disputes_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_request_disputes_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'DISPUTE_IMMUTABLE: Dispute records are permanently immutable and cannot be deleted.';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF app_private.actor_id() IS NOT NULL AND v_ctx <> 'open_dispute' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Disputes must be opened via open_request_dispute RPC.';
    END IF;
    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE': immutable core submission columns
  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.opened_by IS DISTINCT FROM OLD.opened_by
     OR NEW.opened_by_role IS DISTINCT FROM OLD.opened_by_role
     OR NEW.reason_category IS DISTINCT FROM OLD.reason_category
     OR NEW.summary IS DISTINCT FROM OLD.summary
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'DISPUTE_CONTENT_IMMUTABLE: Core dispute submission details cannot be altered.';
  END IF;

  IF OLD.status IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed') THEN
    IF v_ctx = 'appeal_dispute' AND NEW.status = 'appealed' THEN
      -- Original resolution metadata stays immutable while appeal opens
      IF NEW.resolution_outcome IS DISTINCT FROM OLD.resolution_outcome
         OR NEW.resolution_note IS DISTINCT FROM OLD.resolution_note
         OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by
         OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
        RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: Original resolution cannot be altered when opening an appeal.';
      END IF;
      RETURN NEW;
    END IF;

    -- Otherwise only `preserve_evidence_hold` toggle via `set_evidence_hold` is permitted
    IF NEW.status IS DISTINCT FROM OLD.status
       OR NEW.resolution_outcome IS DISTINCT FROM OLD.resolution_outcome
       OR NEW.resolution_note IS DISTINCT FROM OLD.resolution_note
       OR NEW.resolved_by IS DISTINCT FROM OLD.resolved_by
       OR NEW.resolved_at IS DISTINCT FROM OLD.resolved_at THEN
      RAISE EXCEPTION 'DISPUTE_ALREADY_RESOLVED: Resolved dispute decisions cannot be altered.';
    END IF;
    IF app_private.actor_id() IS NOT NULL AND v_ctx <> 'set_evidence_hold' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Evidence hold changes must use admin_set_request_evidence_hold RPC.';
    END IF;
  ELSIF OLD.status = 'appealed' THEN
    IF app_private.actor_id() IS NOT NULL AND v_ctx NOT IN ('decide_appeal', 'manage_dispute', 'participant_response', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Appealed dispute updates must execute via authorized dispute appeal RPCs.';
    END IF;
  ELSE
    -- Active WP05 statuses: submitted, open, awaiting_response, under_review, awaiting_evidence
    IF app_private.actor_id() IS NOT NULL AND v_ctx NOT IN (
      'manage_dispute',
      'participant_response',
      'resolve_dispute',
      'set_evidence_hold'
    ) THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute updates must execute via authorized dispute RPCs.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_request_messages_integrity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_request_messages_integrity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_ctx text := COALESCE(current_setting('app.wp02_rpc_context', true), '');
  v_purge_active boolean := current_setting('app.wp02_chat_purge_active', true) = 'true';
  v_req_status text;
  v_customer_id uuid;
  v_provider_user_id uuid;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'IMMUTABLE_CHAT_MESSAGE: Order chat messages cannot be edited after creation.';
  END IF;

  IF TG_OP = 'DELETE' THEN
    IF v_purge_active OR app_private.actor_id() IS NULL THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_DELETE: Order chat messages are purged automatically when the order closes.';
  END IF;

  -- TG_OP = 'INSERT'
  IF v_ctx <> 'send_message' THEN
    RAISE EXCEPTION 'FORBIDDEN_DIRECT_INSERT: Use send_order_chat_message RPC to send order chat messages.';
  END IF;

  SELECT sr.status, sr.customer_id, pp.user_id
  INTO v_req_status, v_customer_id, v_provider_user_id
  FROM public.service_requests sr
  LEFT JOIN public.provider_profiles pp
    ON pp.id = sr.provider_id
  WHERE sr.id = NEW.request_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  IF NOT public.is_open_order_chat_status(v_req_status) THEN
    RAISE EXCEPTION 'ORDER_CHAT_CLOSED: Order chat is permanently closed for terminal orders.';
  END IF;

  IF NEW.sender_id IS DISTINCT FROM v_customer_id
     AND NEW.sender_id IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Sender is not an authorized participant of this order.';
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_review_moderation_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_review_moderation_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_is_owner boolean := false;
  v_can_moderate boolean := false;
  v_content_changed boolean := false;
  v_moderation_changed boolean := false;
BEGIN
  -- Background migrations / service_role calls (`app_private.actor_id() IS NULL`) remain permitted.
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  v_is_owner := (OLD.customer_id = v_actor_id);
  v_can_moderate := public.has_admin_permission('reviews:manage');

  v_content_changed := (
    NEW.id IS DISTINCT FROM OLD.id
    OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
    OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
    OR NEW.service_request_id IS DISTINCT FROM OLD.service_request_id
    OR NEW.rating IS DISTINCT FROM OLD.rating
    OR NEW.comment IS DISTINCT FROM OLD.comment
    OR NEW.created_at IS DISTINCT FROM OLD.created_at
  );

  v_moderation_changed := (
    NEW.is_visible IS DISTINCT FROM OLD.is_visible
    OR NEW.moderated_by IS DISTINCT FROM OLD.moderated_by
    OR NEW.moderated_at IS DISTINCT FROM OLD.moderated_at
    OR NEW.moderation_reason IS DISTINCT FROM OLD.moderation_reason
  );

  IF NOT v_is_owner THEN
    IF NOT v_can_moderate THEN
      RAISE EXCEPTION 'FORBIDDEN: reviews:manage permission required to moderate reviews.';
    END IF;

    IF v_content_changed THEN
      RAISE EXCEPTION 'FORBIDDEN: administrators may only update review moderation fields (is_visible, moderated_by, moderated_at, moderation_reason) and cannot alter rating, comment, or ownership fields.';
    END IF;

    RETURN NEW;
  END IF;

  -- Review author path: never allow touching moderation fields unless authorized
  -- AND never allow combining content edits with moderation changes in one update.
  IF v_moderation_changed THEN
    IF NOT v_can_moderate THEN
      RAISE EXCEPTION 'FORBIDDEN: review authors cannot modify moderation visibility or metadata.';
    END IF;
    IF v_content_changed THEN
      RAISE EXCEPTION 'FORBIDDEN: moderation actions cannot alter original review rating, comment, or ownership fields.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_service_request_trust_metric_flags(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_service_request_trust_metric_flags() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_role text := app_private.actor_class();
  v_is_authorized boolean := (
    public.has_admin_permission('trust:manage')
    OR public.has_admin_permission('disputes:resolve')
  );
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF (COALESCE(NEW.provider_attributable_failure, false) = true
        OR COALESCE(NEW.exclude_from_trust_metrics, false) = true)
       AND NOT v_is_authorized THEN
      RAISE EXCEPTION 'FORBIDDEN: Transaction trust metric attribution flags cannot be set on insert.';
    END IF;
    RETURN NEW;
  END IF;

  IF (NEW.provider_attributable_failure IS DISTINCT FROM OLD.provider_attributable_failure
      OR NEW.exclude_from_trust_metrics IS DISTINCT FROM OLD.exclude_from_trust_metrics)
     AND NOT v_is_authorized THEN
    RAISE EXCEPTION 'FORBIDDEN: Transaction trust metric attribution flags cannot be modified directly.';
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: guard_trust_violation_ledger_immutable(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_trust_violation_ledger_immutable() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'LEDGER_IMMUTABLE: Violation ledger entries cannot be deleted. Use an auditable reversal entry.';
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF current_setting('app.wp06_rpc_context', true) NOT IN ('approve_violation', 'appeal_violation', 'decide_appeal') THEN
      RAISE EXCEPTION 'LEDGER_IMMUTABLE: Historical violation ledger entries cannot be modified directly.';
    END IF;

    IF NEW.subject_user_id IS DISTINCT FROM OLD.subject_user_id
       OR NEW.entry_kind IS DISTINCT FROM OLD.entry_kind
       OR NEW.reverses_entry_id IS DISTINCT FROM OLD.reverses_entry_id
       OR NEW.violation_category IS DISTINCT FROM OLD.violation_category
       OR NEW.severity IS DISTINCT FROM OLD.severity
       OR NEW.points IS DISTINCT FROM OLD.points
       OR NEW.policy_version IS DISTINCT FROM OLD.policy_version
       OR NEW.evidence_reference IS DISTINCT FROM OLD.evidence_reference
       OR NEW.findings_summary IS DISTINCT FROM OLD.findings_summary
       OR NEW.participant_visible_reason IS DISTINCT FROM OLD.participant_visible_reason
       OR NEW.decision_maker_id IS DISTINCT FROM OLD.decision_maker_id
       OR NEW.effective_at IS DISTINCT FROM OLD.effective_at THEN
      RAISE EXCEPTION 'LEDGER_IMMUTABLE: Core historical violation fields are strictly immutable.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: guard_wp05_append_only_record(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_wp05_append_only_record() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  RAISE EXCEPTION 'IMMUTABLE_AUDIT_RECORD: Case timeline entries, evidence records, and safety report events cannot be updated or deleted.';
END;
$$;


--



--



--
-- Name: handle_review_created_notification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_review_created_notification() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider_user_id uuid;
  v_provider_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_title text;
  v_message text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  IF v_provider_user_id IS NULL THEN
    RETURN NEW;
  END IF;

  SELECT p.preferred_locale
  INTO v_provider_locale
  FROM public.profiles p
  WHERE p.id = v_provider_user_id;
  v_provider_locale := COALESCE(v_provider_locale, 'ar');

  SELECT NULLIF(btrim(s.title_ar), ''), NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.service_requests sr
  JOIN public.services s ON s.id = sr.service_id
  WHERE sr.id = NEW.service_request_id;

  v_service_title := CASE
    WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'الخدمة')
  END;

  IF v_provider_locale = 'en' THEN
    v_title := 'New review on a completed service';
    v_message := format('The client left a %s/5 review on your "%s" request.', NEW.rating, v_service_title);
  ELSE
    v_title := 'تقييم جديد على خدمة مكتملة';
    v_message := format('أضاف العميل تقييماً (%s/5) على طلب خدمة "%s".', NEW.rating, v_service_title);
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.notifications n
    WHERE n.recipient_id = v_provider_user_id
      AND n.type = 'review_received'
      AND n.related_entity_id = NEW.service_request_id
      AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
  ) THEN
    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_provider_user_id,
      'review_received',
      v_title,
      v_message,
      NEW.service_request_id,
      false
    );
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: handle_service_request_notification(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_service_request_notification() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_provider_user_id uuid;
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_customer_locale text := 'ar';
  v_provider_locale text := 'ar';
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
  v_is_system_auto_cancel boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_admin_reason text;
  v_revision_reason text := NULLIF(btrim(COALESCE(current_setting('app.wp01_revision_reason', true), '')), '');
  v_delivery_ver text := NULLIF(current_setting('app.wp01_delivery_version', true), '');
  v_days_label_ar text;
  v_days_label_en text;
  v_customer_service_title text;
  v_provider_service_title text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = NEW.service_id;

  v_service_title := COALESCE(v_service_title_ar, 'خدمة');

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = NEW.customer_id;

  IF v_provider_user_id IS NOT NULL THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_provider_locale
    FROM public.profiles p
    WHERE p.id = v_provider_user_id;
  END IF;

  v_customer_service_title := CASE
    WHEN v_customer_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
  END;

  v_provider_service_title := CASE
    WHEN v_provider_locale = 'en' THEN COALESCE(v_service_title_en, v_service_title_ar, 'Service')
    ELSE COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
  END;

  -- Event A: Provider receives a new service request
  IF TG_OP = 'INSERT' THEN
    IF v_provider_user_id IS NULL THEN
      RETURN NEW;
    END IF;

    v_recipient_id := v_provider_user_id;
    v_notif_type := 'request_received';
    IF v_provider_locale = 'en' THEN
      v_title := 'New service request';
      v_message := format('You received a new request for "%s". Review the details and respond.', v_provider_service_title);
    ELSE
      v_title := 'طلب خدمة جديد';
      v_message := format('وصلك طلب جديد على خدمة "%s". يمكنك مراجعة التفاصيل والرد على الطلب.', v_provider_service_title);
    END IF;

    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = NEW.id
        AND n.created_at >= timezone('utc', now()) - interval '5 minutes'
    ) THEN
      INSERT INTO public.notifications (
        recipient_id, type, title, message, related_entity_id, is_read
      ) VALUES (
        v_recipient_id, v_notif_type, v_title, left(v_message, 1000), NEW.id, false
      );
    END IF;

    RETURN NEW;
  END IF;

  -- Event B: Request status updated
  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_is_system_auto_cancel := (
      app_private.actor_id() IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    v_is_admin_force_cancel := (
      app_private.actor_id() IS NOT NULL
      AND NEW.status = 'cancelled'
      AND current_setting('app.admin_force_cancel_active', true) = 'true'
      AND public.has_admin_permission('requests:manage')
    );

    -- B1: System automatic expiration
    IF v_is_system_auto_cancel THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_days_label_ar := CASE
        WHEN v_auto_cancel_days = 1 THEN 'يوم واحد'
        WHEN v_auto_cancel_days = 2 THEN 'يومين'
        WHEN v_auto_cancel_days BETWEEN 3 AND 10 THEN format('%s أيام', v_auto_cancel_days)
        ELSE format('%s يوماً', v_auto_cancel_days)
      END;

      v_days_label_en := CASE
        WHEN v_auto_cancel_days = 1 THEN '1 day'
        ELSE format('%s days', v_auto_cancel_days)
      END;

      IF NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = NEW.customer_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_auto_cancelled'
      ) THEN
        IF v_customer_locale = 'en' THEN
          v_title := 'Service request expired automatically';
          v_message := format('Your request for "%s" was automatically cancelled because the provider did not accept it within %s.', v_customer_service_title, v_days_label_en);
        ELSE
          v_title := 'تم إلغاء طلب الخدمة تلقائياً';
          v_message := format('تم إلغاء طلبك لخدمة "%s" تلقائياً لانتهاء مدة الانتظار (%s) دون قبول مقدم الخدمة.', v_customer_service_title, v_days_label_ar);
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (NEW.customer_id, 'request_auto_cancelled', v_title, left(v_message, 1000), NEW.id, false);
      END IF;

      IF v_provider_user_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.notifications n
        WHERE n.recipient_id = v_provider_user_id
          AND n.related_entity_id = NEW.id
          AND n.type = 'request_cancelled'
      ) THEN
        IF v_provider_locale = 'en' THEN
          v_title := 'Pending service request expired';
          v_message := format('A pending request for "%s" was automatically cancelled because it was not accepted within %s.', v_provider_service_title, v_days_label_en);
        ELSE
          v_title := 'انتهاء صلاحية طلب خدمة معلق';
          v_message := format('تم إلغاء الطلب المعلّق على خدمة "%s" تلقائياً لعدم قبوله خلال مدة الانتظار (%s).', v_provider_service_title, v_days_label_ar);
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (v_provider_user_id, 'request_cancelled', v_title, left(v_message, 1000), NEW.id, false);
      END IF;

      RETURN NEW;
    END IF;

    -- B2: Administrative Emergency Force Cancel
    IF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');

      IF v_customer_locale = 'en' THEN
        v_title := 'Service request cancelled by administration';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format('Your service request for "%s" was cancelled by platform administration. Reason: %s', v_customer_service_title, v_admin_reason)
            ELSE format('Your service request for "%s" was cancelled by platform administration.', v_customer_service_title)
          END, 1000
        );
      ELSE
        v_title := 'تم إلغاء طلب الخدمة من قبل الإدارة';
        v_message := left(
          CASE
            WHEN v_admin_reason IS NOT NULL THEN format('قامت إدارة المنصة بإلغاء طلبك لخدمة "%s". السبب: %s', v_customer_service_title, v_admin_reason)
            ELSE format('قامت إدارة المنصة بإلغاء طلبك لخدمة "%s".', v_customer_service_title)
          END, 1000
        );
      END IF;

      INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
      VALUES (NEW.customer_id, 'request_status_changed', v_title, v_message, NEW.id, false);

      IF v_provider_user_id IS NOT NULL AND v_provider_user_id <> NEW.customer_id THEN
        IF v_provider_locale = 'en' THEN
          v_title := 'Service request cancelled by administration';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format('A service request for "%s" was cancelled by platform administration. Reason: %s', v_provider_service_title, v_admin_reason)
              ELSE format('A service request for "%s" was cancelled by platform administration.', v_provider_service_title)
            END, 1000
          );
        ELSE
          v_title := 'تم إلغاء طلب خدمة من قبل الإدارة';
          v_message := left(
            CASE
              WHEN v_admin_reason IS NOT NULL THEN format('قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s". السبب: %s', v_provider_service_title, v_admin_reason)
              ELSE format('قامت إدارة المنصة بإلغاء الطلب المرتبط بخدمة "%s".', v_provider_service_title)
            END, 1000
          );
        END IF;

        INSERT INTO public.notifications (recipient_id, type, title, message, related_entity_id, is_read)
        VALUES (v_provider_user_id, 'request_cancelled', v_title, v_message, NEW.id, false);
      END IF;

      RETURN NEW;
    END IF;

    -- B3: Standard participant-driven lifecycle transitions
    IF NEW.status = 'cancelled' THEN
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'request_cancelled';
      IF v_provider_locale = 'en' THEN
        v_title := 'Service request cancelled';
        v_message := format('The customer cancelled the request for "%s".', v_provider_service_title);
      ELSE
        v_title := 'تم إلغاء طلب الخدمة';
        v_message := format('قام العميل بإلغاء الطلب المتعلق بخدمة "%s".', v_provider_service_title);
      END IF;

    ELSIF NEW.status = 'accepted' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_accepted';
      IF v_customer_locale = 'en' THEN
        v_title := 'Your request was accepted';
        v_message := format('The provider accepted your request for "%s". Review and approve the financial agreement next.', v_customer_service_title);
      ELSE
        v_title := 'تم قبول طلبك';
        v_message := format('وافق مقدم الخدمة على طلبك لخدمة "%s". يمكنك مراجعة الاتفاق المالي والموافقة عليه للبدء.', v_customer_service_title);
      END IF;

    ELSIF NEW.status = 'rejected' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_rejected';
      IF v_customer_locale = 'en' THEN
        v_title := 'Service request declined';
        v_message := format('The provider was unable to accept your request for "%s".', v_customer_service_title);
      ELSE
        v_title := 'تحديث حول طلب الخدمة';
        v_message := format('اعتذر مقدم الخدمة عن قبول طلبك لخدمة "%s".', v_customer_service_title);
      END IF;

    ELSIF NEW.status = 'in_progress' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_in_progress';
      IF v_customer_locale = 'en' THEN
        v_title := CASE WHEN OLD.status = 'revision_requested' THEN 'Work resumed on your revisions' ELSE 'Your request is now in progress' END;
        v_message := CASE
          WHEN OLD.status = 'revision_requested' THEN format('The provider resumed work on your revision notes for "%s".', v_customer_service_title)
          ELSE format('The provider has started working on your request for "%s".', v_customer_service_title)
        END;
      ELSE
        v_title := CASE WHEN OLD.status = 'revision_requested' THEN 'استئناف العمل على التعديلات' ELSE 'طلبك قيد التنفيذ الآن' END;
        v_message := CASE
          WHEN OLD.status = 'revision_requested' THEN format('استأنف مقدم الخدمة العمل لتنفيذ التعديلات المطلوبة على خدمة "%s".', v_customer_service_title)
          ELSE format('بدأ مقدم الخدمة العمل على طلبك لخدمة "%s".', v_customer_service_title)
        END;
      END IF;

    ELSIF NEW.status = 'delivered' THEN
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_delivered';
      IF v_customer_locale = 'en' THEN
        v_title := 'Work delivery submitted for your review';
        v_message := format(
          'The provider submitted delivery%s for "%s". Review the work to confirm receipt or request revisions.',
          CASE WHEN v_delivery_ver IS NOT NULL THEN ' #' || v_delivery_ver ELSE '' END,
          v_customer_service_title
        );
      ELSE
        v_title := 'تم تسليم العمل وبانتظار مراجعتك';
        v_message := format(
          'قدّم مقدم الخدمة التسليم%s لخدمة "%s". يرجى مراجعة العمل لتأكيد الاستلام أو طلب تعديلات.',
          CASE WHEN v_delivery_ver IS NOT NULL THEN ' رقم ' || v_delivery_ver ELSE '' END,
          v_customer_service_title
        );
      END IF;

    ELSIF NEW.status = 'revision_requested' THEN
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'delivery_revision_requested';
      IF v_provider_locale = 'en' THEN
        v_title := 'Customer requested delivery revisions';
        v_message := left(
          CASE
            WHEN v_revision_reason IS NOT NULL THEN format('The customer requested revisions on "%s": %s', v_provider_service_title, v_revision_reason)
            ELSE format('The customer requested revisions on your delivery for "%s".', v_provider_service_title)
          END, 1000
        );
      ELSE
        v_title := 'طلب العميل تعديلات على التسليم';
        v_message := left(
          CASE
            WHEN v_revision_reason IS NOT NULL THEN format('طلب العميل تعديلات على تسليم خدمة "%s": %s', v_provider_service_title, v_revision_reason)
            ELSE format('طلب العميل تعديلات على تسليم خدمة "%s".', v_provider_service_title)
          END, 1000
        );
      END IF;

    ELSIF NEW.status = 'completed' THEN
      -- Customer confirmed delivery receipt -> notify the provider (`delivery_confirmed` -> /provider/requests/[id])
      IF v_provider_user_id IS NULL THEN RETURN NEW; END IF;
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'delivery_confirmed';
      IF v_provider_locale = 'en' THEN
        v_title := 'Customer confirmed delivery — Order completed';
        v_message := format('The customer confirmed receipt of your work for "%s" and marked the order completed.', v_provider_service_title);
      ELSE
        v_title := 'أكد العميل الاستلام واكتمل الطلب';
        v_message := format('أكد العميل استلام العمل لخدمة "%s" وتم إكمال الطلب بنجاح.', v_provider_service_title);
      END IF;

    ELSE
      v_recipient_id := NEW.customer_id;
      v_notif_type := 'request_status_changed';
      v_title := 'تحديث حالة الطلب';
      v_message := format('تم تحديث حالة طلبك لخدمة "%s".', v_customer_service_title);
    END IF;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_recipient_id, v_notif_type, left(v_title, 250), left(v_message, 1000), NEW.id, false
    );
  END IF;

  RETURN NEW;
END;
$_$;


--
-- Name: handle_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.updated_at := timezone('utc', now());
  RETURN NEW;
END;
$$;


--
-- Name: has_admin_permission(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_admin_permission(p_permission text) RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_perm text := lower(btrim(COALESCE(p_permission, '')));
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_any_role_row boolean := false;
  v_has_active_role_row boolean := false;
  v_has_permission boolean := false;
  v_allowed_sensitive_perms text[];
BEGIN
  IF v_uid IS NULL OR v_perm = '' THEN
    RETURN false;
  END IF;

  IF v_perm = 'roles:manage' THEN
    RETURN public.is_super_admin();
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid
  ) INTO v_has_any_role_row;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid AND ar.is_active = true
  ) INTO v_has_active_role_row;

  -- Revoked explicit admin_roles row NEVER falls back to legacy profile admin
  IF COALESCE(v_has_any_role_row, false) AND NOT COALESCE(v_has_active_role_row, false) THEN
    RETURN false;
  END IF;

  IF v_perm IN (
    'identity:review',
    'disputes:read',
    'disputes:manage',
    'disputes:resolve',
    'reports:read',
    'reports:manage',
    'trust:read',
    'trust:manage',
    'trust:approve'
  ) THEN
    IF public.is_super_admin() THEN
      RETURN true;
    END IF;

    IF v_perm = 'identity:review' THEN
      v_allowed_sensitive_perms := ARRAY['identity:review'];
    ELSIF v_perm = 'disputes:read' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:read', 'disputes:manage', 'disputes:resolve'];
    ELSIF v_perm = 'disputes:manage' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:manage', 'disputes:resolve'];
    ELSIF v_perm = 'disputes:resolve' THEN
      v_allowed_sensitive_perms := ARRAY['disputes:resolve'];
    ELSIF v_perm = 'reports:read' THEN
      v_allowed_sensitive_perms := ARRAY['reports:read', 'reports:manage'];
    ELSIF v_perm = 'reports:manage' THEN
      v_allowed_sensitive_perms := ARRAY['reports:manage'];
    ELSIF v_perm = 'trust:read' THEN
      v_allowed_sensitive_perms := ARRAY['trust:read', 'trust:manage', 'trust:approve'];
    ELSIF v_perm = 'trust:manage' THEN
      v_allowed_sensitive_perms := ARRAY['trust:manage', 'trust:approve'];
    ELSIF v_perm = 'trust:approve' THEN
      v_allowed_sensitive_perms := ARRAY['trust:approve'];
    END IF;

    IF COALESCE(v_has_active_role_row, false) THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = v_uid
          AND ar.is_active = true
          AND ar.role IN ('admin', 'support_admin')
          AND EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) = ANY(v_allowed_sensitive_perms)
          )
      ) INTO v_has_permission;

      RETURN COALESCE(v_has_permission, false);
    END IF;

    RETURN false;
  END IF;

  IF COALESCE(v_has_active_role_row, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND (
          ar.role IN ('super_admin', 'admin')
          OR EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) IN ('*', 'all', v_perm)
               OR (
                 position(':' IN v_perm) > 0
                 AND split_part(v_perm, ':', 2) = 'read'
                 AND lower(btrim(perm)) = split_part(v_perm, ':', 1) || ':manage'
               )
          )
        )
    ) INTO v_has_permission;

    RETURN COALESCE(v_has_permission, false);
  END IF;

  RETURN (v_profile_role = 'admin');
END;
$$;


--
-- Name: has_identity_review_permission(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.has_identity_review_permission() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.has_admin_permission('identity:review');
$$;


--
-- Name: is_account_active(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_account_active(check_user_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'app_private', 'pg_temp'
    AS $$
  SELECT
    check_user_id IS NOT NULL
    AND (
      (
        (select app_private.actor_id()) IS NULL
        AND app_private.actor_class() NOT IN ('authenticated', 'anon')
      )
      OR check_user_id = (select app_private.actor_id())
      OR public.is_active_admin()
    )
    AND app_private.is_account_active(check_user_id);
$$;


--
-- Name: is_active_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_active_admin() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_has_profile_admin boolean := false;
  v_has_explicit_admin boolean := false;
  v_is_active boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    (p.is_active = true AND p.account_status = 'active'),
    (p.role = 'admin' AND p.is_active = true AND p.account_status = 'active')
  INTO v_is_active, v_has_profile_admin
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF COALESCE(v_has_profile_admin, false) THEN
    RETURN true;
  END IF;

  IF COALESCE(v_is_active, false) AND EXISTS (
    SELECT 1
    FROM information_schema.tables
    WHERE table_schema = 'public' AND table_name = 'admin_roles'
  ) THEN
    EXECUTE '
      SELECT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = $1
          AND ar.is_active = true
      )
    ' INTO v_has_explicit_admin USING v_uid;

    IF COALESCE(v_has_explicit_admin, false) THEN
      RETURN true;
    END IF;
  END IF;

  RETURN false;
END;
$_$;


--
-- Name: is_active_request_chat_participant(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_active_request_chat_participant(p_request_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT
    app_private.actor_id() IS NOT NULL
    AND public.is_account_active(app_private.actor_id())
    AND EXISTS (
      SELECT 1
      FROM public.service_requests sr
      LEFT JOIN public.provider_profiles pp
        ON pp.id = sr.provider_id
      WHERE sr.id = p_request_id
        AND (
          sr.customer_id = app_private.actor_id()
          OR pp.user_id = app_private.actor_id()
        )
    );
$$;


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT public.is_active_admin();
$$;


--
-- Name: is_moderator_or_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_moderator_or_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(public.current_user_role() IN ('moderator', 'admin'), false)
    OR public.is_active_admin();
$$;


--
-- Name: is_open_order_chat_status(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_open_order_chat_status(p_status text) RETURNS boolean
    LANGUAGE sql IMMUTABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT p_status IN (
    'pending',
    'accepted',
    'in_progress',
    'delivered',
    'revision_requested'
  );
$$;


--
-- Name: is_request_auto_cancel_enabled(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_request_auto_cancel_enabled() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT COALESCE(
    (
      SELECT (ps.value ->> 'auto_cancel_enabled')::boolean
      FROM public.platform_settings ps
      WHERE ps.key = 'request_policy'
        AND jsonb_typeof(ps.value) = 'object'
        AND jsonb_typeof(ps.value -> 'auto_cancel_enabled') = 'boolean'
    ),
    true
  );
$$;


--
-- Name: is_super_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_super_admin() RETURNS boolean
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_profile_role public.platform_role;
  v_is_active boolean := false;
  v_has_any_role_row boolean := false;
  v_is_explicit_super boolean := false;
BEGIN
  IF v_uid IS NULL THEN
    RETURN false;
  END IF;

  SELECT
    p.role,
    (p.is_active = true AND p.account_status = 'active')
  INTO v_profile_role, v_is_active
  FROM public.profiles p
  WHERE p.id = v_uid;

  IF NOT COALESCE(v_is_active, false) THEN
    RETURN false;
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.admin_roles ar WHERE ar.user_id = v_uid
  ) INTO v_has_any_role_row;

  IF COALESCE(v_has_any_role_row, false) THEN
    SELECT EXISTS (
      SELECT 1
      FROM public.admin_roles ar
      WHERE ar.user_id = v_uid
        AND ar.is_active = true
        AND ar.role = 'super_admin'
    ) INTO v_is_explicit_super;
    RETURN COALESCE(v_is_explicit_super, false);
  END IF;

  RETURN (v_profile_role = 'admin');
END;
$$;


--
-- Name: is_valid_provider_payment_method_identifier(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_valid_provider_payment_method_identifier(p_method_type text, p_identifier text) RETURNS boolean
    LANGUAGE plpgsql IMMUTABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_type text := lower(btrim(COALESCE(p_method_type, '')));
  v_raw text := btrim(COALESCE(p_identifier, ''));
  v_compact text;
  v_digits text;
  v_alnum_len integer;
BEGIN
  IF v_type NOT IN ('kuraimi', 'yemeni_bank', 'exchange_company', 'local_network') THEN
    RETURN false;
  END IF;

  IF char_length(v_raw) < 4 OR char_length(v_raw) > 120 THEN
    RETURN false;
  END IF;

  -- Reject control characters or pure punctuation/symbol placeholders
  IF v_raw ~ '[\r\n\t]' THEN
    RETURN false;
  END IF;

  v_compact := regexp_replace(v_raw, '[\s\-_/.()]+', '', 'g');
  IF char_length(v_compact) < 4 THEN
    RETURN false;
  END IF;

  -- Reject repeated single-character junk (e.g. "000000", "------", "aaaaaa")
  IF v_compact ~ '^(.)\1{3,}$' THEN
    RETURN false;
  END IF;

  v_digits := regexp_replace(v_raw, '[^0-9]+', '', 'g');

  IF v_type = 'kuraimi' THEN
    -- Al-Kuraimi supports numeric account numbers (6..20 digits),
    -- Yemeni mobile/Mfloos numbers ((+|00)?967? 7[01378]xxxxxxx),
    -- or Kuraimi alphanumeric identifiers containing at least 5 digits.
    IF v_raw ~ '^[0-9][0-9\s\-]{5,24}$' AND char_length(v_digits) BETWEEN 6 AND 20 THEN
      RETURN true;
    END IF;
    IF v_compact ~ '^(?:(?:\+|00)?967)?7[01378][0-9]{7}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[A-Za-z0-9][A-Za-z0-9\s\-_]{4,35}$' AND char_length(v_digits) BETWEEN 5 AND 20 THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'yemeni_bank' THEN
    -- Conventional bank account numbers (6..28 digits) OR international IBAN
    IF v_raw ~ '^[0-9][0-9\s\-]{5,34}$' AND char_length(v_digits) BETWEEN 6 AND 28 THEN
      RETURN true;
    END IF;
    IF upper(v_compact) ~ '^[A-Z]{2}[0-9]{2}[A-Z0-9]{11,30}$' THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'local_network' THEN
    -- Yemeni mobile wallets & local networks (Jawali, Jaib, OneCash, Flosak, Cash, etc.):
    -- Yemeni mobile number, 5..20 digit wallet/merchant ID, or structured wallet handle.
    IF v_compact ~ '^(?:(?:\+|00)?967)?7[01378][0-9]{7}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[0-9][0-9\s\-]{4,24}$' AND char_length(v_digits) BETWEEN 5 AND 20 THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[A-Za-z0-9][A-Za-z0-9\s\-_.@]{3,39}$' AND char_length(v_compact) BETWEEN 4 AND 32 THEN
      RETURN true;
    END IF;
    RETURN false;

  ELSIF v_type = 'exchange_company' THEN
    -- Yemeni remittance / exchange firms (Al-Najm, Al-Emtiaz, Al-Busairi, Swed, etc.):
    -- Does NOT require a conventional bank account number — supports recipient phone,
    -- exchange account number, or branch/transfer desk identifier (>= 4 meaningful chars).
    IF v_compact ~ '^\+?[0-9]{7,15}$' THEN
      RETURN true;
    END IF;
    IF v_raw ~ '^[0-9][0-9\s\-]{4,28}$' AND char_length(v_digits) BETWEEN 5 AND 24 THEN
      RETURN true;
    END IF;
    -- Count meaningful Arabic/Latin letters or digits for desk/remittance instructions
    v_alnum_len := char_length(regexp_replace(v_raw, '[^0-9A-Za-z\u0600-\u06FF]+', '', 'g'));
    IF v_alnum_len >= 4 THEN
      RETURN true;
    END IF;
    RETURN false;
  END IF;

  RETURN false;
END;
$_$;


--
-- Name: mark_order_chat_read(uuid, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mark_order_chat_read(p_request_id uuid, p_last_read_message_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_target_msg_id uuid := NULL;
  v_target_read_at timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication is required.';
  END IF;

  IF NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: Account is not active.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR SHARE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid IS DISTINCT FROM v_req.customer_id
     AND v_uid IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only order participants can update their read state.';
  END IF;

  IF NOT public.is_open_order_chat_status(v_req.status) THEN
    RETURN jsonb_build_object(
      'request_id', p_request_id,
      'user_id', v_uid,
      'last_read_message_id', NULL,
      'last_read_at', NULL,
      'closed', true
    );
  END IF;

  IF p_last_read_message_id IS NOT NULL THEN
    SELECT m.id, m.created_at
    INTO v_target_msg_id, v_target_read_at
    FROM public.request_messages m
    WHERE m.id = p_last_read_message_id
      AND m.request_id = p_request_id;
  END IF;

  IF v_target_msg_id IS NULL THEN
    SELECT m.id, m.created_at
    INTO v_target_msg_id, v_target_read_at
    FROM public.request_messages m
    WHERE m.request_id = p_request_id
    ORDER BY m.created_at DESC, m.id DESC
    LIMIT 1;
  END IF;

  IF v_target_read_at IS NULL THEN
    v_target_read_at := timezone('utc', now());
  END IF;

  PERFORM set_config('app.wp02_rpc_context', 'mark_read', true);

  INSERT INTO public.request_chat_read_states (
    request_id,
    user_id,
    last_read_message_id,
    last_read_at,
    updated_at
  )
  VALUES (
    p_request_id,
    v_uid,
    v_target_msg_id,
    v_target_read_at,
    timezone('utc', now())
  )
  ON CONFLICT (request_id, user_id) DO UPDATE
  SET
    last_read_message_id = CASE
      WHEN EXCLUDED.last_read_message_id IS NOT NULL
           AND EXCLUDED.last_read_at >= public.request_chat_read_states.last_read_at
        THEN EXCLUDED.last_read_message_id
      ELSE public.request_chat_read_states.last_read_message_id
    END,
    last_read_at = GREATEST(public.request_chat_read_states.last_read_at, EXCLUDED.last_read_at),
    updated_at = timezone('utc', now());

  -- Clear unread order chat notifications for this caller on this request
  UPDATE public.notifications
  SET is_read = true
  WHERE recipient_id = v_uid
    AND related_entity_id = p_request_id
    AND is_read = false
    AND type IN ('order_message_for_customer', 'order_message_for_provider');

  RETURN jsonb_build_object(
    'request_id', p_request_id,
    'user_id', v_uid,
    'last_read_message_id', v_target_msg_id,
    'last_read_at', v_target_read_at,
    'closed', false
  );
END;
$$;


--
-- Name: mirror_admin_audit_log_to_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mirror_admin_audit_log_to_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  PERFORM app_private.record_admin_activity(
    NEW.admin_id,
    'user',
    NEW.target_user_id::text,
    NEW.action_type,
    jsonb_build_object('account_status', NEW.previous_status),
    jsonb_build_object('account_status', NEW.new_status),
    NEW.reason
  );
  RETURN NEW;
END;
$$;


--
-- Name: mirror_platform_setting_audit_to_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.mirror_platform_setting_audit_to_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF NEW.changed_by IS NOT NULL THEN
    PERFORM app_private.record_admin_activity(
      NEW.changed_by,
      'platform_setting',
      NEW.setting_key,
      'update_platform_setting',
      NEW.previous_value,
      NEW.new_value,
      NULL
    );
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: open_request_dispute(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.open_request_dispute(p_request_id uuid, p_reason_category text, p_summary text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_category text := lower(btrim(COALESCE(p_reason_category, '')));
  v_clean_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_post_completion_days integer := COALESCE((v_policy->>'post_completion_eligibility_days')::integer, 7);
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_dispute_id uuid;
  v_case_number text;
  v_priority text := 'normal';
  v_now timestamptz := timezone('utc', now());
  v_is_blocking boolean := true;
  v_admin_row record;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_category NOT IN (
    'non_delivery',
    'incomplete_delivery',
    'delivery_mismatch',
    'delivery_quality',
    'payment_not_received',
    'payment_evidence_disagreement',
    'payment_disagreement',
    'unjustified_delay',
    'unresponsive_party',
    'unauthorized_cancellation',
    'fraud_or_impersonation',
    'abusive_conduct',
    'other'
  ) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid dispute reason category.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 2000 THEN
    RAISE EXCEPTION 'DISPUTE_SUMMARY_REQUIRED: Please explain the issue clearly (10..2000 characters).';
  END IF;

  -- Lock parent `service_requests` FIRST to prevent race conditions with completion/cancellation
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only the customer or assigned provider of this request can open a transaction dispute.';
  END IF;

  -- Eligibility: active post-acceptance stages OR recently completed/cancelled within configurable window
  IF v_req.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
    v_is_blocking := true;
  ELSIF v_req.status IN ('completed', 'cancelled')
        AND v_req.updated_at >= (v_now - make_interval(days => v_post_completion_days)) THEN
    v_is_blocking := true;
  ELSE
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: This request is not currently eligible for opening a transaction dispute.';
  END IF;

  IF (SELECT count(*) FROM public.request_disputes d_cnt WHERE d_cnt.request_id = v_req.id) >= 3 THEN
    RAISE EXCEPTION 'DISPUTE_LIMIT_REACHED: Maximum number of disputes reached for this transaction.';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true
     OR EXISTS (
       SELECT 1
       FROM public.request_disputes d
       WHERE d.request_id = v_req.id
         AND d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
     ) THEN
    RAISE EXCEPTION 'DISPUTE_ALREADY_OPEN: An active dispute already exists for this request. Please attach additional evidence or a response to the existing case.';
  END IF;

  IF v_clean_category IN ('fraud_or_impersonation', 'abusive_conduct', 'payment_not_received') THEN
    v_priority := 'high';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'open_dispute', true);

  INSERT INTO public.request_disputes (
    request_id,
    opened_by,
    opened_by_role,
    reason_category,
    summary,
    status,
    priority,
    preserve_evidence_hold
  ) VALUES (
    v_req.id,
    v_uid,
    v_actor_role,
    v_clean_category,
    v_clean_summary,
    'submitted',
    v_priority,
    true
  )
  RETURNING id, case_number INTO v_dispute_id, v_case_number;

  INSERT INTO public.dispute_case_entries (
    dispute_id,
    author_id,
    author_role,
    entry_type,
    visibility,
    body,
    metadata
  ) VALUES (
    v_dispute_id,
    v_uid,
    v_actor_role,
    'case_opened',
    'participants_and_admins',
    v_clean_summary,
    jsonb_build_object(
      'reason_category', v_clean_category,
      'request_status_at_open', v_req.status
    )
  );

  UPDATE public.service_requests
  SET
    has_active_dispute = v_is_blocking,
    evidence_preservation_hold = true,
    active_dispute_id = v_dispute_id
  WHERE id = v_req.id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  -- Notify counterparty
  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_counterparty_locale
    FROM public.profiles p
    WHERE p.id = v_counterparty_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE
        WHEN v_actor_role = 'customer' THEN 'dispute_opened_for_provider'
        ELSE 'dispute_opened_for_customer'
      END,
      CASE
        WHEN v_counterparty_locale = 'en' THEN 'Dispute case opened (' || v_case_number || ')'
        ELSE 'تم فتح ملف نزاع على الطلب (' || v_case_number || ')'
      END,
      left(
        CASE
          WHEN v_counterparty_locale = 'en' THEN format(
            'Case %s was opened for "%s". Applicable stage timers are paused and transaction evidence is preserved pending impartial review.',
            v_case_number,
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'تم فتح ملف النزاع رقم %s على طلب خدمة "%s". تم إيقاف المهل المرتبطة مؤقتاً وحفظ كافة الأدلة لحين مراجعة الإدارة.',
            v_case_number,
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  -- Notify authorized dispute-queue administrators (excluding participants for COI safety)
  FOR v_admin_row IN
    SELECT DISTINCT p.id AS admin_id, COALESCE(p.preferred_locale, 'ar') AS locale
    FROM public.profiles p
    LEFT JOIN public.admin_roles ar ON ar.user_id = p.id AND ar.is_active = true
    WHERE p.is_active = true
      AND p.account_status = 'active'
      AND p.id <> v_req.customer_id
      AND (v_provider_user_id IS NULL OR p.id <> v_provider_user_id)
      AND (
        ar.role = 'super_admin'
        OR (ar.id IS NULL AND p.role = 'admin')
        OR (
          ar.role IN ('admin', 'support_admin')
          AND EXISTS (
            SELECT 1
            FROM unnest(COALESCE(ar.permissions, ARRAY[]::text[])) AS perm
            WHERE lower(btrim(perm)) IN ('disputes:read', 'disputes:manage', 'disputes:resolve')
          )
        )
      )
    LIMIT 10
  LOOP
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_admin_row.admin_id,
      'dispute_queue_alert_for_admin',
      CASE
        WHEN v_admin_row.locale = 'en' THEN 'New dispute case in queue: ' || v_case_number
        ELSE 'قضية نزاع جديدة في طابور المراجعة: ' || v_case_number
      END,
      CASE
        WHEN v_admin_row.locale = 'en' THEN format('Case %s (%s) requires administrative review.', v_case_number, v_clean_category)
        ELSE format('القضية %s بانتظار المراجعة الإدارية وتوثيق الأدلة.', v_case_number)
      END,
      v_dispute_id,
      false
    );
  END LOOP;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute_id,
    'case_number', v_case_number,
    'request_id', v_req.id,
    'status', 'submitted',
    'priority', v_priority,
    'has_active_dispute', v_is_blocking,
    'evidence_preservation_hold', true
  );
END;
$$;


--
-- Name: prevent_admin_activity_log_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_admin_activity_log_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  RAISE EXCEPTION 'admin_activity_logs is immutable and cannot be modified or deleted.';
END;
$$;


--
-- Name: prevent_admin_audit_log_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_admin_audit_log_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  RAISE EXCEPTION 'admin_audit_logs is immutable and cannot be modified or deleted.';
END;
$$;


--
-- Name: prevent_duplicate_active_service_request(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_duplicate_active_service_request() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_existing_id uuid;
  v_lock_key bigint;
BEGIN
  IF NEW.customer_id IS NULL
     OR NEW.provider_id IS NULL
     OR NEW.service_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent INSERTs strictly for the same (customer, provider, service) tuple
  v_lock_key := hashtextextended(
    NEW.customer_id::text || ':' || NEW.provider_id::text || ':' || NEW.service_id::text,
    2026120562
  );
  PERFORM pg_advisory_xact_lock(v_lock_key);

  SELECT sr.id
  INTO v_existing_id
  FROM public.service_requests sr
  WHERE sr.customer_id = NEW.customer_id
    AND sr.provider_id = NEW.provider_id
    AND sr.service_id = NEW.service_id
    AND (
      sr.status IN (
        'pending',
        'accepted',
        'in_progress',
        'delivered',
        'revision_requested'
      )
      OR COALESCE(sr.has_active_dispute, false) = true
    )
  ORDER BY sr.created_at DESC
  LIMIT 1;

  IF v_existing_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_ACTIVE_REQUEST:%', v_existing_id
      USING ERRCODE = '23505',
            DETAIL = format(
              'An active service request (%s) already exists for customer %s, provider %s, service %s.',
              v_existing_id,
              NEW.customer_id,
              NEW.provider_id,
              NEW.service_id
            );
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_duplicate_pending_payment_receipt(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_duplicate_pending_payment_receipt() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_existing_pending_id uuid;
  v_req record;
  v_gate jsonb;
  v_remaining_text text;
BEGIN
  -- Only serialize and guard newly submitted pending receipts
  IF NEW.status IS DISTINCT FROM 'pending_review' THEN
    RETURN NEW;
  END IF;

  -- Serialize concurrent receipt inserts for the exact same order atomically
  PERFORM pg_advisory_xact_lock(
    hashtextextended('dalilak_pending_receipt:' || NEW.request_id::text, 2026120563)
  );

  -- Block duplicate pending receipt while a previous receipt is still awaiting provider confirmation
  SELECT pr.id
  INTO v_existing_pending_id
  FROM public.payment_receipts pr
  WHERE pr.request_id = NEW.request_id
    AND pr.status = 'pending_review'
  ORDER BY pr.created_at DESC, pr.id DESC
  LIMIT 1;

  IF v_existing_pending_id IS NOT NULL THEN
    RAISE EXCEPTION 'DUPLICATE_PENDING_RECEIPT:%', v_existing_pending_id
      USING ERRCODE = '23505',
            HINT = 'Wait for the provider to confirm or reject the current pending payment receipt before submitting another one.';
  END IF;

  -- Also enforce full-settlement protection unconditionally (covers direct API and server paths)
  SELECT sr.id, sr.agreement_status, sr.agreement_is_free
  INTO v_req
  FROM public.service_requests sr
  WHERE sr.id = NEW.request_id;

  IF FOUND AND v_req.agreement_status = 'approved' THEN
    IF v_req.agreement_is_free = true THEN
      RAISE EXCEPTION 'FREE_SERVICE_NO_RECEIPT: Transfer receipts are not applicable to free services.'
        USING ERRCODE = '23514';
    END IF;

    v_gate := public.compute_request_payment_gate(NEW.request_id);
    v_remaining_text := v_gate->>'remaining_amount';
    IF v_remaining_text IS NOT NULL AND v_remaining_text::numeric <= 0 THEN
      RAISE EXCEPTION 'PAYMENT_ALREADY_SATISFIED: The agreed transaction amount has already been fully confirmed.'
        USING ERRCODE = '23514';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: prevent_payment_audit_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_payment_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR app_private.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'payment_receipt_audit_logs is strictly append-only and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;


--
-- Name: prevent_platform_setting_audit_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_platform_setting_audit_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR app_private.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'platform_setting_audit_logs is immutable and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;


--
-- Name: prevent_request_status_history_mutation(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_request_status_history_mutation() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'UPDATE' OR app_private.actor_id() IS NOT NULL THEN
    RAISE EXCEPTION 'request_status_history is immutable and cannot be modified or deleted.';
  END IF;
  RETURN OLD;
END;
$$;


--
-- Name: process_transaction_deadlines_and_reminders(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.process_transaction_deadlines_and_reminders(p_batch_limit integer DEFAULT 100) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_limit integer := GREATEST(1, LEAST(COALESCE(p_batch_limit, 100), 250));
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_reminder_hours integer := COALESCE((v_policy->>'reminder_before_hours')::integer, 24);
  v_reminders_sent integer := 0;
  v_overdue_marked integer := 0;
  v_overdue_notified integer := 0;
  v_dispute_sla_overdue integer := 0;
  v_retention_holds_released integer := 0;
  v_rec record;
  v_dispute_rec record;
  v_hold_rec record;
  v_inserted_id uuid;
  v_notif_id uuid;
  v_recipient_id uuid;
  v_recipient_role text;
  v_recipient_locale text;
  v_other_id uuid;
  v_other_role text;
  v_other_locale text;
BEGIN
  -- 1. Select ONLY rows with genuine pending work (eliminates permanent LIMIT-100 starvation!)
  FOR v_rec IN
    SELECT
      sr.id,
      sr.status,
      sr.customer_id,
      pp.user_id AS provider_user_id,
      sr.current_stage_type,
      sr.stage_deadline_at,
      sr.deadline_overdue_at,
      s.title_ar AS service_title_ar,
      NULLIF(btrim(s.title_en), '') AS service_title_en,
      COALESCE(cp.preferred_locale, 'ar') AS customer_locale,
      COALESCE(pp_prof.preferred_locale, 'ar') AS provider_locale
    FROM public.service_requests sr
    INNER JOIN public.provider_profiles pp ON pp.id = sr.provider_id
    INNER JOIN public.services s ON s.id = sr.service_id
    LEFT JOIN public.profiles cp ON cp.id = sr.customer_id
    LEFT JOIN public.profiles pp_prof ON pp_prof.id = pp.user_id
    WHERE sr.status IN ('pending', 'accepted', 'in_progress', 'delivered', 'revision_requested')
      AND sr.current_stage_type IS NOT NULL
      AND sr.stage_deadline_at IS NOT NULL
      AND sr.deadline_paused_at IS NULL
      AND COALESCE(sr.has_active_dispute, false) = false
      AND sr.stage_deadline_at <= (v_now + make_interval(hours => v_reminder_hours))
      AND (
        (
          sr.stage_deadline_at <= v_now
          AND (
            sr.deadline_overdue_at IS NULL
            OR NOT EXISTS (
              SELECT 1
              FROM public.request_deadline_reminders rdr
              WHERE rdr.request_id = sr.id
                AND rdr.stage_type = sr.current_stage_type
                AND rdr.reminder_kind = 'overdue_notice'
                AND rdr.deadline_snapshot_at = sr.stage_deadline_at
                AND rdr.recipient_id = CASE
                  WHEN sr.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery')
                    THEN pp.user_id
                  ELSE sr.customer_id
                END
            )
          )
        )
        OR (
          sr.stage_deadline_at > v_now
          AND NOT EXISTS (
            SELECT 1
            FROM public.request_deadline_reminders rdr
            WHERE rdr.request_id = sr.id
              AND rdr.stage_type = sr.current_stage_type
              AND rdr.reminder_kind = 'before_deadline'
              AND rdr.deadline_snapshot_at = sr.stage_deadline_at
              AND rdr.recipient_id = CASE
                WHEN sr.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery')
                  THEN pp.user_id
                ELSE sr.customer_id
              END
          )
        )
      )
    ORDER BY sr.stage_deadline_at ASC
    LIMIT v_limit
    FOR UPDATE OF sr SKIP LOCKED
  LOOP
    IF v_rec.current_stage_type IN ('provider_response', 'provider_payment_review', 'service_execution', 'revision_delivery') THEN
      v_recipient_id := v_rec.provider_user_id;
      v_recipient_role := 'provider';
      v_recipient_locale := v_rec.provider_locale;
      v_other_id := v_rec.customer_id;
      v_other_role := 'customer';
      v_other_locale := v_rec.customer_locale;
    ELSE
      v_recipient_id := v_rec.customer_id;
      v_recipient_role := 'customer';
      v_recipient_locale := v_rec.customer_locale;
      v_other_id := v_rec.provider_user_id;
      v_other_role := 'provider';
      v_other_locale := v_rec.provider_locale;
    END IF;

    IF v_recipient_id IS NULL THEN
      CONTINUE;
    END IF;

    IF v_rec.stage_deadline_at <= v_now THEN
      IF v_rec.deadline_overdue_at IS NULL THEN
        PERFORM set_config('app.wp04_rpc_context', 'process_deadlines', true);
        UPDATE public.service_requests
        SET deadline_overdue_at = v_now
        WHERE id = v_rec.id;
        PERFORM set_config('app.wp04_rpc_context', '', true);
        v_overdue_marked := v_overdue_marked + 1;
      END IF;

      v_inserted_id := NULL;
      INSERT INTO public.request_deadline_reminders (
        request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
      ) VALUES (
        v_rec.id, v_rec.current_stage_type, 'overdue_notice', v_rec.stage_deadline_at, v_recipient_id
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_recipient_id,
          CASE WHEN v_recipient_role = 'provider' THEN 'deadline_overdue_for_provider' ELSE 'deadline_overdue_for_customer' END,
          CASE WHEN v_recipient_locale = 'en' THEN 'Stage Deadline Overdue' ELSE 'تم تجاوز مهلة المرحلة الحالية' END,
          left(
            CASE
              WHEN v_recipient_locale = 'en' THEN format(
                'The current stage deadline for "%s" has passed. Please take action, request an extension, or request administrative assistance.',
                COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
              )
              ELSE format(
                'انتهت مهلة المرحلة الحالية لطلب خدمة "%s". يرجى اتخاذ الإجراء المطلوب أو طلب تمديد المهلة أو طلب مساعدة إدارية.',
                COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
              )
            END,
            1000
          ),
          v_rec.id,
          false
        )
        RETURNING id INTO v_notif_id;

        UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
        v_overdue_notified := v_overdue_notified + 1;
      END IF;

      IF v_rec.status IN ('accepted', 'in_progress', 'delivered', 'revision_requested')
         AND v_other_id IS NOT NULL AND v_other_id <> v_recipient_id THEN
        v_inserted_id := NULL;
        INSERT INTO public.request_deadline_reminders (
          request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
        ) VALUES (
          v_rec.id, v_rec.current_stage_type, 'overdue_notice', v_rec.stage_deadline_at, v_other_id
        )
        ON CONFLICT DO NOTHING
        RETURNING id INTO v_inserted_id;

        IF v_inserted_id IS NOT NULL THEN
          INSERT INTO public.notifications (
            recipient_id, type, title, message, related_entity_id, is_read
          ) VALUES (
            v_other_id,
            CASE WHEN v_other_role = 'provider' THEN 'deadline_overdue_for_provider' ELSE 'deadline_overdue_for_customer' END,
            CASE WHEN v_other_locale = 'en' THEN 'Order Stage Deadline Overdue' ELSE 'تجاوز مهلة مرحلة في الطلب' END,
            left(
              CASE
                WHEN v_other_locale = 'en' THEN format(
                  'The current stage deadline on "%s" has passed. You may review options for extension, revision, or administrative assistance.',
                  COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
                )
                ELSE format(
                  'انتهت مهلة المرحلة الحالية على طلب خدمة "%s". يمكنك متابعة خيارات التمديد أو التعديل أو طلب المساعدة الإدارية.',
                  COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
                )
              END,
              1000
            ),
            v_rec.id,
            false
          )
          RETURNING id INTO v_notif_id;

          UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
          v_overdue_notified := v_overdue_notified + 1;
        END IF;
      END IF;
    ELSE
      v_inserted_id := NULL;
      INSERT INTO public.request_deadline_reminders (
        request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id
      ) VALUES (
        v_rec.id, v_rec.current_stage_type, 'before_deadline', v_rec.stage_deadline_at, v_recipient_id
      )
      ON CONFLICT DO NOTHING
      RETURNING id INTO v_inserted_id;

      IF v_inserted_id IS NOT NULL THEN
        INSERT INTO public.notifications (
          recipient_id, type, title, message, related_entity_id, is_read
        ) VALUES (
          v_recipient_id,
          CASE WHEN v_recipient_role = 'provider' THEN 'deadline_reminder_for_provider' ELSE 'deadline_reminder_for_customer' END,
          CASE WHEN v_recipient_locale = 'en' THEN 'Upcoming Stage Deadline Reminder' ELSE 'تذكير بقرب انتهاء مهلة المرحلة' END,
          left(
            CASE
              WHEN v_recipient_locale = 'en' THEN format(
                'Reminder: the current stage deadline for "%s" is approaching soon. Review the order to stay on schedule.',
                COALESCE(v_rec.service_title_en, v_rec.service_title_ar, 'Service')
              )
              ELSE format(
                'تذكير: تقترب مهلة المرحلة الحالية لطلب خدمة "%s" من الانتهاء قريباً. يرجى مراجعة الطلب واتخاذ الإجراء المناسب.',
                COALESCE(v_rec.service_title_ar, v_rec.service_title_en, 'خدمة')
              )
            END,
            1000
          ),
          v_rec.id,
          false
        )
        RETURNING id INTO v_notif_id;

        UPDATE public.request_deadline_reminders SET notification_id = v_notif_id WHERE id = v_inserted_id;
        v_reminders_sent := v_reminders_sent + 1;
      END IF;
    END IF;
  END LOOP;

  -- 2. Track unpaused administrative dispute handling SLA targets across ALL WP05 active/appealed statuses
  FOR v_dispute_rec IN
    SELECT d.id, d.request_id, d.admin_handling_deadline_at
    FROM public.request_disputes d
    WHERE d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
      AND d.admin_handling_deadline_at IS NOT NULL
      AND d.admin_handling_deadline_at <= v_now
      AND d.admin_handling_overdue_at IS NULL
    ORDER BY d.admin_handling_deadline_at ASC
    LIMIT v_limit
    FOR UPDATE OF d SKIP LOCKED
  LOOP
    PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);
    UPDATE public.request_disputes
    SET admin_handling_overdue_at = v_now
    WHERE id = v_dispute_rec.id;
    PERFORM set_config('app.wp03_rpc_context', '', true);
    v_dispute_sla_overdue := v_dispute_sla_overdue + 1;
  END LOOP;

  -- 3. Auto-release expired `retention_release_at` holds on closed orders (lawful ephemeral chat-only purge)
  FOR v_hold_rec IN
    SELECT sr.id
    FROM public.service_requests sr
    WHERE sr.status IN ('completed', 'rejected', 'cancelled')
      AND COALESCE(sr.evidence_preservation_hold, false) = true
      AND COALESCE(sr.has_active_dispute, false) = false
      AND EXISTS (
        SELECT 1 FROM public.request_disputes d0
        WHERE d0.request_id = sr.id
          AND d0.retention_release_at IS NOT NULL
          AND d0.retention_release_at <= v_now
      )
      AND NOT EXISTS (
        SELECT 1 FROM public.request_disputes d1
        WHERE d1.request_id = sr.id
          AND (
            d1.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
            OR d1.appeal_status = 'pending'
            OR (d1.preserve_evidence_hold = true AND (d1.retention_release_at IS NULL OR d1.retention_release_at > v_now))
          )
      )
    LIMIT v_limit
    FOR UPDATE OF sr SKIP LOCKED
  LOOP
    PERFORM set_config('app.wp03_rpc_context', 'set_evidence_hold', true);
    UPDATE public.request_disputes
    SET preserve_evidence_hold = false
    WHERE request_id = v_hold_rec.id
      AND preserve_evidence_hold = true
      AND retention_release_at IS NOT NULL
      AND retention_release_at <= v_now;

    UPDATE public.service_requests
    SET evidence_preservation_hold = false
    WHERE id = v_hold_rec.id;
    PERFORM set_config('app.wp03_rpc_context', '', true);
    v_retention_holds_released := v_retention_holds_released + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'executed_at', v_now,
    'batch_limit', v_limit,
    'reminders_sent', v_reminders_sent,
    'overdue_marked', v_overdue_marked,
    'overdue_notified', v_overdue_notified,
    'dispute_sla_overdue', v_dispute_sla_overdue,
    'retention_holds_released', v_retention_holds_released
  );
END;
$$;


--
-- Name: propose_request_financial_agreement(uuid, text, numeric, text, numeric, text, boolean, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.propose_request_financial_agreement(p_request_id uuid, p_payment_timing text, p_agreed_amount numeric, p_agreed_currency text, p_upfront_required_amount numeric DEFAULT 0, p_payment_terms_note text DEFAULT NULL::text, p_is_free boolean DEFAULT false, p_execution_duration_hours integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_clean_timing text := lower(btrim(COALESCE(p_payment_timing, '')));
  v_clean_currency text := upper(btrim(COALESCE(p_agreed_currency, 'YER')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_payment_terms_note, '')), '');
  v_clean_amount numeric(12, 2);
  v_clean_upfront numeric(12, 2) := 0;
  v_clean_duration_hours integer := p_execution_duration_hours;
  v_next_version integer;
  v_has_confirmed_receipt boolean := false;
  v_customer_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_gate jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_duration_hours IS NOT NULL AND (v_clean_duration_hours < 1 OR v_clean_duration_hours > 4320) THEN
    RAISE EXCEPTION 'INVALID_EXECUTION_DURATION: Agreed execution duration must be between 1 and 4320 hours.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id <> v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can propose financial agreement terms.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'in_progress') THEN
    RAISE EXCEPTION 'INVALID_REQUEST_STATUS: Financial agreements can only be proposed while the request is accepted.';
  END IF;

  IF v_req.agreement_status = 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_ALREADY_APPROVED: Approved financial agreements cannot be modified unilaterally.';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.payment_receipts pr
    WHERE pr.request_id = v_req.id
      AND pr.status = 'confirmed'
  ) INTO v_has_confirmed_receipt;

  IF v_has_confirmed_receipt THEN
    RAISE EXCEPTION 'AGREEMENT_LOCKED_BY_CONFIRMED_RECEIPT: Financial terms cannot be modified after a payment receipt has been confirmed.';
  END IF;

  IF v_clean_currency NOT IN ('YER', 'SAR', 'USD') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported currency code.';
  END IF;

  IF v_clean_timing NOT IN ('upfront_full', 'partial_deposit', 'upon_completion', 'free_service') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Unsupported payment timing model.';
  END IF;

  IF v_clean_timing = 'free_service' THEN
    IF COALESCE(p_is_free, false) IS NOT TRUE THEN
      RAISE EXCEPTION 'FREE_SERVICE_CONFIRMATION_REQUIRED: Free services must be explicitly confirmed.';
    END IF;
    v_clean_amount := 0::numeric(12, 2);
    v_clean_upfront := 0::numeric(12, 2);
  ELSE
    IF COALESCE(p_is_free, false) IS TRUE THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: Non-free timing models cannot be flagged as free.';
    END IF;

    IF v_req.delivery_type = 'remote'
       AND NOT public.provider_has_valid_active_payment_method(v_req.provider_id) THEN
      RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Paid remote transactions require at least one valid active payment-receiving method.';
    END IF;

    IF p_agreed_amount IS NULL OR p_agreed_amount <= 0 OR p_agreed_amount > 999999999 THEN
      RAISE EXCEPTION 'INVALID_AMOUNT: Agreed amount must be greater than zero.';
    END IF;

    v_clean_amount := ROUND(p_agreed_amount::numeric, 2);

    IF v_clean_timing = 'upfront_full' THEN
      v_clean_upfront := v_clean_amount;
    ELSIF v_clean_timing = 'upon_completion' THEN
      v_clean_upfront := 0::numeric(12, 2);
    ELSIF v_clean_timing = 'partial_deposit' THEN
      IF p_upfront_required_amount IS NULL OR p_upfront_required_amount <= 0 THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT: Partial deposit must be strictly greater than zero.';
      END IF;
      v_clean_upfront := ROUND(p_upfront_required_amount::numeric, 2);
      IF v_clean_upfront <= 0 OR v_clean_upfront >= v_clean_amount THEN
        RAISE EXCEPTION 'INVALID_DEPOSIT: Partial deposit must be greater than zero and strictly less than total agreed amount.';
      END IF;
    END IF;
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 600 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Payment terms note cannot exceed 600 characters.';
  END IF;

  v_next_version := GREATEST(COALESCE(v_req.agreement_version, 0), 0) + 1;

  PERFORM set_config('app.wp01_rpc_context', 'propose_agreement', true);

  UPDATE public.service_requests
  SET
    agreed_amount = v_clean_amount,
    agreed_currency = v_clean_currency,
    payment_timing = v_clean_timing,
    upfront_required_amount = v_clean_upfront,
    payment_terms_note = v_clean_note,
    agreement_status = 'proposed',
    agreement_version = v_next_version,
    agreement_proposed_at = timezone('utc', now()),
    agreement_proposed_by = v_uid,
    agreement_approved_at = NULL,
    agreement_approved_by = NULL,
    agreement_is_free = (v_clean_timing = 'free_service'),
    agreed_execution_duration_hours = v_clean_duration_hours
  WHERE id = v_req.id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_customer_locale
  FROM public.profiles p
  WHERE p.id = v_req.customer_id;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_req.customer_id,
    'payment_terms_updated',
    CASE
      WHEN v_customer_locale = 'en' THEN 'Financial Agreement Proposed'
      ELSE 'تم اقتراح الاتفاق المالي للطلب'
    END,
    left(
      CASE
        WHEN v_customer_locale = 'en' THEN format(
          'The specialist proposed financial terms (v%s) for "%s". Review and approve the agreement before proceeding.',
          v_next_version,
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        ELSE format(
          'اقترح مقدم الخدمة شروط الاتفاق المالي (الإصدار %s) لطلب خدمة "%s". راجع الشروط ووافق عليها للمتابعة.',
          v_next_version,
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  v_gate := public.compute_request_payment_gate(v_req.id);

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'agreement_status', 'proposed',
    'agreement_version', v_next_version,
    'agreed_execution_duration_hours', v_clean_duration_hours,
    'payment_gate', v_gate
  );
END;
$$;


--
-- Name: protect_profile_privileged_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_profile_privileged_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_target_is_admin boolean := false;
  v_target_is_super_admin boolean := false;
BEGIN
  IF v_actor_id IS NULL THEN
    RETURN NEW;
  END IF;

  -- 0. Registration legal consent audit fields cannot be tampered with directly by clients.
  IF NEW.terms_accepted_at IS DISTINCT FROM OLD.terms_accepted_at
     OR NEW.terms_version IS DISTINCT FROM OLD.terms_version
     OR NEW.service_policy_version IS DISTINCT FROM OLD.service_policy_version THEN
    RAISE EXCEPTION 'Unauthorized: registration terms acceptance records cannot be modified directly.';
  END IF;

  -- 1. Changing `profiles.role` is strictly reserved for active super administrators.
  IF NEW.role IS DISTINCT FROM OLD.role THEN
    IF NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Unauthorized: only active super administrators may change platform roles.';
    END IF;

    IF OLD.role = 'admin' AND NEW.role <> 'admin' THEN
      SELECT NOT EXISTS (
        SELECT 1
        FROM public.admin_roles ar
        WHERE ar.user_id = OLD.id
          AND ar.is_active = true
      ) INTO v_target_is_super_admin;

      IF COALESCE(v_target_is_super_admin, false) THEN
        IF OLD.id = v_actor_id THEN
          RAISE EXCEPTION 'Validation error: super administrators cannot demote their own platform role.';
        END IF;
        IF app_private.count_active_super_admins(OLD.id) = 0 THEN
          RAISE EXCEPTION 'Validation error: cannot demote the last active super administrator.';
        END IF;
      END IF;
    END IF;
  END IF;

  -- 2. Changing account activation / suspension columns requires `users:manage`,
  --    plus super-admin clearance when targeting an administrator account.
  IF NEW.is_active IS DISTINCT FROM OLD.is_active
     OR NEW.account_status IS DISTINCT FROM OLD.account_status
     OR NEW.suspended_at IS DISTINCT FROM OLD.suspended_at
     OR NEW.suspended_by IS DISTINCT FROM OLD.suspended_by
     OR NEW.suspension_reason IS DISTINCT FROM OLD.suspension_reason THEN
    IF NOT public.has_admin_permission('users:manage') THEN
      RAISE EXCEPTION 'Unauthorized: users:manage permission required to change account status.';
    END IF;

    SELECT
      (
        OLD.role = 'admin'
        OR EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = OLD.id
            AND ar.is_active = true
        )
      ),
      (
        EXISTS (
          SELECT 1
          FROM public.admin_roles ar
          WHERE ar.user_id = OLD.id
            AND ar.is_active = true
            AND ar.role = 'super_admin'
        )
        OR (
          OLD.role = 'admin'
          AND NOT EXISTS (
            SELECT 1
            FROM public.admin_roles ar
            WHERE ar.user_id = OLD.id
              AND ar.is_active = true
          )
        )
      )
    INTO v_target_is_admin, v_target_is_super_admin;

    IF (NEW.is_active = false OR NEW.account_status = 'suspended') THEN
      IF OLD.id = v_actor_id THEN
        RAISE EXCEPTION 'Validation error: administrators cannot suspend their own account.';
      END IF;

      IF COALESCE(v_target_is_admin, false) AND NOT public.is_super_admin() THEN
        RAISE EXCEPTION 'Forbidden: only super administrators may suspend an administrator account.';
      END IF;

      IF COALESCE(v_target_is_super_admin, false)
         AND app_private.count_active_super_admins(OLD.id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot suspend the last active super administrator.';
      END IF;

      IF COALESCE(v_target_is_admin, false)
         AND app_private.count_active_admins(OLD.id) = 0 THEN
        RAISE EXCEPTION 'Validation error: cannot suspend the last active administrator.';
      END IF;
    ELSIF COALESCE(v_target_is_admin, false) AND NOT public.is_super_admin() THEN
      RAISE EXCEPTION 'Forbidden: only super administrators may reactivate an administrator account.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: protect_provider_privileged_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_provider_privileged_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_readiness jsonb;
  v_trust_eval jsonb;
  v_first_reason text;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF v_uid IS NOT NULL AND NOT public.has_admin_permission('providers:manage') THEN
      IF COALESCE(NEW.is_published, false) = true THEN
        RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:new_profile_must_be_draft: new provider profiles must start unpublished until mandatory readiness requirements are verified.';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- 1. Qualification/profile verification columns: require `providers:verify`
  IF v_uid IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.verification_notes IS DISTINCT FROM OLD.verification_notes
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify provider verification status or review metadata.';
    END IF;
  END IF;

  -- 2. WP01 Identity verification columns: trusted identity RPCs or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.identity_rpc_context', true), '') <> '1' THEN
    IF NEW.identity_verification_status IS DISTINCT FROM OLD.identity_verification_status
       OR NEW.identity_verified_at IS DISTINCT FROM OLD.identity_verified_at
       OR NEW.identity_submission_id IS DISTINCT FROM OLD.identity_submission_id THEN
      RAISE EXCEPTION 'FORBIDDEN: identity verification status can only be modified through authorized identity verification workflows.';
    END IF;
  END IF;

  -- 3. WP02 Provider terms acceptance columns: accept_provider_terms() RPC or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.provider_terms_rpc_context', true), '') <> '1' THEN
    IF NEW.provider_terms_accepted_at IS DISTINCT FROM OLD.provider_terms_accepted_at
       OR NEW.provider_terms_version IS DISTINCT FROM OLD.provider_terms_version THEN
      RAISE EXCEPTION 'FORBIDDEN: provider terms acceptance must be recorded through accept_provider_terms().';
    END IF;
  END IF;

  -- 4. WP02 Administrative service restriction columns: admin_set_provider_service_restriction() RPC or service_role only
  IF v_uid IS NOT NULL
     AND COALESCE(current_setting('app.provider_restriction_rpc_context', true), '') <> '1' THEN
    IF NEW.service_creation_restricted IS DISTINCT FROM OLD.service_creation_restricted
       OR NEW.service_publication_restricted IS DISTINCT FROM OLD.service_publication_restricted
       OR NEW.service_restriction_reason IS DISTINCT FROM OLD.service_restriction_reason
       OR NEW.service_restricted_at IS DISTINCT FROM OLD.service_restricted_at
       OR NEW.service_restricted_by IS DISTINCT FROM OLD.service_restricted_by THEN
      RAISE EXCEPTION 'FORBIDDEN: service restriction controls can only be modified through audited administrative workflows.';
    END IF;
  END IF;

  -- 5. WP07 (P1-2 / P1-4): Enforce readiness + WP06 trust restrictions on `is_published = true`
  IF v_uid IS NOT NULL
     AND COALESCE(NEW.is_published, false) = true
     AND COALESCE(OLD.is_published, false) IS DISTINCT FROM true
     AND NOT (public.has_admin_permission('providers:manage') AND v_uid IS DISTINCT FROM NEW.user_id) THEN
    v_readiness := public.evaluate_provider_readiness_internal(NEW.id);
    IF NOT COALESCE((v_readiness->>'can_publish_service')::boolean, false) THEN
      v_first_reason := COALESCE(v_readiness->'blocking_reasons'->>0, 'provider_requirements_incomplete');
      RAISE EXCEPTION 'PROVIDER_NOT_ELIGIBLE_PUBLISH:%: provider must complete mandatory readiness requirements before publishing profile.', v_first_reason;
    END IF;

    v_trust_eval := app_private.evaluate_user_trust_capability_internal(NEW.user_id, 'publish_provider_profile');
    IF COALESCE((v_trust_eval->>'allowed')::boolean, true) IS NOT TRUE THEN
      RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:%', COALESCE(v_trust_eval->>'restriction_type', 'restrict_publish_services');
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: protect_qualification_privileged_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_qualification_privileged_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF app_private.actor_id() IS NOT NULL AND NOT public.has_admin_permission('providers:verify') THEN
    IF NEW.verification_status IS DISTINCT FROM OLD.verification_status
       OR NEW.verified_at IS DISTINCT FROM OLD.verified_at
       OR NEW.verified_by IS DISTINCT FROM OLD.verified_by
       OR NEW.rejection_reason IS DISTINCT FROM OLD.rejection_reason THEN
      RAISE EXCEPTION 'FORBIDDEN: providers:verify permission required to modify qualification verification status.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: protect_service_request_columns(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.protect_service_request_columns() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_wp04_ctx text := COALESCE(current_setting('app.wp04_rpc_context', true), '');
  v_wp06_ctx text := COALESCE(current_setting('app.wp06_rpc_context', true), '');
  v_financial_changed boolean := false;
  v_delivery_completion_changed boolean := false;
  v_hold_changed boolean := false;
  v_deadline_changed boolean := false;
  v_trust_flags_changed boolean := false;
  v_clean_location text;
  v_svc_valid boolean := false;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_clean_location := NULLIF(btrim(COALESCE(NEW.location, '')), '');

    IF NEW.delivery_type = 'remote' THEN
      NEW.location := v_clean_location;
    ELSIF NEW.delivery_type IN ('in_person', 'both') THEN
      IF v_clean_location IS NULL OR char_length(v_clean_location) < 2 OR char_length(v_clean_location) > 250 THEN
        RAISE EXCEPTION 'LOCATION_REQUIRED_FOR_ONSITE: A valid service location (2..250 characters) is required for in-person or hybrid requests.';
      END IF;
      NEW.location := v_clean_location;
    END IF;

    IF v_uid IS NOT NULL THEN
      -- Verify service belongs to provider, is published & active, and provider is published & unrestricted
      SELECT EXISTS (
        SELECT 1
        FROM public.services s
        JOIN public.provider_profiles pp ON pp.id = s.provider_id
        WHERE s.id = NEW.service_id
          AND s.provider_id = NEW.provider_id
          AND s.status = 'published'
          AND s.is_active = true
          AND pp.is_published = true
          AND COALESCE(pp.service_publication_restricted, false) = false
          AND app_private.is_account_active(pp.user_id)
      ) INTO v_svc_valid;

      IF NOT v_svc_valid THEN
        RAISE EXCEPTION 'SERVICE_UNAVAILABLE: Target service is not published, inactive, restricted, or does not match provider.';
      END IF;

      NEW.agreed_amount := NULL;
      NEW.upfront_required_amount := 0;
      NEW.payment_timing := 'agreed_with_provider';
      NEW.payment_terms_note := NULL;
      NEW.agreement_status := 'not_set';
      NEW.agreement_version := 0;
      NEW.agreement_proposed_at := NULL;
      NEW.agreement_proposed_by := NULL;
      NEW.agreement_approved_at := NULL;
      NEW.agreement_approved_by := NULL;
      NEW.agreement_is_free := false;
      NEW.agreed_execution_duration_hours := NULL;
      NEW.completed_at := NULL;
      NEW.completed_by := NULL;
      NEW.current_delivery_id := NULL;
      NEW.has_active_dispute := false;
      NEW.evidence_preservation_hold := false;
      NEW.active_dispute_id := NULL;
      NEW.current_stage_type := NULL;
      NEW.stage_started_at := NULL;
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
      NEW.deadline_paused_at := NULL;
      NEW.deadline_remaining_seconds := NULL;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_extensions_used := 0;
      NEW.provider_attributable_failure := false;
      NEW.exclude_from_trust_metrics := false;
    END IF;
    RETURN NEW;
  END IF;

  -- Core immutable request columns
  IF NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.service_id IS DISTINCT FROM OLD.service_id
     OR NEW.description IS DISTINCT FROM OLD.description
     OR NEW.location IS DISTINCT FROM OLD.location
     OR NEW.delivery_type IS DISTINCT FROM OLD.delivery_type
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'IMMUTABLE_COLUMNS: Core service request details cannot be modified after submission.';
  END IF;

  v_financial_changed := (
    NEW.agreed_amount IS DISTINCT FROM OLD.agreed_amount
    OR NEW.agreed_currency IS DISTINCT FROM OLD.agreed_currency
    OR NEW.payment_timing IS DISTINCT FROM OLD.payment_timing
    OR NEW.payment_terms_note IS DISTINCT FROM OLD.payment_terms_note
    OR NEW.upfront_required_amount IS DISTINCT FROM OLD.upfront_required_amount
    OR NEW.agreement_status IS DISTINCT FROM OLD.agreement_status
    OR NEW.agreement_version IS DISTINCT FROM OLD.agreement_version
    OR NEW.agreement_proposed_at IS DISTINCT FROM OLD.agreement_proposed_at
    OR NEW.agreement_proposed_by IS DISTINCT FROM OLD.agreement_proposed_by
    OR NEW.agreement_approved_at IS DISTINCT FROM OLD.agreement_approved_at
    OR NEW.agreement_approved_by IS DISTINCT FROM OLD.agreement_approved_by
    OR NEW.agreement_is_free IS DISTINCT FROM OLD.agreement_is_free
    OR NEW.agreed_execution_duration_hours IS DISTINCT FROM OLD.agreed_execution_duration_hours
  );

  v_delivery_completion_changed := (
    NEW.current_delivery_id IS DISTINCT FROM OLD.current_delivery_id
    OR NEW.completed_at IS DISTINCT FROM OLD.completed_at
    OR NEW.completed_by IS DISTINCT FROM OLD.completed_by
  );

  v_hold_changed := (
    NEW.has_active_dispute IS DISTINCT FROM OLD.has_active_dispute
    OR NEW.evidence_preservation_hold IS DISTINCT FROM OLD.evidence_preservation_hold
    OR NEW.active_dispute_id IS DISTINCT FROM OLD.active_dispute_id
  );

  v_deadline_changed := (
    NEW.current_stage_type IS DISTINCT FROM OLD.current_stage_type
    OR NEW.stage_started_at IS DISTINCT FROM OLD.stage_started_at
    OR NEW.stage_deadline_at IS DISTINCT FROM OLD.stage_deadline_at
    OR NEW.original_stage_deadline_at IS DISTINCT FROM OLD.original_stage_deadline_at
    OR NEW.deadline_paused_at IS DISTINCT FROM OLD.deadline_paused_at
    OR NEW.deadline_remaining_seconds IS DISTINCT FROM OLD.deadline_remaining_seconds
    OR NEW.deadline_overdue_at IS DISTINCT FROM OLD.deadline_overdue_at
    OR NEW.deadline_policy_version IS DISTINCT FROM OLD.deadline_policy_version
    OR NEW.deadline_extensions_used IS DISTINCT FROM OLD.deadline_extensions_used
  );

  v_trust_flags_changed := (
    NEW.provider_attributable_failure IS DISTINCT FROM OLD.provider_attributable_failure
    OR NEW.exclude_from_trust_metrics IS DISTINCT FROM OLD.exclude_from_trust_metrics
  );

  IF v_financial_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('propose_agreement', 'approve_agreement') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Financial agreement fields can only be updated via authorized agreement RPCs.';
    END IF;
    IF OLD.agreement_status = 'approved' THEN
      RAISE EXCEPTION 'AGREEMENT_LOCKED: Approved financial agreements are permanently immutable.';
    END IF;
  END IF;

  IF v_delivery_completion_changed AND v_uid IS NOT NULL THEN
    IF v_ctx NOT IN ('submit_delivery', 'confirm_delivery')
       AND v_wp03_ctx <> 'resolve_dispute' THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Delivery and completion metadata can only be updated via authorized delivery or audited dispute RPCs.';
    END IF;
  END IF;

  IF v_hold_changed AND v_uid IS NOT NULL THEN
    IF v_wp03_ctx NOT IN ('open_dispute', 'resolve_dispute', 'appeal_dispute', 'decide_appeal', 'set_evidence_hold') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Dispute and evidence-preservation hold flags can only be updated via authorized dispute RPCs.';
    END IF;
  END IF;

  IF v_deadline_changed AND v_uid IS NOT NULL THEN
    IF v_wp04_ctx NOT IN ('respond_extension', 'sync_payment_review_timer', 'process_deadlines') THEN
      RAISE EXCEPTION 'RPC_REQUIRED: Stage deadline and timer fields are server-authoritative and cannot be modified directly.';
    END IF;
  END IF;

  IF OLD.status = 'completed' AND v_uid IS NOT NULL THEN
    IF NOT (
      NEW.status = OLD.status
      AND NOT v_financial_changed
      AND NOT v_delivery_completion_changed
      AND NOT v_deadline_changed
      AND (
        v_wp03_ctx IN ('open_dispute', 'resolve_dispute', 'appeal_dispute', 'decide_appeal', 'set_evidence_hold')
        OR (v_wp06_ctx = 'trust_attribution' AND v_trust_flags_changed AND NOT v_hold_changed)
      )
    ) THEN
      RAISE EXCEPTION 'COMPLETED_ORDER_LOCKED: Completed orders cannot be modified.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: provider_has_valid_active_payment_method(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.provider_has_valid_active_payment_method(p_provider_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.provider_payment_methods pm
    WHERE pm.provider_id = p_provider_id
      AND pm.is_active = true
      AND char_length(btrim(COALESCE(pm.provider_name, ''))) >= 2
      AND char_length(btrim(COALESCE(pm.beneficiary_name, ''))) >= 2
      AND public.is_valid_provider_payment_method_identifier(
        pm.method_type,
        pm.account_identifier
      )
  );
$$;


--
-- Name: purge_ephemeral_order_chat_on_close(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.purge_ephemeral_order_chat_on_close() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_has_blocking_dispute_or_hold boolean := false;
BEGIN
  IF NEW.status NOT IN ('completed', 'rejected', 'cancelled') THEN
    RETURN NEW;
  END IF;

  IF COALESCE(NEW.has_active_dispute, false) = true
     OR COALESCE(NEW.evidence_preservation_hold, false) = true THEN
    RETURN NEW;
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.request_disputes d
    WHERE d.request_id = NEW.id
      AND (
        d.status IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed')
        OR d.preserve_evidence_hold = true
        OR (d.retention_release_at IS NOT NULL AND d.retention_release_at > timezone('utc', now()))
      )
  ) INTO v_has_blocking_dispute_or_hold;

  IF v_has_blocking_dispute_or_hold THEN
    RETURN NEW;
  END IF;

  PERFORM set_config('app.wp02_chat_purge_active', 'true', true);

  DELETE FROM public.request_chat_read_states
  WHERE request_id = NEW.id;

  DELETE FROM public.request_messages
  WHERE request_id = NEW.id;

  UPDATE public.notifications
  SET is_read = true
  WHERE related_entity_id = NEW.id
    AND is_read = false
    AND type IN ('order_message_for_customer', 'order_message_for_provider');

  RETURN NEW;
END;
$$;


--
-- Name: recalculate_user_trust_enforcement(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.recalculate_user_trust_enforcement(p_user_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_trust_enforcement_policy();
  v_thresholds jsonb := COALESCE(v_policy->'thresholds', '{}'::jsonb);
  v_durations jsonb := COALESCE(v_policy->'restriction_durations_days', '{}'::jsonb);
  v_normal_max integer := COALESCE((v_thresholds->>'normal_max')::integer, 9);
  v_warning_max integer := COALESCE((v_thresholds->>'warning_max')::integer, 19);
  v_targeted_max integer := COALESCE((v_thresholds->>'targeted_restriction_max')::integer, 39);
  v_tx_max integer := COALESCE((v_thresholds->>'transaction_restriction_max')::integer, 59);
  v_susp_max integer := COALESCE((v_thresholds->>'temporary_suspension_max')::integer, 79);
  v_active_points integer := 0;
  v_latest_violation_at timestamptz := NULL;
  v_latest_cat text := NULL;
  v_dominant_role text := 'both';
  v_tier text := 'normal';
  v_desired_types text[] := ARRAY[]::text[];
  v_cat_restrictions jsonb;
  v_duration_days integer := NULL;
  v_visible_reason text := NULL;
  v_expired_count integer := 0;
  v_rtype text;
  v_inserted_any boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RETURN jsonb_build_object('ok', false);
  END IF;

  -- Serialize concurrent enforcement recalculations per user
  PERFORM 1 FROM public.profiles WHERE id = p_user_id FOR UPDATE;

  -- 1. Expire elapsed progressive temporary restrictions (NEVER touches `manual_admin`!)
  UPDATE public.user_trust_restrictions
  SET
    is_active = false,
    lifted_at = v_now,
    lift_reason = 'expired_automatically'
  WHERE user_id = p_user_id
    AND source = 'progressive_engine'
    AND is_active = true
    AND expires_at IS NOT NULL
    AND expires_at <= v_now;
  GET DIAGNOSTICS v_expired_count = ROW_COUNT;

  IF v_expired_count > 0 THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, is_read)
    VALUES (
      p_user_id,
      'trust_restriction_expired',
      'انتهت مدة تقييد مؤقت على حسابك',
      'انتهت المدة المحددة لأحد القيود المؤقتة على حسابك وتم تحديث صلاحيات الحساب وفق سجل الثقة النشط.',
      false
    );
  END IF;

  -- 2. Sum net active points strictly from approved, non-expired, non-overturned, non-reversed VIOLATION entries
  --    (mathematically eliminates both 2x double-deduction and permanent negative credits!)
  SELECT
    COALESCE(SUM(l.points), 0)::integer,
    MAX(COALESCE(l.approved_at, l.effective_at))
  INTO v_active_points, v_latest_violation_at
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1
      FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    );

  SELECT COALESCE(l.role_context, 'both'), l.violation_category
  INTO v_dominant_role, v_latest_cat
  FROM public.trust_violation_ledger l
  WHERE l.subject_user_id = p_user_id
    AND l.entry_kind = 'violation'
    AND l.approval_status = 'approved'
    AND l.appeal_status <> 'overturned'
    AND (l.expires_at IS NULL OR l.expires_at > v_now)
    AND NOT EXISTS (
      SELECT 1
      FROM public.trust_violation_ledger rev
      WHERE rev.entry_kind = 'reversal'
        AND rev.approval_status = 'approved'
        AND rev.reverses_entry_id = l.id
    )
  ORDER BY COALESCE(l.approved_at, l.effective_at) DESC
  LIMIT 1;

  v_dominant_role := COALESCE(v_dominant_role, 'both');

  -- 3. Map active points to progressive enforcement tier & target restriction set
  IF v_active_points <= v_normal_max THEN
    v_tier := 'normal';
    v_desired_types := ARRAY[]::text[];
  ELSIF v_active_points <= v_warning_max THEN
    v_tier := 'formal_warning';
    v_desired_types := ARRAY['formal_warning'];
    v_duration_days := 30;
    v_visible_reason := 'تم تسجيل تنبيه رسمي على حسابك استناداً إلى مخالفة مثبتة وموثّقة وفق سياسة الثقة والأمان.';
  ELSIF v_active_points <= v_targeted_max THEN
    v_tier := 'targeted_restriction';
    v_duration_days := COALESCE((v_durations->>'targeted_restriction')::integer, 7);
    v_visible_reason := 'تم تطبيق تقييد مؤقت موجّه على بعض إجراءات الحساب الجديدة مع الحفاظ الكامل على التزامات الطلبات القائمة.';

    -- Honor catalog-configured `applicable_restrictions` across both account modes
    v_cat_restrictions := v_policy->'violation_catalog'->COALESCE(v_latest_cat, '')->'applicable_restrictions';
    IF v_cat_restrictions IS NOT NULL AND jsonb_typeof(v_cat_restrictions) = 'array' AND jsonb_array_length(v_cat_restrictions) > 0 THEN
      SELECT COALESCE(array_agg(elem), ARRAY[]::text[])
      INTO v_desired_types
      FROM jsonb_array_elements_text(v_cat_restrictions) AS elem
      WHERE elem IN (
        'formal_warning',
        'restrict_new_requests',
        'restrict_accept_orders',
        'restrict_create_services',
        'restrict_publish_services',
        'restrict_messaging',
        'restrict_new_transactions'
      );
    END IF;

    IF cardinality(v_desired_types) = 0 THEN
      v_desired_types := ARRAY[
        CASE WHEN v_dominant_role = 'provider' THEN 'restrict_publish_services' ELSE 'restrict_new_requests' END
      ];
    END IF;
  ELSIF v_active_points <= v_tx_max THEN
    v_tier := 'transaction_restriction';
    v_desired_types := ARRAY['restrict_new_transactions'];
    v_duration_days := COALESCE((v_durations->>'transaction_restriction')::integer, 14);
    v_visible_reason := 'تم تقييد إنشاء أو قبول معاملات جديدة مؤقتاً وفق عتبة النقاط المعتمدة؛ يمكنك متابعة معاملاتك القائمة والرد على النزاعات والطعن.';
  ELSIF v_active_points <= v_susp_max THEN
    v_tier := 'temporary_suspension';
    v_desired_types := ARRAY['temporary_suspension'];
    v_duration_days := COALESCE((v_durations->>'temporary_suspension')::integer, 30);
    v_visible_reason := 'تم تفعيل تعليق مؤقت على الأنشطة الجديدة استناداً إلى مخالفات مثبتة ومعتمدة. تبقى قنوات الدعم والاستئناف متاحة لحماية حقوق الطلبات القائمة.';
  ELSE
    v_tier := 'elevated_review';
    v_desired_types := ARRAY['elevated_review_hold'];
    v_duration_days := NULL;
    v_visible_reason := 'تم تجميد الأنشطة الجديدة وإحالة الحساب لمراجعة إدارية عليا إلزامية وفق سياسة المنصة.';
  END IF;

  -- Deactivate obsolete progressive_engine restrictions that no longer match the recalculated tier
  UPDATE public.user_trust_restrictions
  SET
    is_active = false,
    lifted_at = v_now,
    lift_reason = 'recalculated_points_changed'
  WHERE user_id = p_user_id
    AND source = 'progressive_engine'
    AND is_active = true
    AND NOT (restriction_type = ANY(v_desired_types));

  -- Issue target restrictions ONLY if not already active AND (for timed restrictions) not already served
  -- for the latest active violation watermark (prevents infinite auto-renewal loop!)
  FOREACH v_rtype IN ARRAY v_desired_types LOOP
    IF NOT EXISTS (
      SELECT 1
      FROM public.user_trust_restrictions r
      WHERE r.user_id = p_user_id
        AND r.source = 'progressive_engine'
        AND r.restriction_type = v_rtype
        AND (
          r.is_active = true
          OR (
            v_duration_days IS NOT NULL
            AND v_latest_violation_at IS NOT NULL
            AND r.lift_reason = 'expired_automatically'
            AND r.starts_at >= v_latest_violation_at
          )
        )
    ) THEN
      INSERT INTO public.user_trust_restrictions (
        user_id,
        restriction_type,
        role_scope,
        source,
        source_points_snapshot,
        reason_visible,
        is_active,
        starts_at,
        expires_at
      ) VALUES (
        p_user_id,
        v_rtype,
        v_dominant_role,
        'progressive_engine',
        v_active_points,
        v_visible_reason,
        true,
        v_now,
        CASE WHEN v_duration_days IS NOT NULL THEN v_now + make_interval(days => v_duration_days) ELSE NULL END
      )
      ON CONFLICT DO NOTHING;

      v_inserted_any := true;
    END IF;
  END LOOP;

  IF v_inserted_any THEN
    INSERT INTO public.notifications (recipient_id, type, title, message, is_read)
    VALUES (
      p_user_id,
      'trust_restriction_started',
      'تحديث حالة الثقة والتقييد على حسابك',
      v_visible_reason,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'active_points', v_active_points,
    'tier', v_tier,
    'active_restriction_type', v_desired_types[1],
    'active_restriction_types', to_jsonb(v_desired_types)
  );
END;
$$;


--
-- Name: reconcile_expired_trust_enforcements(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.reconcile_expired_trust_enforcements(p_batch_limit integer DEFAULT 100) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_limit integer := LEAST(250, GREATEST(1, COALESCE(p_batch_limit, 100)));
  v_now timestamptz := timezone('utc', now());
  v_uid uuid;
  v_reconciled integer := 0;
BEGIN
  FOR v_uid IN
    SELECT DISTINCT uid FROM (
      SELECT r.user_id AS uid
      FROM public.user_trust_restrictions r
      WHERE r.source = 'progressive_engine'
        AND r.is_active = true
        AND r.expires_at IS NOT NULL
        AND r.expires_at <= v_now
      UNION
      SELECT r2.user_id AS uid
      FROM public.user_trust_restrictions r2
      WHERE r2.source = 'progressive_engine'
        AND r2.is_active = true
        AND r2.source_points_snapshot > (
          SELECT COALESCE(SUM(l.points), 0)::integer
          FROM public.trust_violation_ledger l
          WHERE l.subject_user_id = r2.user_id
            AND l.entry_kind = 'violation'
            AND l.approval_status = 'approved'
            AND l.appeal_status <> 'overturned'
            AND (l.expires_at IS NULL OR l.expires_at > v_now)
            AND NOT EXISTS (
              SELECT 1 FROM public.trust_violation_ledger rev
              WHERE rev.entry_kind = 'reversal'
                AND rev.approval_status = 'approved'
                AND rev.reverses_entry_id = l.id
            )
        )
    ) affected
    LIMIT v_limit
  LOOP
    PERFORM public.recalculate_user_trust_enforcement(v_uid);
    v_reconciled := v_reconciled + 1;
  END LOOP;

  RETURN jsonb_build_object(
    'reconciled_users', v_reconciled,
    'batch_limit', v_limit,
    'executed_at', v_now
  );
END;
$$;


--
-- Name: record_category_admin_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_category_admin_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_action text;
BEGIN
  IF v_admin_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.skip_category_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      NEW.id::text,
      'create_category',
      NULL,
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.description_ar IS NOT DISTINCT FROM NEW.description_ar
       AND OLD.description_en IS NOT DISTINCT FROM NEW.description_en
       AND OLD.icon_name IS NOT DISTINCT FROM NEW.icon_name
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_category' ELSE 'deactivate_category' END;
    ELSIF OLD.sort_order IS DISTINCT FROM NEW.sort_order
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.is_active = NEW.is_active THEN
      v_action := 'reorder_category';
    ELSE
      v_action := 'update_category';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      NEW.id::text,
      v_action,
      to_jsonb(OLD),
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'category',
      OLD.id::text,
      'delete_category',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: record_location_admin_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_location_admin_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_action text;
BEGIN
  IF v_admin_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.skip_location_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'location',
      NEW.id::text,
      'create_location',
      NULL,
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.level = NEW.level
       AND OLD.parent_id IS NOT DISTINCT FROM NEW.parent_id
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_location' ELSE 'deactivate_location' END;
    ELSIF OLD.sort_order IS DISTINCT FROM NEW.sort_order
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.is_active = NEW.is_active THEN
      v_action := 'reorder_location';
    ELSE
      v_action := 'update_location';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'location',
      NEW.id::text,
      v_action,
      to_jsonb(OLD),
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'location',
      OLD.id::text,
      'delete_location',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: record_payment_receipt_audit_and_notify(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_payment_receipt_audit_and_notify() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_provider_user_id uuid;
  v_service_title text;
  v_recipient_id uuid;
  v_notif_type text;
  v_title text;
  v_message text;
BEGIN
  SELECT pp.user_id INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = NEW.provider_id;

  SELECT s.title_ar INTO v_service_title
  FROM public.service_requests sr
  JOIN public.services s ON s.id = sr.service_id
  WHERE sr.id = NEW.request_id;

  v_service_title := COALESCE(v_service_title, 'الخدمة');

  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.payment_receipt_audit_logs (
      receipt_id,
      request_id,
      actor_id,
      actor_role,
      action,
      previous_status,
      new_status,
      reason,
      amount_snapshot,
      currency_snapshot
    ) VALUES (
      NEW.id,
      NEW.request_id,
      NEW.uploaded_by,
      'customer',
      'receipt_uploaded',
      NULL,
      'pending_review',
      NEW.customer_note,
      NEW.transferred_amount,
      NEW.currency_code
    );

    IF v_provider_user_id IS NOT NULL THEN
      v_recipient_id := v_provider_user_id;
      v_notif_type := 'payment_receipt_uploaded';
      v_title := 'إشعار تحويل جديد بانتظار المراجعة';
      v_message := format(
        'رفع العميل إشعار تحويل بمبلغ %s %s لطلب خدمة "%s". يرجى التحقق من وصول المبلغ فعلياً قبل التأكيد.',
        NEW.transferred_amount,
        NEW.currency_code,
        v_service_title
      );

      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      ) VALUES (
        v_recipient_id,
        v_notif_type,
        v_title,
        left(v_message, 1000),
        NEW.request_id,
        false
      );
    END IF;

    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    INSERT INTO public.payment_receipt_audit_logs (
      receipt_id,
      request_id,
      actor_id,
      actor_role,
      action,
      previous_status,
      new_status,
      reason,
      amount_snapshot,
      currency_snapshot
    ) VALUES (
      NEW.id,
      NEW.request_id,
      COALESCE(NEW.reviewed_by, v_provider_user_id, NEW.uploaded_by),
      'provider',
      CASE WHEN NEW.status = 'confirmed' THEN 'payment_confirmed' ELSE 'receipt_rejected' END,
      OLD.status,
      NEW.status,
      COALESCE(NEW.rejection_reason, NEW.provider_review_note),
      NEW.transferred_amount,
      NEW.currency_code
    );

    v_recipient_id := NEW.customer_id;
    IF NEW.status = 'confirmed' THEN
      v_notif_type := 'payment_confirmed';
      v_title := 'تم تأكيد استلام مبلغ التحويل';
      v_message := format(
        'أكد مقدم الخدمة استلام مبلغ %s %s المتعلق بطلب خدمة "%s".',
        NEW.transferred_amount,
        NEW.currency_code,
        v_service_title
      );
    ELSE
      v_notif_type := 'payment_rejected';
      v_title := 'تم رفض إشعار التحويل';
      v_message := format(
        'رفض مقدم الخدمة إشعار التحويل لطلب "%s". السبب: %s. يمكنك مراجعة التفاصيل ورفع إشعار جديد.',
        v_service_title,
        COALESCE(NEW.rejection_reason, '')
      );
    END IF;

    INSERT INTO public.notifications (
      recipient_id,
      type,
      title,
      message,
      related_entity_id,
      is_read
    ) VALUES (
      v_recipient_id,
      v_notif_type,
      v_title,
      left(v_message, 1000),
      NEW.request_id,
      false
    );
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: record_platform_setting_audit_log(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_platform_setting_audit_log() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' AND app_private.actor_id() IS NOT NULL THEN
    INSERT INTO public.platform_setting_audit_logs (
      setting_key,
      previous_value,
      new_value,
      changed_by,
      created_at
    ) VALUES (
      NEW.key,
      NULL,
      NEW.value,
      app_private.actor_id(),
      timezone('utc', now())
    );
  ELSIF TG_OP = 'UPDATE' AND OLD.value IS DISTINCT FROM NEW.value THEN
    INSERT INTO public.platform_setting_audit_logs (
      setting_key,
      previous_value,
      new_value,
      changed_by,
      created_at
    ) VALUES (
      NEW.key,
      OLD.value,
      NEW.value,
      COALESCE(app_private.actor_id(), NEW.updated_by),
      timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: record_service_request_status_history(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_service_request_status_history() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_actor_id uuid;
  v_actor_type text;
  v_provider_user_id uuid;
  v_is_system_auto_cancel boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_is_dispute_resolution boolean := false;
  v_auto_cancel_days_raw text;
  v_auto_cancel_days integer;
  v_admin_reason text;
  v_dispute_id_raw text := NULLIF(current_setting('app.wp03_dispute_id', true), '');
  v_dispute_note text := NULLIF(btrim(COALESCE(current_setting('app.wp03_dispute_resolution_note', true), '')), '');
  v_wp01_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_delivery_ver text := NULLIF(current_setting('app.wp01_delivery_version', true), '');
  v_revision_reason text := NULLIF(btrim(COALESCE(current_setting('app.wp01_revision_reason', true), '')), '');
  v_reason_code text := NULL;
  v_reason text := NULL;
  v_metadata jsonb := NULL;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_actor_id := COALESCE(app_private.actor_id(), NEW.customer_id);
    v_actor_type := CASE
      WHEN v_actor_id = NEW.customer_id THEN 'customer'
      ELSE 'admin'
    END;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, NULL, NEW.status, v_actor_id, v_actor_type,
      NULL, NULL, NULL, timezone('utc', now())
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status IS DISTINCT FROM NEW.status THEN
    v_actor_id := app_private.actor_id();

    v_is_system_auto_cancel := (
      v_actor_id IS NULL
      AND OLD.status = 'pending'
      AND NEW.status = 'cancelled'
      AND current_setting('app.request_auto_cancel_active', true) = 'true'
    );

    v_is_admin_force_cancel := (
      v_actor_id IS NOT NULL
      AND NEW.status = 'cancelled'
      AND current_setting('app.admin_force_cancel_active', true) = 'true'
      AND public.has_admin_permission('requests:manage')
    );

    v_is_dispute_resolution := (
      v_actor_id IS NOT NULL
      AND v_wp03_ctx = 'resolve_dispute'
      AND public.has_admin_permission('requests:manage')
    );

    IF v_is_system_auto_cancel THEN
      v_auto_cancel_days_raw := current_setting('app.request_auto_cancel_days', true);
      v_auto_cancel_days := CASE
        WHEN v_auto_cancel_days_raw ~ '^[0-9]+$' THEN v_auto_cancel_days_raw::integer
        ELSE public.get_request_auto_cancel_days()
      END;

      v_actor_id := NULL;
      v_actor_type := 'system';
      v_reason_code := 'auto_cancelled_unaccepted';
      v_reason := format(
        'Automatically cancelled by the system because the provider did not accept the request within %s.',
        CASE
          WHEN v_auto_cancel_days = 1 THEN '1 day'
          ELSE format('%s days', v_auto_cancel_days)
        END
      );
      v_metadata := jsonb_build_object(
        'expiration_days', v_auto_cancel_days,
        'policy_key', 'request_auto_cancel_days'
      );

    ELSIF v_is_admin_force_cancel THEN
      v_admin_reason := NULLIF(btrim(COALESCE(current_setting('app.admin_force_cancel_reason', true), '')), '');
      v_actor_type := 'admin';
      v_reason_code := 'admin_force_cancelled';
      v_reason := CASE WHEN v_admin_reason IS NOT NULL THEN left(v_admin_reason, 500) ELSE NULL END;
      v_metadata := jsonb_build_object(
        'intervention', 'admin_force_cancel',
        'previous_status', OLD.status,
        'admin_id', v_actor_id
      );

    ELSIF v_is_dispute_resolution THEN
      v_actor_type := 'admin';
      v_reason_code := CASE
        WHEN NEW.status = 'completed' THEN 'dispute_resolved_completed'
        ELSE 'dispute_resolved_cancelled'
      END;
      v_reason := CASE WHEN v_dispute_note IS NOT NULL THEN left(v_dispute_note, 2000) ELSE NULL END;
      v_metadata := jsonb_build_object(
        'intervention', 'dispute_resolution',
        'dispute_id', v_dispute_id_raw,
        'previous_status', OLD.status,
        'admin_id', v_actor_id
      );

    ELSE
      SELECT pp.user_id INTO v_provider_user_id
      FROM public.provider_profiles pp
      WHERE pp.id = NEW.provider_id;

      IF v_actor_id IS NULL THEN
        IF NEW.status IN ('accepted', 'rejected', 'in_progress', 'delivered') THEN
          v_actor_id := COALESCE(v_provider_user_id, NEW.customer_id);
        ELSE
          v_actor_id := NEW.customer_id;
        END IF;
      END IF;

      IF v_actor_id = NEW.customer_id THEN
        v_actor_type := 'customer';
      ELSIF v_provider_user_id IS NOT NULL AND v_actor_id = v_provider_user_id THEN
        v_actor_type := 'provider';
      ELSE
        v_actor_type := 'admin';
      END IF;

      IF v_wp01_ctx = 'submit_delivery' AND NEW.status = 'delivered' THEN
        v_reason_code := 'delivery_submitted';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
      ELSIF v_wp01_ctx = 'request_revision' AND NEW.status = 'revision_requested' THEN
        v_reason_code := 'revision_requested';
        v_reason := CASE WHEN v_revision_reason IS NOT NULL THEN left(v_revision_reason, 2000) ELSE NULL END;
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id
        );
      ELSIF v_wp01_ctx = 'confirm_delivery' AND NEW.status = 'completed' THEN
        v_reason_code := 'customer_confirmed_delivery';
        v_metadata := jsonb_build_object(
          'delivery_id', NEW.current_delivery_id,
          'version_number', CASE WHEN v_delivery_ver ~ '^[0-9]+$' THEN v_delivery_ver::integer ELSE NULL END
        );
      END IF;
    END IF;

    INSERT INTO public.request_status_history (
      request_id, previous_status, new_status, changed_by, actor_type,
      reason_code, reason, metadata, created_at
    ) VALUES (
      NEW.id, OLD.status, NEW.status, v_actor_id, v_actor_type,
      v_reason_code, v_reason, v_metadata, timezone('utc', now())
    );
  END IF;

  RETURN NEW;
END;
$_$;


--
-- Name: record_subcategory_admin_activity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.record_subcategory_admin_activity() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_admin_id uuid := app_private.actor_id();
  v_action text;
BEGIN
  IF v_admin_id IS NULL THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF current_setting('app.skip_category_row_audit', true) = 'true' THEN
    RETURN COALESCE(NEW, OLD);
  END IF;

  IF TG_OP = 'INSERT' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      NEW.id::text,
      'create_subcategory',
      NULL,
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' THEN
    IF OLD.is_active IS DISTINCT FROM NEW.is_active
       AND OLD.category_id = NEW.category_id
       AND OLD.slug = NEW.slug
       AND OLD.name_ar = NEW.name_ar
       AND OLD.name_en = NEW.name_en
       AND OLD.description_ar IS NOT DISTINCT FROM NEW.description_ar
       AND OLD.description_en IS NOT DISTINCT FROM NEW.description_en
       AND OLD.icon_name IS NOT DISTINCT FROM NEW.icon_name
       AND OLD.sort_order = NEW.sort_order THEN
      v_action := CASE WHEN NEW.is_active THEN 'activate_subcategory' ELSE 'deactivate_subcategory' END;
    ELSE
      v_action := 'update_subcategory';
    END IF;

    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      NEW.id::text,
      v_action,
      to_jsonb(OLD),
      to_jsonb(NEW),
      NULL
    );
    RETURN NEW;
  END IF;

  IF TG_OP = 'DELETE' THEN
    PERFORM app_private.record_admin_activity(
      v_admin_id,
      'subcategory',
      OLD.id::text,
      'delete_subcategory',
      to_jsonb(OLD),
      NULL,
      NULL
    );
    RETURN OLD;
  END IF;

  RETURN COALESCE(NEW, OLD);
END;
$$;


--
-- Name: request_delivery_revision(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_delivery_revision(p_request_id uuid, p_delivery_id uuid, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_req public.service_requests%ROWTYPE;
  v_delivery public.request_deliveries%ROWTYPE;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL OR p_delivery_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id and delivery_id are required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 OR char_length(v_clean_reason) > 2000 THEN
    RAISE EXCEPTION 'REVISION_REASON_REQUIRED: A clear revision reason (5..2000 characters) is required.';
  END IF;

  -- Lock parent service_requests FIRST, then request_deliveries SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  IF v_req.customer_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer owner can request revisions.';
  END IF;

  IF v_req.status <> 'delivered' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Revisions can only be requested while the order is in delivered status.';
  END IF;

  IF v_req.current_delivery_id IS DISTINCT FROM p_delivery_id THEN
    RAISE EXCEPTION 'STALE_DELIVERY_VERSION: Please review the latest delivery submission.';
  END IF;

  SELECT *
  INTO v_delivery
  FROM public.request_deliveries
  WHERE id = p_delivery_id
    AND request_id = p_request_id
  FOR UPDATE;

  IF NOT FOUND OR v_delivery.review_status <> 'pending_review' THEN
    RAISE EXCEPTION 'DELIVERY_ALREADY_REVIEWED: This delivery version is no longer pending review.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'request_revision', true);
  PERFORM set_config('app.wp01_revision_reason', left(v_clean_reason, 1800), true);

  UPDATE public.request_deliveries
  SET
    review_status = 'revision_requested',
    customer_feedback = v_clean_reason,
    reviewed_by = v_uid,
    reviewed_at = timezone('utc', now())
  WHERE id = v_delivery.id;

  UPDATE public.service_requests
  SET status = 'revision_requested'
  WHERE id = v_req.id
    AND status = 'delivered';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery.id,
    'version_number', v_delivery.version_number,
    'status', 'revision_requested'
  );
END;
$$;


--
-- Name: request_dispute_appeal(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_dispute_appeal(p_dispute_id uuid, p_appeal_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_reason text := NULLIF(btrim(COALESCE(p_appeal_reason, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_now timestamptz := timezone('utc', now());
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_dispute_id IS NULL OR v_clean_reason IS NULL OR char_length(v_clean_reason) < 15 OR char_length(v_clean_reason) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal reason must be between 15 and 2000 characters.';
  END IF;

  -- Lock parent request FIRST, dispute SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only participants in this transaction may appeal this decision.';
  END IF;

  IF v_dispute.status NOT IN ('resolved', 'resolved_resume', 'resolved_cancelled', 'resolved_completed', 'dismissed') THEN
    RAISE EXCEPTION 'APPEAL_NOT_ELIGIBLE: Only closed administrative decisions can be appealed.';
  END IF;

  IF v_dispute.appeal_status <> 'none' THEN
    RAISE EXCEPTION 'APPEAL_ALREADY_SUBMITTED: An appeal has already been recorded for this case.';
  END IF;

  IF v_dispute.appeal_eligible_until IS NULL OR v_now > v_dispute.appeal_eligible_until THEN
    RAISE EXCEPTION 'APPEAL_WINDOW_EXPIRED: The appeal window for this decision has expired.';
  END IF;

  PERFORM set_config('app.wp03_rpc_context', 'appeal_dispute', true);

  -- Preserve original decision columns immutably; open appeal tracking cleanly
  UPDATE public.request_disputes
  SET
    status = 'appealed',
    preserve_evidence_hold = true,
    appealed_at = v_now,
    appeal_reason = v_clean_reason,
    appeal_requested_by = v_uid,
    appeal_status = 'pending',
    updated_at = v_now
  WHERE id = v_dispute.id;

  UPDATE public.service_requests
  SET
    evidence_preservation_hold = true,
    has_active_dispute = CASE
      WHEN status IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN true
      ELSE has_active_dispute
    END,
    active_dispute_id = v_dispute.id
  WHERE id = v_req.id;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body, metadata
  ) VALUES (
    v_dispute.id,
    v_uid,
    v_actor_role,
    'appeal_request',
    'participants_and_admins',
    v_clean_reason,
    jsonb_build_object(
      'original_resolved_by', v_dispute.resolved_by,
      'original_outcome', v_dispute.resolution_outcome
    )
  );

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE WHEN v_actor_role = 'customer' THEN 'dispute_appeal_for_provider' ELSE 'dispute_appeal_for_customer' END,
      'تم تقديم طلب استئناف على قرار النزاع ' || v_dispute.case_number,
      'تقدم الطرف الآخر بطلب مراجعة لقرار النزاع، وسيتم فحصه من قِبل مراجع إداري مستقل مع الحفاظ على الأدلة.',
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'dispute_id', v_dispute.id,
    'status', 'appealed',
    'appeal_status', 'pending'
  );
END;
$$;


--
-- Name: request_stage_deadline_extension(uuid, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_stage_deadline_extension(p_request_id uuid, p_extension_hours integer, p_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_max_extensions integer := COALESCE((v_policy->>'max_extensions_per_request')::integer, 2);
  v_max_hours integer := COALESCE((v_policy->>'max_extension_hours')::integer, 168);
  v_clean_reason text := NULLIF(btrim(COALESCE(p_reason, '')), '');
  v_now timestamptz := timezone('utc', now());
  v_base_deadline timestamptz;
  v_proposed_deadline timestamptz;
  v_extension_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_reason IS NULL OR char_length(v_clean_reason) < 5 OR char_length(v_clean_reason) > 1000 THEN
    RAISE EXCEPTION 'EXTENSION_REASON_REQUIRED: Please provide a clear reason (5..1000 characters).';
  END IF;

  IF p_extension_hours IS NULL OR p_extension_hours < 1 OR p_extension_hours > v_max_hours THEN
    RAISE EXCEPTION 'EXTENSION_HOURS_OUT_OF_RANGE: Extension hours must be between 1 and % hours.', v_max_hours;
  END IF;

  -- Lock parent request FIRST to prevent races with state transitions or disputes
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only request participants may request a deadline extension.';
  END IF;

  IF COALESCE(v_req.has_active_dispute, false) = true OR v_req.deadline_paused_at IS NOT NULL THEN
    RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot request a deadline extension while a dispute hold is active.';
  END IF;

  IF v_req.current_stage_type IS NULL
     OR v_req.current_stage_type NOT IN ('customer_payment', 'service_execution', 'delivery_review', 'revision_delivery')
     OR v_req.stage_deadline_at IS NULL THEN
    RAISE EXCEPTION 'STAGE_NOT_EXTENDABLE: Current stage does not have an extendable deadline.';
  END IF;

  -- Role eligibility per stage:
  -- Provider may request extension on `service_execution` and `revision_delivery`.
  -- Customer may request extension on `customer_payment` and `delivery_review`.
  IF v_req.current_stage_type IN ('service_execution', 'revision_delivery') AND v_actor_role <> 'provider' THEN
    RAISE EXCEPTION 'FORBIDDEN_STAGE_ROLE: Only the provider can request an execution or revision deadline extension.';
  END IF;
  IF v_req.current_stage_type IN ('customer_payment', 'delivery_review') AND v_actor_role <> 'customer' THEN
    RAISE EXCEPTION 'FORBIDDEN_STAGE_ROLE: Only the customer can request a payment or delivery-review deadline extension.';
  END IF;

  IF COALESCE(v_req.deadline_extensions_used, 0) >= v_max_extensions THEN
    RAISE EXCEPTION 'EXTENSION_LIMIT_REACHED: Maximum allowed deadline extensions (%) reached for this request.', v_max_extensions;
  END IF;

  IF EXISTS (
    SELECT 1
    FROM public.request_deadline_extensions e
    WHERE e.request_id = v_req.id
      AND e.status = 'pending_approval'
  ) THEN
    RAISE EXCEPTION 'EXTENSION_ALREADY_PENDING: Another deadline extension request is already awaiting counterparty approval.';
  END IF;

  v_base_deadline := GREATEST(v_req.stage_deadline_at, v_now);
  v_proposed_deadline := v_base_deadline + make_interval(hours => p_extension_hours);

  INSERT INTO public.request_deadline_extensions (
    request_id,
    stage_type,
    requested_by,
    requested_by_role,
    previous_deadline_at,
    proposed_deadline_at,
    extension_hours,
    reason,
    status
  ) VALUES (
    v_req.id,
    v_req.current_stage_type,
    v_uid,
    v_actor_role,
    v_req.stage_deadline_at,
    v_proposed_deadline,
    p_extension_hours,
    v_clean_reason,
    'pending_approval'
  )
  RETURNING id INTO v_extension_id;

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(p.preferred_locale, 'ar')
    INTO v_counterparty_locale
    FROM public.profiles p
    WHERE p.id = v_counterparty_id;

    SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
    INTO v_service_title_ar, v_service_title_en
    FROM public.services s
    WHERE s.id = v_req.service_id;

    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE
        WHEN v_actor_role = 'provider' THEN 'deadline_extension_for_customer'
        ELSE 'deadline_extension_for_provider'
      END,
      CASE
        WHEN v_counterparty_locale = 'en' THEN 'Deadline Extension Requested'
        ELSE 'طلب تمديد مهلة المرحلة الحالية'
      END,
      left(
        CASE
          WHEN v_counterparty_locale = 'en' THEN format(
            'A +%s hour deadline extension was requested on "%s". Please review and approve or decline.',
            p_extension_hours,
            COALESCE(v_service_title_en, v_service_title_ar, 'Service')
          )
          ELSE format(
            'تم طلب تمديد المهلة بمقدار %s ساعة على طلب خدمة "%s". يرجى مراجعة الطلب والموافقة عليه أو رفضه.',
            p_extension_hours,
            COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
          )
        END,
        1000
      ),
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object(
    'extension_id', v_extension_id,
    'request_id', v_req.id,
    'stage_type', v_req.current_stage_type,
    'previous_deadline_at', v_req.stage_deadline_at,
    'proposed_deadline_at', v_proposed_deadline,
    'extension_hours', p_extension_hours,
    'status', 'pending_approval'
  );
END;
$$;


--
-- Name: request_trust_violation_appeal(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.request_trust_violation_appeal(p_entry_id uuid, p_appeal_reason text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_reason text := NULLIF(btrim(COALESCE(p_appeal_reason, '')), '');
  v_entry public.trust_violation_ledger%ROWTYPE;
  v_now timestamptz := timezone('utc', now());
BEGIN
  -- Note: even a restricted or temporarily suspended user may submit an eligible appeal!
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Sign-in required.';
  END IF;

  IF v_reason IS NULL OR char_length(v_reason) < 15 OR char_length(v_reason) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Appeal reason (15..2000 chars) is required.';
  END IF;

  SELECT * INTO v_entry FROM public.trust_violation_ledger WHERE id = p_entry_id FOR UPDATE;
  IF NOT FOUND OR v_entry.subject_user_id <> v_uid OR v_entry.entry_kind <> 'violation' OR v_entry.approval_status <> 'approved' THEN
    RAISE EXCEPTION 'FORBIDDEN: Violation record is not eligible for appeal by this user.';
  END IF;

  IF v_entry.appeal_status <> 'none' THEN
    RAISE EXCEPTION 'APPEAL_ALREADY_SUBMITTED: An appeal has already been recorded for this violation.';
  END IF;

  IF v_entry.appeal_eligible_until IS NULL OR v_now > v_entry.appeal_eligible_until THEN
    RAISE EXCEPTION 'APPEAL_WINDOW_EXPIRED: The appeal window for this violation has closed.';
  END IF;

  PERFORM set_config('app.wp06_rpc_context', 'appeal_violation', true);

  UPDATE public.trust_violation_ledger
  SET appeal_status = 'pending', appeal_reason = v_reason, appealed_at = v_now
  WHERE id = v_entry.id;

  RETURN jsonb_build_object('ok', true, 'entry_id', v_entry.id, 'appeal_status', 'pending');
END;
$$;


--
-- Name: respond_stage_deadline_extension(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.respond_stage_deadline_extension(p_extension_id uuid, p_decision text, p_review_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_note text := NULLIF(btrim(COALESCE(p_review_note, '')), '');
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_ext public.request_deadline_extensions%ROWTYPE;
  v_provider_user_id uuid;
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_max_extensions integer := COALESCE((v_policy->>'max_extensions_per_request')::integer, 2);
  v_now timestamptz := timezone('utc', now());
  v_requester_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_extension_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: extension_id is required.';
  END IF;

  IF v_clean_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Decision must be approved or rejected.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 1000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Review note cannot exceed 1000 characters.';
  END IF;

  SELECT e.request_id
  INTO v_target_request_id
  FROM public.request_deadline_extensions e
  WHERE e.id = p_extension_id;

  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Deadline extension request was not found.';
  END IF;

  -- Lock parent request FIRST, then extension row SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = v_target_request_id
  FOR UPDATE;

  SELECT *
  INTO v_ext
  FROM public.request_deadline_extensions
  WHERE id = p_extension_id
  FOR UPDATE;

  IF v_ext.status <> 'pending_approval' THEN
    RAISE EXCEPTION 'EXTENSION_ALREADY_REVIEWED: This deadline extension request has already been processed.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  -- Strictly prevent unilateral self-approval! Only the OTHER party can respond.
  IF v_uid = v_ext.requested_by THEN
    RAISE EXCEPTION 'SELF_APPROVAL_FORBIDDEN: You cannot approve or reject your own deadline extension request.';
  END IF;

  IF v_ext.requested_by_role = 'provider' AND v_uid IS DISTINCT FROM v_req.customer_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer can approve or reject a provider extension request.';
  END IF;

  IF v_ext.requested_by_role = 'customer' AND (v_provider_user_id IS NULL OR v_uid IS DISTINCT FROM v_provider_user_id) THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can approve or reject a customer extension request.';
  END IF;

  IF v_req.status IN ('completed', 'rejected', 'cancelled') OR COALESCE(v_req.has_active_dispute, false) = true THEN
    RAISE EXCEPTION 'REQUEST_NOT_ELIGIBLE: Cannot approve or reject extensions while closed or under dispute hold.';
  END IF;

  IF v_clean_decision = 'approved' THEN
    IF v_req.current_stage_type IS DISTINCT FROM v_ext.stage_type THEN
      RAISE EXCEPTION 'STAGE_CHANGED: The transaction has moved to a different stage since this extension was requested.';
    END IF;
    IF COALESCE(v_req.deadline_extensions_used, 0) >= v_max_extensions THEN
      RAISE EXCEPTION 'EXTENSION_LIMIT_REACHED: Maximum allowed deadline extensions reached.';
    END IF;

    PERFORM set_config('app.wp04_rpc_context', 'respond_extension', true);

    UPDATE public.service_requests
    SET
      stage_deadline_at = v_ext.proposed_deadline_at,
      deadline_overdue_at = CASE WHEN v_ext.proposed_deadline_at > v_now THEN NULL ELSE deadline_overdue_at END,
      deadline_extensions_used = COALESCE(deadline_extensions_used, 0) + 1
    WHERE id = v_req.id;

    PERFORM set_config('app.wp04_rpc_context', '', true);
  END IF;

  UPDATE public.request_deadline_extensions
  SET
    status = v_clean_decision,
    reviewed_by = v_uid,
    reviewed_at = v_now,
    review_note = v_clean_note
  WHERE id = v_ext.id;

  SELECT COALESCE(p.preferred_locale, 'ar')
  INTO v_requester_locale
  FROM public.profiles p
  WHERE p.id = v_ext.requested_by;

  SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
  INTO v_service_title_ar, v_service_title_en
  FROM public.services s
  WHERE s.id = v_req.service_id;

  INSERT INTO public.notifications (
    recipient_id, type, title, message, related_entity_id, is_read
  ) VALUES (
    v_ext.requested_by,
    CASE
      WHEN v_ext.requested_by_role = 'customer' THEN 'deadline_extension_for_customer'
      ELSE 'deadline_extension_for_provider'
    END,
    CASE
      WHEN v_clean_decision = 'approved' AND v_requester_locale = 'en' THEN 'Deadline Extension Approved'
      WHEN v_clean_decision = 'approved' THEN 'تمت الموافقة على تمديد المهلة'
      WHEN v_requester_locale = 'en' THEN 'Deadline Extension Declined'
      ELSE 'تم رفض طلب تمديد المهلة'
    END,
    left(
      CASE
        WHEN v_clean_decision = 'approved' AND v_requester_locale = 'en' THEN format(
          'Your +%s hour deadline extension on "%s" was approved.',
          v_ext.extension_hours,
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        WHEN v_clean_decision = 'approved' THEN format(
          'تمت الموافقة على تمديد المهلة بمقدار %s ساعة على طلب خدمة "%s".',
          v_ext.extension_hours,
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
        WHEN v_requester_locale = 'en' THEN format(
          'Your deadline extension request on "%s" was declined.',
          COALESCE(v_service_title_en, v_service_title_ar, 'Service')
        )
        ELSE format(
          'تم رفض طلب تمديد المهلة على طلب خدمة "%s".',
          COALESCE(v_service_title_ar, v_service_title_en, 'خدمة')
        )
      END,
      1000
    ),
    v_req.id,
    false
  );

  RETURN jsonb_build_object(
    'extension_id', v_ext.id,
    'request_id', v_req.id,
    'status', v_clean_decision,
    'new_deadline_at', CASE WHEN v_clean_decision = 'approved' THEN v_ext.proposed_deadline_at ELSE v_req.stage_deadline_at END
  );
END;
$$;


--
-- Name: review_payment_receipt_atomic(uuid, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.review_payment_receipt_atomic(p_receipt_id uuid, p_decision text, p_rejection_reason text DEFAULT NULL::text, p_provider_review_note text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_decision text := lower(btrim(COALESCE(p_decision, '')));
  v_clean_reason text := NULLIF(btrim(COALESCE(p_rejection_reason, '')), '');
  v_clean_note text := NULLIF(btrim(COALESCE(p_provider_review_note, '')), '');
  v_target_request_id uuid;
  v_req public.service_requests%ROWTYPE;
  v_receipt public.payment_receipts%ROWTYPE;
  v_provider_user_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_receipt_id IS NULL OR v_decision NOT IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Valid receipt_id and decision (confirmed | rejected) are required.';
  END IF;

  IF v_decision = 'rejected' AND (v_clean_reason IS NULL OR char_length(v_clean_reason) < 3 OR char_length(v_clean_reason) > 500) THEN
    RAISE EXCEPTION 'REJECTION_REASON_REQUIRED: A rejection reason (3..500 chars) is required.';
  END IF;

  IF v_clean_note IS NOT NULL AND char_length(v_clean_note) > 500 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: provider_review_note cannot exceed 500 characters.';
  END IF;

  SELECT pr.request_id
  INTO v_target_request_id
  FROM public.payment_receipts pr
  WHERE pr.id = p_receipt_id;

  IF v_target_request_id IS NULL THEN
    RAISE EXCEPTION 'NOT_FOUND: Payment receipt was not found.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `payment_receipts` SECOND
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = v_target_request_id
  FOR UPDATE;

  SELECT *
  INTO v_receipt
  FROM public.payment_receipts
  WHERE id = p_receipt_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Payment receipt was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_receipt.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can confirm or reject a payment receipt.';
  END IF;

  IF v_req.status IN ('rejected', 'cancelled', 'completed') THEN
    RAISE EXCEPTION 'REQUEST_TERMINAL: Cannot review receipts on a closed/terminal request.';
  END IF;

  IF v_receipt.status <> 'pending_review' THEN
    RAISE EXCEPTION 'RECEIPT_ALREADY_REVIEWED: Payment receipt has already been reviewed.';
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'review_receipt', true);

  UPDATE public.payment_receipts
  SET
    status = v_decision,
    reviewed_by = v_uid,
    reviewed_at = timezone('utc', now()),
    rejection_reason = CASE WHEN v_decision = 'rejected' THEN v_clean_reason ELSE NULL END,
    provider_review_note = v_clean_note
  WHERE id = v_receipt.id
    AND status = 'pending_review';

  RETURN jsonb_build_object(
    'receipt_id', v_receipt.id,
    'request_id', v_req.id,
    'status', v_decision,
    'payment_gate', public.compute_request_payment_gate(v_req.id)
  );
END;
$$;


--
-- Name: revoke_user_auth_sessions(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.revoke_user_auth_sessions(p_target_user_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF p_target_user_id IS NULL THEN
    RETURN;
  END IF;

  DELETE FROM public.personal_access_tokens WHERE tokenable_id = p_target_user_id;
END;
$$;


--
-- Name: search_marketplace(text, text[], text[], text, text, text, text[], text[], text, numeric, numeric, integer, numeric, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.search_marketplace(p_scope text DEFAULT 'all'::text, p_tokens text[] DEFAULT ARRAY[]::text[], p_core_tokens text[] DEFAULT ARRAY[]::text[], p_normalized_query text DEFAULT ''::text, p_category_slug text DEFAULT NULL::text, p_subcategory_slug text DEFAULT NULL::text, p_city_aliases text[] DEFAULT NULL::text[], p_area_aliases text[] DEFAULT NULL::text[], p_delivery_type text DEFAULT NULL::text, p_min_price numeric DEFAULT NULL::numeric, p_max_price numeric DEFAULT NULL::numeric, p_min_experience integer DEFAULT NULL::integer, p_min_rating numeric DEFAULT NULL::numeric, p_sort text DEFAULT 'relevance'::text, p_page integer DEFAULT 1, p_page_size integer DEFAULT 12) RETURNS jsonb
    LANGUAGE plpgsql STABLE
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_size integer;
  v_max_page integer;
  v_page integer;
  v_offset integer;
  v_sort text;
  v_tokens text[];
  v_core_sanitized text[];
  v_core text[];
  v_has_q boolean;
  v_needed integer;
  v_patterns text[];
  v_nq text;
  v_category_slug text;
  v_subcategory_slug text;
  v_city_aliases text[];
  v_area_aliases text[];
  v_delivery_type text;
  v_services_total integer := 0;
  v_services_items jsonb := '[]'::jsonb;
  v_providers_total integer := 0;
  v_providers_items jsonb := '[]'::jsonb;
  v_metadata jsonb;
BEGIN
  -- Defensive pagination bounds (limit: 1..50, offset: 0..5000, overflow-safe)
  v_size := LEAST(GREATEST(COALESCE(p_page_size, 12), 1), 50);
  v_max_page := (5000 / v_size) + 1;
  v_page := LEAST(GREATEST(COALESCE(p_page, 1), 1), v_max_page);
  v_offset := LEAST((v_page - 1) * v_size, 5000);

  v_sort := CASE
    WHEN p_sort IN ('relevance', 'price_asc', 'price_desc', 'experience', 'rating', 'newest') THEN p_sort
    ELSE 'relevance'
  END;

  -- Defensive array & string bounds (SEC-02):
  -- - p_tokens & p_core_tokens: max 12 distinct non-empty tokens, <= 64 chars each
  -- - p_city_aliases & p_area_aliases: max 10 distinct non-empty aliases, <= 64 chars each
  -- - p_normalized_query: <= 128 chars before normalization
  v_tokens := app_private.sanitize_search_array(p_tokens, 12, 64);
  v_has_q := cardinality(v_tokens) > 0;
  v_core_sanitized := CASE
    WHEN v_has_q THEN app_private.sanitize_search_array(p_core_tokens, 12, 64)
    ELSE ARRAY[]::text[]
  END;
  v_core := CASE
    WHEN NOT v_has_q THEN ARRAY[]::text[]
    WHEN cardinality(v_core_sanitized) > 0 THEN v_core_sanitized
    ELSE v_tokens
  END;
  v_patterns := CASE
    WHEN v_has_q THEN app_private.token_patterns(v_tokens)
    ELSE ARRAY[]::text[]
  END;
  v_nq := app_private.normalize_search_text(left(COALESCE(p_normalized_query, ''), 128));

  v_category_slug := CASE
    WHEN p_category_slug IS NULL THEN NULL
    ELSE left(p_category_slug, 120)
  END;
  v_subcategory_slug := CASE
    WHEN p_subcategory_slug IS NULL THEN NULL
    ELSE left(p_subcategory_slug, 120)
  END;
  v_city_aliases := CASE
    WHEN p_city_aliases IS NULL THEN NULL
    ELSE app_private.sanitize_search_array(p_city_aliases, 10, 64)
  END;
  v_area_aliases := CASE
    WHEN p_area_aliases IS NULL THEN NULL
    ELSE app_private.sanitize_search_array(p_area_aliases, 10, 64)
  END;
  v_delivery_type := CASE
    WHEN p_delivery_type IS NULL THEN NULL
    ELSE left(p_delivery_type, 32)
  END;

  v_needed := CASE
    WHEN cardinality(v_core) <= 2 THEN cardinality(v_core)
    ELSE ceil(cardinality(v_core) * 0.7)::int
  END;

  -- ------------------------------------------------------------------------
  -- Services
  -- ------------------------------------------------------------------------
  IF p_scope IN ('all', 'services') THEN
    WITH rt AS (
      SELECT
        rv.provider_id,
        round(avg(rv.rating)::numeric, 2) AS avg_rating,
        count(*)::int AS review_count
      FROM public.reviews rv
      WHERE rv.is_visible = true
      GROUP BY rv.provider_id
    ),
    cand AS (
      SELECT s2.id
      FROM public.services s2
      WHERE v_has_q
        AND app_private.service_search_doc(
          s2.title_ar, s2.title_en, s2.description_ar, s2.description_en,
          s2.pricing_unit, s2.city, s2.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s3.id
      FROM public.services s3
      JOIN public.provider_profiles p3 ON p3.id = s3.provider_id
      WHERE v_has_q
        AND app_private.provider_search_doc(
          p3.display_name, p3.headline_ar, p3.headline_en, p3.primary_specialization,
          p3.bio_ar, p3.bio_en, p3.experience_summary, p3.skills, p3.city, p3.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s4.id
      FROM public.services s4
      JOIN public.categories c4 ON c4.id = s4.category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c4.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c4.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s5.id
      FROM public.services s5
      JOIN public.subcategories sc5 ON sc5.id = s5.subcategory_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(sc5.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(sc5.name_en) LIKE ANY (v_patterns)
        )
    ),
    base AS (
      SELECT
        s.id,
        s.created_at,
        s.price_amount,
        pp.years_of_experience AS exp,
        (pp.verification_status::text = 'verified') AS verified,
        rt.avg_rating,
        COALESCE(rt.review_count, 0) AS review_count,
        f.t_ar, f.t_en, f.d_ar, f.d_en, f.pu, f.s_city, f.s_area,
        f.p_name, f.p_spec, f.h_ar, f.h_en, f.p_skills,
        f.sc_ar, f.sc_en, f.c_ar, f.c_en
      FROM public.services s
      JOIN public.provider_profiles pp ON pp.id = s.provider_id AND pp.is_published = true
      JOIN public.public_profiles pub ON pub.id = pp.user_id
      JOIN public.categories c ON c.id = s.category_id AND c.is_active = true
      LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id
      LEFT JOIN rt ON rt.provider_id = pp.id
      CROSS JOIN LATERAL (
        SELECT
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.title_ar) END AS t_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.title_en) END AS t_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.description_ar) END AS d_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.description_en) END AS d_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(s.pricing_unit) END AS pu,
          app_private.normalize_search_text(s.city) AS s_city,
          app_private.normalize_search_text(s.area) AS s_area,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.display_name) END AS p_name,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.primary_specialization) END AS p_spec,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_ar) END AS h_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_en) END AS h_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(app_private.immutable_array_text(pp.skills)) END AS p_skills,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(sc.name_ar) END AS sc_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(sc.name_en) END AS sc_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c.name_ar) END AS c_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c.name_en) END AS c_en
      ) f
      WHERE s.status = 'published'
        AND s.is_active = true
        AND (sc.id IS NULL OR sc.is_active = true)
        AND (NOT v_has_q OR s.id IN (SELECT id FROM cand))
        AND (v_category_slug IS NULL OR c.slug = v_category_slug)
        AND (v_subcategory_slug IS NULL OR sc.slug = v_subcategory_slug)
        AND (
          v_city_aliases IS NULL
          OR app_private.location_matches(
            v_city_aliases,
            f.s_city,
            app_private.normalize_search_text(pp.city),
            app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          v_area_aliases IS NULL
          OR app_private.location_matches(
            v_area_aliases,
            f.s_area,
            app_private.normalize_search_text(pp.area),
            app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          v_delivery_type IS NULL
          OR (
            COALESCE(
              s.delivery_type::text,
              CASE s.delivery_mode::text
                WHEN 'remote' THEN 'remote'
                WHEN 'onsite' THEN 'in_person'
                ELSE 'both'
              END
            ) = v_delivery_type
            OR (
              v_delivery_type IN ('remote', 'in_person')
              AND COALESCE(
                s.delivery_type::text,
                CASE s.delivery_mode::text
                  WHEN 'remote' THEN 'remote'
                  WHEN 'onsite' THEN 'in_person'
                  ELSE 'both'
                END
              ) = 'both'
            )
          )
        )
        AND (p_min_price IS NULL OR (s.price_amount IS NOT NULL AND s.price_amount >= p_min_price))
        AND (p_max_price IS NULL OR (s.price_amount IS NOT NULL AND s.price_amount <= p_max_price))
        AND (p_min_experience IS NULL OR pp.years_of_experience >= p_min_experience)
        AND (
          p_min_rating IS NULL
          OR (COALESCE(rt.review_count, 0) > 0 AND rt.avg_rating >= p_min_rating)
        )
    ),
    scored AS (
      SELECT
        b.*,
        m.c_name, m.c_provider, m.c_spec, m.c_sub, m.c_cat, m.c_kw, m.c_skill, m.c_loc, m.cov_all, m.phrase,
        CASE
          WHEN NOT v_has_q THEN CASE WHEN b.verified THEN 110 ELSE 100 END
          ELSE
            45 * m.c_name + 45 * m.c_provider + 36 * m.c_spec + 32 * m.c_sub
            + 28 * m.c_cat + 18 * m.c_kw + 30 * m.c_skill + 14 * m.c_loc
            + CASE WHEN m.phrase THEN 45 ELSE 0 END
            + CASE WHEN cardinality(v_core) > 1 AND m.cov_all = cardinality(v_core) THEN 20 ELSE 0 END
            + CASE WHEN b.verified THEN 5 ELSE 0 END
        END AS score
      FROM base b
      CROSS JOIN LATERAL (
        SELECT
          app_private.token_coverage(v_core, b.t_ar, b.t_en) AS c_name,
          app_private.token_coverage(v_core, b.p_name) AS c_provider,
          app_private.token_coverage(v_core, b.p_spec, b.h_ar, b.h_en) AS c_spec,
          app_private.token_coverage(v_core, b.sc_ar, b.sc_en) AS c_sub,
          app_private.token_coverage(v_core, b.c_ar, b.c_en) AS c_cat,
          app_private.token_coverage(v_core, b.d_ar, b.d_en) AS c_kw,
          app_private.token_coverage(v_core, b.p_skills) AS c_skill,
          app_private.token_coverage(v_core, b.s_city, b.s_area, b.pu) AS c_loc,
          app_private.token_coverage(
            v_core,
            b.t_ar, b.t_en, b.d_ar, b.d_en, b.pu, b.s_city, b.s_area,
            b.p_name, b.p_spec, b.h_ar, b.h_en, b.p_skills, b.sc_ar, b.sc_en, b.c_ar, b.c_en
          ) AS cov_all,
          (v_nq <> '' AND (b.t_ar LIKE '%' || app_private.escape_like(v_nq) || '%'
            OR b.t_en LIKE '%' || app_private.escape_like(v_nq) || '%')) AS phrase
      ) m
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE NOT v_has_q OR (cov_all >= v_needed AND score > 0)
    ),
    paged AS (
      SELECT
        f.*,
        row_number() OVER (
          ORDER BY
            CASE WHEN v_sort = 'price_asc' THEN f.price_amount END ASC NULLS LAST,
            CASE WHEN v_sort = 'price_desc' THEN f.price_amount END DESC NULLS LAST,
            CASE WHEN v_sort = 'experience' THEN f.exp END DESC,
            CASE WHEN v_sort = 'rating' THEN f.avg_rating END DESC NULLS LAST,
            CASE WHEN v_sort = 'rating' THEN f.review_count END DESC,
            CASE WHEN v_sort <> 'newest' THEN f.score END DESC,
            f.created_at DESC,
            f.id
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_size
    )
    SELECT
      (SELECT count(*)::int FROM filtered),
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'score', p.score,
              'avg_rating', p.avg_rating,
              'review_count', p.review_count,
              'reasons', to_jsonb(array_remove(ARRAY[
                CASE WHEN p.c_name > 0 THEN 'serviceName' END,
                CASE WHEN p.c_provider > 0 THEN 'providerName' END,
                CASE WHEN p.c_spec > 0 THEN 'specialty' END,
                CASE WHEN p.c_sub > 0 THEN 'subcategory' END,
                CASE WHEN p.c_cat > 0 THEN 'category' END,
                CASE WHEN p.c_kw > 0 OR p.c_skill > 0 OR p.c_loc > 0 THEN 'keyword' END
              ], NULL))
            )
            ORDER BY p.rn
          )
          FROM paged p
        ),
        '[]'::jsonb
      )
    INTO v_services_total, v_services_items;
  END IF;

  -- ------------------------------------------------------------------------
  -- Providers
  -- ------------------------------------------------------------------------
  IF p_scope IN ('all', 'providers') THEN
    WITH rt AS (
      SELECT
        rv.provider_id,
        round(avg(rv.rating)::numeric, 2) AS avg_rating,
        count(*)::int AS review_count
      FROM public.reviews rv
      WHERE rv.is_visible = true
      GROUP BY rv.provider_id
    ),
    cand AS (
      SELECT p2.id
      FROM public.provider_profiles p2
      WHERE v_has_q
        AND app_private.provider_search_doc(
          p2.display_name, p2.headline_ar, p2.headline_en, p2.primary_specialization,
          p2.bio_ar, p2.bio_en, p2.experience_summary, p2.skills, p2.city, p2.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT s3.provider_id
      FROM public.services s3
      WHERE v_has_q
        AND app_private.service_search_doc(
          s3.title_ar, s3.title_en, s3.description_ar, s3.description_en,
          s3.pricing_unit, s3.city, s3.area
        ) LIKE ANY (v_patterns)
      UNION
      SELECT p4.id
      FROM public.provider_profiles p4
      JOIN public.categories c4 ON c4.id = p4.primary_category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c4.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c4.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s5.provider_id
      FROM public.services s5
      JOIN public.categories c5 ON c5.id = s5.category_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(c5.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(c5.name_en) LIKE ANY (v_patterns)
        )
      UNION
      SELECT s6.provider_id
      FROM public.services s6
      JOIN public.subcategories sc6 ON sc6.id = s6.subcategory_id
      WHERE v_has_q
        AND (
          app_private.normalize_search_text(sc6.name_ar) LIKE ANY (v_patterns)
          OR app_private.normalize_search_text(sc6.name_en) LIKE ANY (v_patterns)
        )
    ),
    base AS (
      SELECT
        pp.id,
        pp.created_at,
        pp.years_of_experience AS exp,
        (pp.verification_status::text = 'verified') AS verified,
        rt.avg_rating,
        COALESCE(rt.review_count, 0) AS review_count,
        sv.min_price,
        sv.max_price,
        f.p_name, f.p_spec, f.h_ar, f.h_en, f.p_skills, f.bio_ar, f.bio_en, f.exp_sum,
        f.p_city, f.p_area, f.c0_ar, f.c0_en,
        sv.svc_titles, sv.svc_descs, sv.svc_cats
      FROM public.provider_profiles pp
      JOIN public.public_profiles pub ON pub.id = pp.user_id
      LEFT JOIN public.categories c0 ON c0.id = pp.primary_category_id AND c0.is_active = true
      LEFT JOIN rt ON rt.provider_id = pp.id
      CROSS JOIN LATERAL (
        SELECT
          min(s.price_amount) FILTER (WHERE s.price_amount IS NOT NULL) AS min_price,
          max(s.price_amount) FILTER (WHERE s.price_amount IS NOT NULL) AS max_price,
          COALESCE(array_agg(DISTINCT c.slug), ARRAY[]::text[]) AS cat_slugs,
          COALESCE(array_agg(DISTINCT sc.slug) FILTER (WHERE sc.slug IS NOT NULL), ARRAY[]::text[]) AS sub_slugs,
          COALESCE(bool_or(
            s.price_amount IS NOT NULL
            AND (p_min_price IS NULL OR s.price_amount >= p_min_price)
            AND (p_max_price IS NULL OR s.price_amount <= p_max_price)
          ), false) AS in_price,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(s.title_ar || ' ' || coalesce(s.title_en, '')), ' '
          ) END AS svc_titles,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(coalesce(s.description_ar, '') || ' ' || coalesce(s.description_en, '')), ' '
          ) END AS svc_descs,
          CASE WHEN v_has_q THEN string_agg(
            app_private.normalize_search_text(
              c.name_ar || ' ' || coalesce(c.name_en, '') || ' ' ||
              coalesce(sc.name_ar, '') || ' ' || coalesce(sc.name_en, '')
            ), ' '
          ) END AS svc_cats
        FROM public.services s
        JOIN public.categories c ON c.id = s.category_id AND c.is_active = true
        LEFT JOIN public.subcategories sc ON sc.id = s.subcategory_id AND sc.is_active = true
        WHERE s.provider_id = pp.id
          AND s.status = 'published'
          AND s.is_active = true
      ) sv
      CROSS JOIN LATERAL (
        SELECT
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.display_name) END AS p_name,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.primary_specialization) END AS p_spec,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_ar) END AS h_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.headline_en) END AS h_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(app_private.immutable_array_text(pp.skills)) END AS p_skills,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.bio_ar) END AS bio_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.bio_en) END AS bio_en,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(pp.experience_summary) END AS exp_sum,
          app_private.normalize_search_text(pp.city) AS p_city,
          app_private.normalize_search_text(pp.area) AS p_area,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c0.name_ar) END AS c0_ar,
          CASE WHEN v_has_q THEN app_private.normalize_search_text(c0.name_en) END AS c0_en
      ) f
      WHERE pp.is_published = true
        AND (NOT v_has_q OR pp.id IN (SELECT id FROM cand))
        AND (
          v_category_slug IS NULL
          OR c0.slug = v_category_slug
          OR v_category_slug = ANY (sv.cat_slugs)
        )
        AND (v_subcategory_slug IS NULL OR v_subcategory_slug = ANY (sv.sub_slugs))
        AND (
          v_city_aliases IS NULL
          OR app_private.location_matches(
            v_city_aliases, f.p_city, app_private.normalize_search_text(pub.city)
          )
        )
        AND (
          v_area_aliases IS NULL
          OR app_private.location_matches(
            v_area_aliases, f.p_area, app_private.normalize_search_text(pub.area)
          )
        )
        AND (
          v_delivery_type IS NULL
          OR pp.delivery_preference::text = v_delivery_type
          OR (v_delivery_type IN ('remote', 'in_person') AND pp.delivery_preference::text = 'both')
        )
        AND (p_min_experience IS NULL OR pp.years_of_experience >= p_min_experience)
        AND ((p_min_price IS NULL AND p_max_price IS NULL) OR sv.in_price)
        AND (
          p_min_rating IS NULL
          OR (COALESCE(rt.review_count, 0) > 0 AND rt.avg_rating >= p_min_rating)
        )
    ),
    scored AS (
      SELECT
        b.*,
        m.c_name, m.c_spec, m.c_cat, m.c_svc, m.c_kw, m.c_skill, m.c_loc, m.cov_all,
        CASE
          WHEN NOT v_has_q THEN CASE WHEN b.verified THEN 110 ELSE 100 END
          ELSE
            45 * m.c_name + 36 * m.c_spec + 28 * m.c_cat + 34 * m.c_svc
            + 18 * m.c_kw + 30 * m.c_skill + 14 * m.c_loc
            + CASE WHEN cardinality(v_core) > 1 AND m.cov_all = cardinality(v_core) THEN 20 ELSE 0 END
            + CASE WHEN b.verified THEN 5 ELSE 0 END
        END AS score
      FROM base b
      CROSS JOIN LATERAL (
        SELECT
          app_private.token_coverage(v_core, b.p_name) AS c_name,
          app_private.token_coverage(v_core, b.p_spec, b.h_ar, b.h_en) AS c_spec,
          app_private.token_coverage(v_core, b.c0_ar, b.c0_en, b.svc_cats) AS c_cat,
          app_private.token_coverage(v_core, b.svc_titles) AS c_svc,
          app_private.token_coverage(v_core, b.bio_ar, b.bio_en, b.exp_sum, b.svc_descs) AS c_kw,
          app_private.token_coverage(v_core, b.p_skills) AS c_skill,
          app_private.token_coverage(v_core, b.p_city, b.p_area) AS c_loc,
          app_private.token_coverage(
            v_core,
            b.p_name, b.p_spec, b.h_ar, b.h_en, b.p_skills, b.bio_ar, b.bio_en, b.exp_sum,
            b.p_city, b.p_area, b.c0_ar, b.c0_en, b.svc_titles, b.svc_descs, b.svc_cats
          ) AS cov_all
      ) m
    ),
    filtered AS (
      SELECT * FROM scored
      WHERE NOT v_has_q OR (cov_all >= v_needed AND score > 0)
    ),
    paged AS (
      SELECT
        f.*,
        row_number() OVER (
          ORDER BY
            CASE WHEN v_sort = 'price_asc' THEN f.min_price END ASC NULLS LAST,
            CASE WHEN v_sort = 'price_desc' THEN f.max_price END DESC NULLS LAST,
            CASE WHEN v_sort = 'experience' THEN f.exp END DESC,
            CASE WHEN v_sort = 'rating' THEN f.avg_rating END DESC NULLS LAST,
            CASE WHEN v_sort = 'rating' THEN f.review_count END DESC,
            CASE WHEN v_sort <> 'newest' THEN f.score END DESC,
            f.created_at DESC,
            f.id
        ) AS rn
      FROM filtered f
      ORDER BY rn
      OFFSET v_offset
      LIMIT v_size
    )
    SELECT
      (SELECT count(*)::int FROM filtered),
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', p.id,
              'score', p.score,
              'avg_rating', p.avg_rating,
              'review_count', p.review_count,
              'reasons', to_jsonb(array_remove(ARRAY[
                CASE WHEN p.c_name > 0 THEN 'providerName' END,
                CASE WHEN p.c_spec > 0 THEN 'specialty' END,
                CASE WHEN p.c_cat > 0 THEN 'category' END,
                CASE WHEN p.c_svc > 0 THEN 'serviceName' END,
                CASE WHEN p.c_kw > 0 OR p.c_skill > 0 OR p.c_loc > 0 THEN 'keyword' END
              ], NULL))
            )
            ORDER BY p.rn
          )
          FROM paged p
        ),
        '[]'::jsonb
      )
    INTO v_providers_total, v_providers_items;
  END IF;

  -- ------------------------------------------------------------------------
  -- Catalog metadata (data-driven filter suppression)
  -- ------------------------------------------------------------------------
  SELECT jsonb_build_object(
    'has_ratings', EXISTS (SELECT 1 FROM public.reviews rv WHERE rv.is_visible = true),
    'min_price', (
      SELECT min(s.price_amount)
      FROM public.services s
      WHERE s.status = 'published' AND s.is_active = true AND s.price_amount > 0
    ),
    'max_price', (
      SELECT max(s.price_amount)
      FROM public.services s
      WHERE s.status = 'published' AND s.is_active = true AND s.price_amount > 0
    ),
    'max_experience', COALESCE((
      SELECT max(pp.years_of_experience)
      FROM public.provider_profiles pp
      WHERE pp.is_published = true
    ), 0),
    'city_counts', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('city', x.city, 'count', x.cnt))
      FROM (
        SELECT pp.city, count(*)::int AS cnt
        FROM public.provider_profiles pp
        WHERE pp.is_published = true AND pp.city IS NOT NULL AND btrim(pp.city) <> ''
        GROUP BY pp.city
      ) x
    ), '[]'::jsonb)
  )
  INTO v_metadata;

  RETURN jsonb_build_object(
    'page', v_page,
    'page_size', v_size,
    'services', jsonb_build_object('total', v_services_total, 'items', v_services_items),
    'providers', jsonb_build_object('total', v_providers_total, 'items', v_providers_items),
    'metadata', v_metadata
  );
END;
$$;


--
-- Name: send_order_chat_message(uuid, text, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.send_order_chat_message(p_request_id uuid, p_body text, p_client_message_id uuid DEFAULT NULL::uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_clean_body text;
  v_existing public.request_messages%ROWTYPE;
  v_inserted public.request_messages%ROWTYPE;
  v_total_count integer := 0;
  v_recent_burst_count integer := 0;
  v_max_messages_per_order constant integer := 500;
  v_db_burst_limit constant integer := 10;
  v_recipient_id uuid;
  v_notif_type text;
  v_recipient_locale text := 'ar';
  v_service_title_ar text;
  v_service_title_en text;
  v_service_title text;
  v_notif_title text;
  v_notif_message text;
BEGIN
  IF v_uid IS NULL THEN
    RAISE EXCEPTION 'UNAUTHENTICATED: Authentication is required to send order chat messages.';
  END IF;

  IF COALESCE((app_private.evaluate_user_trust_capability_internal(v_uid, 'send_message')->>'allowed')::boolean, true) IS NOT TRUE THEN
    RAISE EXCEPTION 'TRUST_RESTRICTION_BLOCKED:restrict_messaging';
  END IF;

  IF NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'ACCOUNT_SUSPENDED: Your account is not active and cannot send messages.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  -- Lock parent service_request FIRST (consistent with WP-01 lock ordering)
  -- so concurrent order closure and concurrent sends are strictly serialized.
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request does not exist.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  -- Strict 2-party authorization (ZERO admin bypass)
  IF v_uid IS DISTINCT FROM v_req.customer_id
     AND v_uid IS DISTINCT FROM v_provider_user_id THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the customer and assigned provider of this order may participate in this chat.';
  END IF;

  -- Block sending on terminal orders (`completed`, `rejected`, `cancelled`)
  IF NOT public.is_open_order_chat_status(v_req.status) THEN
    RAISE EXCEPTION 'ORDER_CHAT_CLOSED: This order is closed and its temporary chat has been permanently deleted.';
  END IF;

  -- Normalize line endings & validate text-only body bounds (1..2000 chars)
  v_clean_body := btrim(replace(replace(COALESCE(p_body, ''), E'\r\n', E'\n'), E'\r', E'\n'));
  IF char_length(v_clean_body) < 1 THEN
    RAISE EXCEPTION 'INVALID_MESSAGE_BODY: Message body cannot be empty.';
  END IF;
  IF char_length(v_clean_body) > 2000 THEN
    RAISE EXCEPTION 'INVALID_MESSAGE_BODY: Message body exceeds the maximum limit of 2000 characters.';
  END IF;

  -- Idempotency check BEFORE rate-limit / cap check so safe retries succeed cleanly
  IF p_client_message_id IS NOT NULL THEN
    SELECT *
    INTO v_existing
    FROM public.request_messages
    WHERE request_id = p_request_id
      AND sender_id = v_uid
      AND client_message_id = p_client_message_id;

    IF FOUND THEN
      SELECT count(*)::integer
      INTO v_total_count
      FROM public.request_messages
      WHERE request_id = p_request_id;

      RETURN jsonb_build_object(
        'id', v_existing.id,
        'request_id', v_existing.request_id,
        'sender_id', v_existing.sender_id,
        'body', v_existing.body,
        'client_message_id', v_existing.client_message_id,
        'created_at', v_existing.created_at,
        'total_messages_count', v_total_count,
        'deduplicated', true
      );
    END IF;
  END IF;

  -- Enforce per-order message cap (NEVER silently delete active order messages)
  SELECT count(*)::integer
  INTO v_total_count
  FROM public.request_messages
  WHERE request_id = p_request_id;

  IF v_total_count >= v_max_messages_per_order THEN
    RAISE EXCEPTION 'CHAT_MESSAGE_LIMIT_REACHED: This order chat has reached the maximum capacity of % messages.', v_max_messages_per_order;
  END IF;

  -- Database-level anti-flood safety net (backstops application Upstash rate limiter)
  SELECT count(*)::integer
  INTO v_recent_burst_count
  FROM public.request_messages
  WHERE request_id = p_request_id
    AND sender_id = v_uid
    AND created_at >= timezone('utc', now()) - interval '10 seconds';

  IF v_recent_burst_count >= v_db_burst_limit THEN
    RAISE EXCEPTION 'CHAT_RATE_LIMITED: You are sending messages too quickly. Please wait a few seconds.';
  END IF;

  -- Insert immutable message under trusted RPC context
  PERFORM set_config('app.wp02_rpc_context', 'send_message', true);

  INSERT INTO public.request_messages (
    request_id,
    sender_id,
    body,
    client_message_id
  )
  VALUES (
    p_request_id,
    v_uid,
    v_clean_body,
    p_client_message_id
  )
  RETURNING * INTO v_inserted;

  -- Advance sender's own read cursor automatically
  INSERT INTO public.request_chat_read_states (
    request_id,
    user_id,
    last_read_message_id,
    last_read_at,
    updated_at
  )
  VALUES (
    p_request_id,
    v_uid,
    v_inserted.id,
    v_inserted.created_at,
    timezone('utc', now())
  )
  ON CONFLICT (request_id, user_id) DO UPDATE
  SET
    last_read_message_id = CASE
      WHEN EXCLUDED.last_read_at >= public.request_chat_read_states.last_read_at
        THEN EXCLUDED.last_read_message_id
      ELSE public.request_chat_read_states.last_read_message_id
    END,
    last_read_at = GREATEST(public.request_chat_read_states.last_read_at, EXCLUDED.last_read_at),
    updated_at = timezone('utc', now());

  -- Coalesced, privacy-preserving notification for the counterparty
  -- STRICT PRIVACY RULE: NEVER copy message text into `public.notifications`!
  IF v_uid = v_req.customer_id THEN
    v_recipient_id := v_provider_user_id;
    v_notif_type := 'order_message_for_provider';
  ELSE
    v_recipient_id := v_req.customer_id;
    v_notif_type := 'order_message_for_customer';
  END IF;

  IF v_recipient_id IS NOT NULL AND v_recipient_id <> v_uid THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.notifications n
      WHERE n.recipient_id = v_recipient_id
        AND n.type = v_notif_type
        AND n.related_entity_id = p_request_id
        AND (
          n.is_read = false
          OR n.created_at >= timezone('utc', now()) - interval '60 seconds'
        )
    ) THEN
      SELECT COALESCE(p.preferred_locale, 'ar')
      INTO v_recipient_locale
      FROM public.profiles p
      WHERE p.id = v_recipient_id;

      SELECT s.title_ar, NULLIF(btrim(s.title_en), '')
      INTO v_service_title_ar, v_service_title_en
      FROM public.services s
      WHERE s.id = v_req.service_id;

      IF v_recipient_locale = 'en' THEN
        v_service_title := COALESCE(v_service_title_en, v_service_title_ar, 'Service');
        v_notif_title := 'New message on your service request';
        v_notif_message := format(
          'You have a new message in the temporary chat for "%s".',
          v_service_title
        );
      ELSE
        v_service_title := COALESCE(v_service_title_ar, v_service_title_en, 'خدمة');
        v_notif_title := 'رسالة جديدة بخصوص طلب الخدمة';
        v_notif_message := format(
          'لديك رسالة جديدة في المحادثة المؤقتة الخاصة بطلب خدمة "%s".',
          v_service_title
        );
      END IF;

      INSERT INTO public.notifications (
        recipient_id,
        type,
        title,
        message,
        related_entity_id,
        is_read
      )
      VALUES (
        v_recipient_id,
        v_notif_type,
        left(v_notif_title, 250),
        left(v_notif_message, 1000),
        p_request_id,
        false
      );
    END IF;
  END IF;

  RETURN jsonb_build_object(
    'id', v_inserted.id,
    'request_id', v_inserted.request_id,
    'sender_id', v_inserted.sender_id,
    'body', v_inserted.body,
    'client_message_id', v_inserted.client_message_id,
    'created_at', v_inserted.created_at,
    'total_messages_count', v_total_count + 1,
    'deduplicated', false
  );
END;
$$;


--
-- Name: stamp_dispute_admin_handling_deadline(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.stamp_dispute_admin_handling_deadline() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_target_hours integer := COALESCE((v_policy->>'dispute_handling_target_hours')::integer, 72);
BEGIN
  IF NEW.admin_handling_deadline_at IS NULL THEN
    NEW.admin_handling_deadline_at := v_now + make_interval(hours => v_target_hours);
  END IF;
  NEW.deadline_policy_version := v_policy_version;
  RETURN NEW;
END;
$$;


--
-- Name: start_service_request_execution(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.start_service_request_execution(p_request_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_gate jsonb;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can start execution.';
  END IF;

  IF v_req.status NOT IN ('accepted', 'revision_requested') THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Cannot start execution from status %.', v_req.status;
  END IF;

  v_gate := public.compute_request_payment_gate(v_req.id);

  IF v_req.status = 'accepted' AND COALESCE((v_gate->>'can_start_execution')::boolean, false) IS NOT TRUE THEN
    RAISE EXCEPTION 'PAYMENT_GATE_BLOCKED:%', COALESCE(v_gate->>'start_block_reason', 'upfront_payment_required');
  END IF;

  PERFORM set_config('app.wp01_rpc_context', 'start_execution', true);

  UPDATE public.service_requests
  SET status = 'in_progress'
  WHERE id = v_req.id
    AND status = v_req.status;

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'previous_status', v_req.status,
    'status', 'in_progress',
    'payment_gate', v_gate
  );
END;
$$;


--
-- Name: submit_dispute_participant_response(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_dispute_participant_response(p_dispute_id uuid, p_message text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_clean_msg text := NULLIF(btrim(COALESCE(p_message, '')), '');
  v_dispute public.request_disputes%ROWTYPE;
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_actor_role text;
  v_counterparty_id uuid;
  v_counterparty_locale text := 'ar';
  v_entry_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_dispute_id IS NULL OR v_clean_msg IS NULL OR char_length(v_clean_msg) < 5 OR char_length(v_clean_msg) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Response message must be between 5 and 2000 characters.';
  END IF;

  -- Lock parent `service_requests` FIRST, then `request_disputes` SECOND
  SELECT sr.* INTO v_req
  FROM public.service_requests sr
  JOIN public.request_disputes d ON d.request_id = sr.id
  WHERE d.id = p_dispute_id
  FOR UPDATE OF sr;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Dispute case was not found.';
  END IF;

  SELECT * INTO v_dispute FROM public.request_disputes WHERE id = p_dispute_id FOR UPDATE;

  IF v_dispute.status NOT IN ('submitted', 'open', 'awaiting_response', 'under_review', 'awaiting_evidence', 'appealed') THEN
    RAISE EXCEPTION 'DISPUTE_NOT_OPEN: Responses can only be added to active or appealed dispute cases.';
  END IF;

  SELECT pp.user_id INTO v_provider_user_id FROM public.provider_profiles pp WHERE pp.id = v_req.provider_id;

  IF v_uid = v_req.customer_id THEN
    v_actor_role := 'customer';
    v_counterparty_id := v_provider_user_id;
  ELSIF v_provider_user_id IS NOT NULL AND v_uid = v_provider_user_id THEN
    v_actor_role := 'provider';
    v_counterparty_id := v_req.customer_id;
  ELSE
    RAISE EXCEPTION 'FORBIDDEN: Only participants in this transaction may respond to this case.';
  END IF;

  INSERT INTO public.dispute_case_entries (
    dispute_id, author_id, author_role, entry_type, visibility, body
  ) VALUES (
    v_dispute.id, v_uid, v_actor_role, 'participant_response', 'participants_and_admins', v_clean_msg
  ) RETURNING id INTO v_entry_id;

  IF v_dispute.status = 'awaiting_response' THEN
    PERFORM set_config('app.wp03_rpc_context', 'participant_response', true);
    UPDATE public.request_disputes
    SET status = 'under_review', updated_at = timezone('utc', now())
    WHERE id = v_dispute.id;
  END IF;

  IF v_counterparty_id IS NOT NULL AND v_counterparty_id <> v_uid THEN
    SELECT COALESCE(preferred_locale, 'ar') INTO v_counterparty_locale FROM public.profiles WHERE id = v_counterparty_id;
    INSERT INTO public.notifications (
      recipient_id, type, title, message, related_entity_id, is_read
    ) VALUES (
      v_counterparty_id,
      CASE WHEN v_actor_role = 'customer' THEN 'dispute_response_for_provider' ELSE 'dispute_response_for_customer' END,
      CASE WHEN v_counterparty_locale = 'en' THEN 'New response on dispute ' || v_dispute.case_number ELSE 'رد جديد على ملف النزاع ' || v_dispute.case_number END,
      CASE WHEN v_counterparty_locale = 'en' THEN 'The other party added a response to the active dispute case.' ELSE 'أضاف الطرف الآخر رداً توضيحياً جديداً في ملف النزاع النشط.' END,
      v_req.id,
      false
    );
  END IF;

  RETURN jsonb_build_object('entry_id', v_entry_id, 'dispute_id', v_dispute.id);
END;
$$;


--
-- Name: submit_provider_identity_verification(text, jsonb, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_provider_identity_verification(p_document_type text, p_documents jsonb, p_content_hash text, p_provider_consent_accepted boolean DEFAULT true) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_doc_type text := lower(btrim(COALESCE(p_document_type, '')));
  v_hash text := lower(btrim(COALESCE(p_content_hash, '')));
  v_provider public.provider_profiles%ROWTYPE;
  v_prev_submission public.provider_identity_submissions%ROWTYPE;
  v_next_version integer := 1;
  v_submission_id uuid;
  v_job_id uuid;
  v_doc jsonb;
  v_side text;
  v_path text;
  v_file_name text;
  v_mime text;
  v_size integer;
  v_sha256 text;
  v_width integer;
  v_height integer;
  v_stripped boolean;
  v_expected_prefix text;
  v_storage_obj record;
  v_actual_size integer;
  v_actual_mime text;
  v_sides text[] := ARRAY[]::text[];
  v_paths text[] := ARRAY[]::text[];
  v_front_sha text := NULL;
  v_back_sha text := NULL;
  v_recent_count integer := 0;
  v_now timestamptz := timezone('utc', now());
  v_idempotency_key text;
  v_audit_action text := 'submitted';
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: active authenticated account required.';
  END IF;

  IF NOT COALESCE(p_provider_consent_accepted, false) THEN
    RAISE EXCEPTION 'CONSENT_REQUIRED: explicit privacy notice acknowledgment is required before submitting identity documents.';
  END IF;

  IF v_doc_type NOT IN ('national_id', 'passport') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document type "%".', v_doc_type;
  END IF;

  IF char_length(v_hash) < 32 OR char_length(v_hash) > 128 OR v_hash !~ '^[0-9a-f]+$' THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: invalid content hash.';
  END IF;

  IF p_documents IS NULL OR jsonb_typeof(p_documents) <> 'array' OR jsonb_array_length(p_documents) = 0 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: at least one identity document image is required.';
  END IF;

  -- Lock parent `provider_profiles` FIRST (standardized lock order across all WP01 RPCs)
  SELECT *
  INTO v_provider
  FROM public.provider_profiles
  WHERE user_id = v_uid
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'PROVIDER_PROFILE_REQUIRED: provider onboarding profile must exist before submitting identity verification.';
  END IF;

  -- DB-level rate limit: max 6 submissions per 24 hours
  SELECT count(*)::integer
  INTO v_recent_count
  FROM public.provider_identity_submissions s
  WHERE s.provider_id = v_provider.id
    AND s.created_at >= (v_now - interval '24 hours');

  IF v_recent_count >= 6 THEN
    RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED: too many identity verification submissions within 24 hours.';
  END IF;

  -- Lock latest submission SECOND
  SELECT *
  INTO v_prev_submission
  FROM public.provider_identity_submissions
  WHERE provider_id = v_provider.id
  ORDER BY submission_version DESC
  LIMIT 1
  FOR UPDATE;

  IF FOUND THEN
    IF v_prev_submission.status IN ('submitted', 'screening_pending', 'screening_completed', 'under_review') THEN
      RAISE EXCEPTION 'SUBMISSION_ALREADY_PENDING: an active identity verification submission is already under review.';
    END IF;

    IF v_prev_submission.status = 'approved' THEN
      RAISE EXCEPTION 'ALREADY_APPROVED: provider identity is already verified.';
    END IF;

    IF v_prev_submission.content_hash = v_hash AND v_prev_submission.document_type = v_doc_type THEN
      RAISE EXCEPTION 'UNCHANGED_SUBMISSION: please upload new or clearer identity documents before resubmitting.';
    END IF;

    v_next_version := v_prev_submission.submission_version + 1;
    v_audit_action := 'resubmitted';
  END IF;

  v_expected_prefix := v_uid::text || '/' || v_provider.id::text || '/';

  -- First pass: validate every side & authoritative storage object metadata
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_mime := lower(btrim(COALESCE(v_doc->>'mime_type', '')));
    v_sha256 := lower(btrim(COALESCE(v_doc->>'sha256_hash', '')));

    IF v_side NOT IN ('front', 'back', 'passport_photo_page') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: invalid document side.';
    END IF;

    IF v_side = ANY(v_sides) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: duplicate document side.';
    END IF;
    v_sides := array_append(v_sides, v_side);

    IF left(v_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR position('..' IN v_path) > 0
       OR position('\' IN v_path) > 0
       OR v_path ~ '[[:cntrl:]]'
       OR v_path !~ '\.(jpg|jpeg|png|webp)$' THEN
      RAISE EXCEPTION 'FORBIDDEN: invalid document storage path binding or extension.';
    END IF;

    IF v_path = ANY(v_paths) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: duplicate storage path across document sides.';
    END IF;
    v_paths := array_append(v_paths, v_path);

    IF app_private.is_identity_storage_path_committed(v_path) THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: storage path is already bound to another submission.';
    END IF;

    IF v_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: unsupported document MIME type.';
    END IF;

    IF char_length(v_sha256) <> 64 OR v_sha256 !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: invalid document digest.';
    END IF;

    IF v_side = 'front' THEN v_front_sha := v_sha256; END IF;
    IF v_side = 'back' THEN v_back_sha := v_sha256; END IF;

    SELECT o.name, o.metadata
    INTO v_storage_obj
    FROM app_private.file_inventory o
    WHERE o.bucket_id = 'provider-identity-documents'
      AND o.name = v_path;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'STORAGE_OBJECT_MISSING: uploaded identity file was not found in private storage.';
    END IF;

    v_actual_size := CASE
      WHEN COALESCE(v_storage_obj.metadata->>'size', '') ~ '^[0-9]+$'
        THEN (v_storage_obj.metadata->>'size')::integer
      ELSE 0
    END;
    v_actual_mime := lower(btrim(COALESCE(v_storage_obj.metadata->>'mimetype', '')));

    IF v_actual_size <= 0 OR v_actual_size > 5242880 THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document exceeds allowed size limits or is empty.';
    END IF;

    IF v_actual_mime NOT IN ('image/jpeg', 'image/png', 'image/webp') OR v_actual_mime <> v_mime THEN
      RAISE EXCEPTION 'VALIDATION_ERROR: uploaded document MIME type does not match authoritative storage metadata.';
    END IF;
  END LOOP;

  IF v_doc_type = 'national_id' THEN
    IF NOT ('front' = ANY(v_sides) AND 'back' = ANY(v_sides)) OR cardinality(v_sides) <> 2 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: national identity card requires both front and back images.';
    END IF;
    IF v_front_sha IS NOT NULL AND v_back_sha IS NOT NULL AND v_front_sha = v_back_sha THEN
      RAISE EXCEPTION 'DUPLICATE_DOCUMENT_SIDES: front and back identity images cannot be identical.';
    END IF;
  ELSIF v_doc_type = 'passport' THEN
    IF NOT ('passport_photo_page' = ANY(v_sides)) OR cardinality(v_sides) <> 1 THEN
      RAISE EXCEPTION 'MISSING_REQUIRED_SIDES: passport requires the photo/biodata page image.';
    END IF;
  END IF;

  INSERT INTO public.provider_identity_submissions (
    provider_id,
    user_id,
    document_type,
    submission_version,
    status,
    screening_status,
    review_queue,
    review_priority,
    content_hash,
    provider_consent_accepted,
    provider_consent_at,
    submitted_at
  ) VALUES (
    v_provider.id,
    v_uid,
    v_doc_type,
    v_next_version,
    'screening_pending',
    'pending',
    'detailed_review',
    'normal',
    v_hash,
    true,
    v_now,
    v_now
  )
  RETURNING id INTO v_submission_id;

  -- Second pass: persist AUTHORITATIVE storage metadata (size & mime)
  FOR v_doc IN SELECT * FROM jsonb_array_elements(p_documents) LOOP
    v_side := lower(btrim(COALESCE(v_doc->>'document_side', '')));
    v_path := btrim(COALESCE(v_doc->>'storage_path', ''));
    v_file_name := left(regexp_replace(btrim(COALESCE(v_doc->>'file_name', 'document')), '[\x00-\x1f"\\/]+', '_', 'g'), 180);
    v_sha256 := lower(btrim(COALESCE(v_doc->>'sha256_hash', '')));
    v_width := CASE
      WHEN COALESCE(v_doc->>'image_width', '') ~ '^[0-9]{1,5}$' THEN (v_doc->>'image_width')::integer
      ELSE NULL
    END;
    v_height := CASE
      WHEN COALESCE(v_doc->>'image_height', '') ~ '^[0-9]{1,5}$' THEN (v_doc->>'image_height')::integer
      ELSE NULL
    END;
    v_stripped := COALESCE((v_doc->>'metadata_stripped')::boolean, false);

    SELECT
      (o.metadata->>'size')::integer,
      lower(btrim(o.metadata->>'mimetype'))
    INTO v_actual_size, v_actual_mime
    FROM app_private.file_inventory o
    WHERE o.bucket_id = 'provider-identity-documents'
      AND o.name = v_path;

    INSERT INTO public.provider_identity_documents (
      submission_id,
      provider_id,
      user_id,
      document_side,
      storage_path,
      file_name,
      mime_type,
      file_size_bytes,
      sha256_hash,
      image_width,
      image_height,
      metadata_stripped
    ) VALUES (
      v_submission_id,
      v_provider.id,
      v_uid,
      v_side,
      v_path,
      v_file_name,
      v_actual_mime,
      v_actual_size,
      v_sha256,
      v_width,
      v_height,
      v_stripped
    );
  END LOOP;

  v_idempotency_key := v_submission_id::text || ':v' || v_next_version::text || ':' || left(v_hash, 32);

  INSERT INTO public.provider_identity_screening_jobs (
    submission_id,
    provider_id,
    idempotency_key,
    status,
    screening_mode,
    attempt_count,
    max_attempts,
    next_run_at
  ) VALUES (
    v_submission_id,
    v_provider.id,
    v_idempotency_key,
    'queued',
    'local_only',
    0,
    3,
    v_now
  )
  ON CONFLICT (idempotency_key) DO NOTHING
  RETURNING id INTO v_job_id;

  PERFORM set_config('app.identity_rpc_context', '1', true);
  UPDATE public.provider_profiles
  SET
    identity_verification_status = 'screening_pending',
    identity_submission_id = v_submission_id
  WHERE id = v_provider.id;

  INSERT INTO public.provider_identity_audit_logs (
    submission_id,
    provider_id,
    actor_id,
    actor_role,
    action,
    previous_status,
    new_status,
    metadata
  ) VALUES (
    v_submission_id,
    v_provider.id,
    v_uid,
    'provider',
    v_audit_action,
    COALESCE(v_prev_submission.status, 'not_submitted'),
    'screening_pending',
    jsonb_build_object(
      'document_type', v_doc_type,
      'submission_version', v_next_version,
      'document_count', jsonb_array_length(p_documents)
    )
  );

  RETURN jsonb_build_object(
    'submission_id', v_submission_id,
    'job_id', v_job_id,
    'status', 'screening_pending',
    'submission_version', v_next_version,
    'document_type', v_doc_type
  );
END;
$_$;


--
-- Name: submit_request_delivery(uuid, text, text, text, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_request_delivery(p_request_id uuid, p_delivery_mode text, p_summary text, p_completion_proof_note text DEFAULT NULL::text, p_external_links jsonb DEFAULT '[]'::jsonb, p_files jsonb DEFAULT '[]'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_req public.service_requests%ROWTYPE;
  v_provider_user_id uuid;
  v_clean_mode text := lower(btrim(COALESCE(p_delivery_mode, '')));
  v_clean_summary text := NULLIF(btrim(COALESCE(p_summary, '')), '');
  v_clean_proof text := NULLIF(btrim(COALESCE(p_completion_proof_note, '')), '');
  v_links jsonb := COALESCE(p_external_links, '[]'::jsonb);
  v_files jsonb := COALESCE(p_files, '[]'::jsonb);
  v_sanitized_links jsonb := '[]'::jsonb;
  v_verified_files jsonb := '[]'::jsonb;
  v_seen_paths text[] := ARRAY[]::text[];
  v_link_item jsonb;
  v_link_url text;
  v_link_label text;
  v_file_item jsonb;
  v_storage_path text;
  v_file_name text;
  v_mime_type text;
  v_claimed_size_text text;
  v_claimed_size bigint;
  v_storage_size_text text;
  v_storage_mime text;
  v_effective_size integer;
  v_sha256 text;
  v_existing_total_bytes bigint := 0;
  v_new_total_bytes bigint := 0;
  v_files_count integer := 0;
  v_links_count integer := 0;
  v_expected_prefix text;
  v_next_version integer;
  v_delivery_id uuid;
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF p_request_id IS NULL THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: request_id is required.';
  END IF;

  IF v_clean_mode NOT IN ('digital_files', 'external_links', 'in_person_proof', 'mixed') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid delivery_mode.';
  END IF;

  IF v_clean_summary IS NULL OR char_length(v_clean_summary) < 10 OR char_length(v_clean_summary) > 4000 THEN
    RAISE EXCEPTION 'DELIVERY_SUMMARY_REQUIRED: Delivery summary must be between 10 and 4000 characters.';
  END IF;

  IF v_clean_proof IS NOT NULL AND (char_length(v_clean_proof) < 5 OR char_length(v_clean_proof) > 2000) THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: completion_proof_note must be between 5 and 2000 characters.';
  END IF;

  IF jsonb_typeof(v_links) <> 'array' OR jsonb_array_length(v_links) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: external_links must be a JSON array with at most 5 items.';
  END IF;

  IF jsonb_typeof(v_files) <> 'array' OR jsonb_array_length(v_files) > 5 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: At most 5 files can be attached per delivery submission.';
  END IF;

  -- Lock parent service_requests row FIRST (consistent WP-01/WP-02 lock ordering)
  SELECT *
  INTO v_req
  FROM public.service_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'NOT_FOUND: Service request was not found.';
  END IF;

  SELECT pp.user_id
  INTO v_provider_user_id
  FROM public.provider_profiles pp
  WHERE pp.id = v_req.provider_id;

  IF v_provider_user_id IS NULL OR v_provider_user_id IS DISTINCT FROM v_uid THEN
    RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can submit work deliveries.';
  END IF;

  IF v_req.status <> 'in_progress' THEN
    RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: Deliveries can only be submitted while the order is in_progress.';
  END IF;

  IF v_req.agreement_status <> 'approved' THEN
    RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Financial agreement must be approved by the customer before submitting a delivery.';
  END IF;

  -- Strictly validate every external link (HTTPS only, reject localhost/private hosts/control chars)
  FOR v_link_item IN SELECT * FROM jsonb_array_elements(v_links)
  LOOP
    IF jsonb_typeof(v_link_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: Each external link must be an object with url and label.';
    END IF;

    v_link_url := btrim(COALESCE(v_link_item->>'url', ''));
    v_link_label := left(btrim(COALESCE(NULLIF(v_link_item->>'label', ''), v_link_url)), 120);

    IF v_link_url !~* '^https://[a-z0-9][a-z0-9.-]*\.[a-z]{2,}(:[0-9]{1,5})?(/[^\s<>"]*)?$'
       OR char_length(v_link_url) > 500
       OR v_link_url ~* '^https://(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[0-1])\.|169\.254\.|0\.0\.0\.0|\[::1\])' THEN
      RAISE EXCEPTION 'INVALID_EXTERNAL_LINK: External delivery links must be valid public HTTPS URLs.';
    END IF;

    v_sanitized_links := v_sanitized_links || jsonb_build_array(
      jsonb_build_object('label', v_link_label, 'url', v_link_url)
    );
    v_links_count := v_links_count + 1;
  END LOOP;

  -- Validate every attached file metadata & authoritatively inspect staged storage object
  v_expected_prefix := p_request_id::text || '/' || v_uid::text || '/';

  SELECT COALESCE(SUM(rdf.file_size), 0)
  INTO v_existing_total_bytes
  FROM public.request_delivery_files rdf
  WHERE rdf.request_id = p_request_id;

  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_files)
  LOOP
    IF jsonb_typeof(v_file_item) <> 'object' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: Malformed file entry.';
    END IF;

    v_storage_path := btrim(COALESCE(v_file_item->>'storage_path', ''));
    v_file_name := left(btrim(COALESCE(v_file_item->>'file_name', '')), 180);
    v_mime_type := lower(btrim(COALESCE(v_file_item->>'mime_type', '')));
    v_claimed_size_text := btrim(COALESCE(v_file_item->>'file_size', ''));
    v_sha256 := NULLIF(lower(btrim(COALESCE(v_file_item->>'sha256_hex', ''))), '');

    IF left(v_storage_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR char_length(v_storage_path) <= char_length(v_expected_prefix)
       OR v_storage_path LIKE '%..%'
       OR v_storage_path LIKE '%\%'
       OR v_storage_path ~ '[\r\n\t]' THEN
      RAISE EXCEPTION 'INVALID_STORAGE_PATH: Delivery file path does not belong to this request and provider.';
    END IF;

    IF v_storage_path = ANY(v_seen_paths) THEN
      RAISE EXCEPTION 'DUPLICATE_DELIVERY_FILE: Duplicate storage path in the same delivery submission.';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM public.request_delivery_files rdf
      WHERE rdf.storage_path = v_storage_path
    ) THEN
      RAISE EXCEPTION 'DUPLICATE_DELIVERY_FILE: This storage object is already attached to a committed delivery.';
    END IF;

    IF v_mime_type NOT IN (
      'image/jpeg',
      'image/png',
      'image/webp',
      'application/pdf',
      'application/zip',
      'text/plain',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation'
    ) THEN
      RAISE EXCEPTION 'INVALID_FILE_TYPE: Unsupported or unsafe delivery MIME type.';
    END IF;

    IF v_claimed_size_text !~ '^[0-9]{1,10}$' THEN
      RAISE EXCEPTION 'FILE_TOO_LARGE: Invalid delivery file size.';
    END IF;
    v_claimed_size := v_claimed_size_text::bigint;

    IF v_claimed_size <= 0 OR v_claimed_size > 10485760 THEN
      RAISE EXCEPTION 'FILE_TOO_LARGE: Each delivery file must be between 1 byte and 10 MB.';
    END IF;

    IF v_file_name = '' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: File name is required.';
    END IF;

    IF v_sha256 IS NOT NULL AND v_sha256 !~ '^[0-9a-f]{64}$' THEN
      RAISE EXCEPTION 'INVALID_DELIVERY_FILE: Invalid SHA-256 digest format.';
    END IF;

    -- Authoritatively verify staged object in private `request-deliveries` bucket
    SELECT
      NULLIF(btrim(COALESCE(o.metadata->>'size', '')), ''),
      NULLIF(lower(btrim(COALESCE(o.metadata->>'mimetype', ''))), '')
    INTO v_storage_size_text, v_storage_mime
    FROM app_private.file_inventory o
    WHERE o.bucket_id = 'request-deliveries'
      AND o.name = v_storage_path
    LIMIT 1;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'STAGED_FILE_MISSING: Uploaded delivery file could not be verified in private storage.';
    END IF;

    -- Use authoritative Storage byte size whenever Storage recorded metadata.size
    -- (prevents quota spoofing and rejects 0-byte incomplete uploads).
    IF v_storage_size_text IS NOT NULL THEN
      IF v_storage_size_text !~ '^[0-9]{1,10}$' THEN
        RAISE EXCEPTION 'INCOMPLETE_STAGED_FILE: Staged file metadata size is invalid.';
      END IF;
      IF v_storage_size_text::bigint <= 0 OR v_storage_size_text::bigint > 10485760 THEN
        RAISE EXCEPTION 'INCOMPLETE_STAGED_FILE: Staged file is empty or exceeds the 10 MB limit.';
      END IF;
      v_effective_size := v_storage_size_text::integer;
    ELSE
      v_effective_size := v_claimed_size::integer;
    END IF;

    IF v_storage_mime IS NOT NULL AND v_storage_mime <> v_mime_type THEN
      RAISE EXCEPTION 'INVALID_FILE_TYPE: Staged object MIME type does not match declared file MIME type.';
    END IF;

    v_seen_paths := array_append(v_seen_paths, v_storage_path);
    v_verified_files := v_verified_files || jsonb_build_array(
      jsonb_build_object(
        'storage_path', v_storage_path,
        'file_name', v_file_name,
        'mime_type', v_mime_type,
        'file_size', v_effective_size,
        'sha256_hex', v_sha256
      )
    );
    v_new_total_bytes := v_new_total_bytes + v_effective_size;
    v_files_count := v_files_count + 1;
  END LOOP;

  -- Enforce 25 MB cumulative delivery storage quota per request using authoritative byte sizes
  IF (v_existing_total_bytes + v_new_total_bytes) > 26214400 THEN
    RAISE EXCEPTION 'REQUEST_STORAGE_QUOTA_EXCEEDED: Total delivery files for this request cannot exceed 25 MB.';
  END IF;

  -- Prevent empty deliveries per delivery_mode
  IF v_clean_mode = 'digital_files' AND v_files_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Digital file delivery requires at least one uploaded file.';
  ELSIF v_clean_mode = 'external_links' AND v_links_count < 1 THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: External link delivery requires at least one valid HTTPS link.';
  ELSIF v_clean_mode = 'in_person_proof' AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: In-person or consultation delivery requires a completion proof note (at least 10 characters).';
  ELSIF v_clean_mode = 'mixed'
        AND v_files_count < 1
        AND v_links_count < 1
        AND (v_clean_proof IS NULL OR char_length(v_clean_proof) < 10) THEN
    RAISE EXCEPTION 'DELIVERY_ARTIFACT_REQUIRED: Provide at least one file, external HTTPS link, or completion proof note.';
  END IF;

  SELECT COALESCE(MAX(rd.version_number), 0) + 1
  INTO v_next_version
  FROM public.request_deliveries rd
  WHERE rd.request_id = p_request_id;

  PERFORM set_config('app.wp01_rpc_context', 'submit_delivery', true);
  PERFORM set_config('app.wp01_delivery_version', v_next_version::text, true);

  INSERT INTO public.request_deliveries (
    request_id,
    provider_id,
    submitted_by,
    version_number,
    delivery_mode,
    summary,
    completion_proof_note,
    external_links,
    review_status
  ) VALUES (
    v_req.id,
    v_req.provider_id,
    v_uid,
    v_next_version,
    v_clean_mode,
    v_clean_summary,
    v_clean_proof,
    v_sanitized_links,
    'pending_review'
  )
  RETURNING id INTO v_delivery_id;

  FOR v_file_item IN SELECT * FROM jsonb_array_elements(v_verified_files)
  LOOP
    INSERT INTO public.request_delivery_files (
      delivery_id,
      request_id,
      uploaded_by,
      storage_path,
      file_name,
      mime_type,
      file_size,
      sha256_hex
    ) VALUES (
      v_delivery_id,
      v_req.id,
      v_uid,
      v_file_item->>'storage_path',
      v_file_item->>'file_name',
      v_file_item->>'mime_type',
      (v_file_item->>'file_size')::integer,
      NULLIF(v_file_item->>'sha256_hex', '')
    );
  END LOOP;

  UPDATE public.service_requests
  SET
    status = 'delivered',
    current_delivery_id = v_delivery_id
  WHERE id = v_req.id
    AND status = 'in_progress';

  RETURN jsonb_build_object(
    'request_id', v_req.id,
    'delivery_id', v_delivery_id,
    'version_number', v_next_version,
    'files_count', v_files_count,
    'links_count', v_links_count,
    'status', 'delivered'
  );
END;
$_$;


--
-- Name: submit_safety_report(text, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.submit_safety_report(p_target_type text, p_target_id uuid, p_category text, p_description text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_type text := lower(btrim(COALESCE(p_target_type, '')));
  v_category text := lower(btrim(COALESCE(p_category, '')));
  v_desc text := NULLIF(btrim(COALESCE(p_description, '')), '');
  v_policy jsonb := public.get_dispute_resolution_policy();
  v_max_24h integer := COALESCE((v_policy->>'max_reports_per_24h')::integer, 5);
  v_recent_count integer := 0;
  v_provider_id uuid := NULL;
  v_service_id uuid := NULL;
  v_user_id uuid := NULL;
  v_owner_uid uuid := NULL;
  v_report_id uuid;
  v_case_number text;
  v_priority text := 'normal';
BEGIN
  IF v_uid IS NULL OR NOT public.is_account_active(v_uid) THEN
    RAISE EXCEPTION 'UNAUTHORIZED: Active authenticated account required.';
  END IF;

  IF v_type NOT IN ('provider_profile', 'service', 'user', 'platform_safety') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid report target type.';
  END IF;

  IF v_category NOT IN ('fraud_or_impersonation', 'harassment', 'misleading_service', 'prohibited_conduct', 'spam_or_abuse', 'other') THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Invalid safety report category.';
  END IF;

  IF v_desc IS NULL OR char_length(v_desc) < 15 OR char_length(v_desc) > 2000 THEN
    RAISE EXCEPTION 'VALIDATION_ERROR: Report description must be between 15 and 2000 characters.';
  END IF;

  -- Rate limit per 24 hours without suppressing genuine first-time reports
  PERFORM 1 FROM public.profiles WHERE id = v_uid FOR UPDATE;
  SELECT count(*) INTO v_recent_count
  FROM public.safety_reports
  WHERE reporter_id = v_uid
    AND created_at >= (timezone('utc', now()) - interval '24 hours');

  IF v_recent_count >= v_max_24h THEN
    RAISE EXCEPTION 'RATE_LIMIT_EXCEEDED: You have reached the 24-hour safety report submission limit.';
  END IF;

  IF v_type = 'provider_profile' THEN
    SELECT pp.id, pp.user_id INTO v_provider_id, v_owner_uid
    FROM public.provider_profiles pp
    WHERE pp.id = p_target_id;
    IF v_provider_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target provider profile was not found.';
    END IF;
    IF v_owner_uid = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot submit a safety report against your own profile.';
    END IF;
    v_user_id := v_owner_uid;
  ELSIF v_type = 'service' THEN
    SELECT s.id, s.provider_id, pp.user_id
    INTO v_service_id, v_provider_id, v_owner_uid
    FROM public.services s
    JOIN public.provider_profiles pp ON pp.id = s.provider_id
    WHERE s.id = p_target_id;
    IF v_service_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target service was not found.';
    END IF;
    IF v_owner_uid = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot submit a safety report against your own service.';
    END IF;
    v_user_id := v_owner_uid;
  ELSIF v_type = 'user' THEN
    SELECT p.id INTO v_user_id FROM public.profiles p WHERE p.id = p_target_id;
    IF v_user_id IS NULL THEN
      RAISE EXCEPTION 'NOT_FOUND: Target user was not found.';
    END IF;
    IF v_user_id = v_uid THEN
      RAISE EXCEPTION 'SELF_REPORT_FORBIDDEN: You cannot report your own account.';
    END IF;
  END IF;

  -- Duplicate open report check by same reporter on same target
  IF EXISTS (
    SELECT 1
    FROM public.safety_reports sr
    WHERE sr.reporter_id = v_uid
      AND sr.status IN ('submitted', 'under_review', 'awaiting_evidence')
      AND sr.target_type = v_type
      AND sr.target_provider_id IS NOT DISTINCT FROM v_provider_id
      AND sr.target_service_id IS NOT DISTINCT FROM v_service_id
      AND sr.target_user_id IS NOT DISTINCT FROM v_user_id
  ) THEN
    RAISE EXCEPTION 'DUPLICATE_OPEN_REPORT: You already have an open safety report for this target.';
  END IF;

  IF v_category IN ('fraud_or_impersonation', 'harassment', 'prohibited_conduct') THEN
    v_priority := 'high';
  END IF;

  -- STRICT INVARIANT: Inserting a safety report NEVER modifies account_status,
  -- service visibility, or provider published status. No automatic penalties!
  INSERT INTO public.safety_reports (
    reporter_id,
    target_type,
    target_provider_id,
    target_service_id,
    target_user_id,
    category,
    description,
    status,
    priority
  ) VALUES (
    v_uid,
    v_type,
    v_provider_id,
    v_service_id,
    v_user_id,
    v_category,
    v_desc,
    'submitted',
    v_priority
  ) RETURNING id, case_number INTO v_report_id, v_case_number;

  INSERT INTO public.safety_report_events (
    report_id, actor_id, actor_role, event_type, visibility, body, metadata
  ) VALUES (
    v_report_id,
    v_uid,
    'reporter',
    'submitted',
    'reporter_and_admins',
    v_desc,
    jsonb_build_object('target_type', v_type, 'category', v_category)
  );

  RETURN jsonb_build_object(
    'report_id', v_report_id,
    'case_number', v_case_number,
    'status', 'submitted'
  );
END;
$$;


--
-- Name: sync_payment_receipt_review_timer(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_payment_receipt_review_timer() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_review_hours integer := COALESCE((v_policy->>'payment_review_target_hours')::integer, 48);
  v_req public.service_requests%ROWTYPE;
  v_pending_count integer := 0;
  v_saved_remaining integer;
  v_restore_deadline timestamptz;
  v_gate jsonb;
BEGIN
  SELECT * INTO v_req
  FROM public.service_requests
  WHERE id = NEW.request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF v_req.status IN ('completed', 'rejected', 'cancelled') OR COALESCE(v_req.has_active_dispute, false) = true THEN
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' AND NEW.status = 'pending_review' THEN
    IF v_req.status IN ('accepted', 'delivered') THEN
      v_saved_remaining := CASE
        WHEN v_req.current_stage_type IN ('customer_payment', 'delivery_review') AND v_req.stage_deadline_at IS NOT NULL
          THEN GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (v_req.stage_deadline_at - v_now)))::integer)
        ELSE v_req.deadline_remaining_seconds
      END;

      PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
      UPDATE public.service_requests
      SET
        current_stage_type = 'provider_payment_review',
        stage_started_at = v_now,
        stage_deadline_at = v_now + make_interval(hours => v_review_hours),
        original_stage_deadline_at = COALESCE(v_req.original_stage_deadline_at, v_now + make_interval(hours => v_review_hours)),
        deadline_remaining_seconds = v_saved_remaining,
        deadline_overdue_at = NULL,
        deadline_policy_version = v_policy_version
      WHERE id = v_req.id;
      PERFORM set_config('app.wp04_rpc_context', '', true);
    END IF;
    RETURN NEW;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.status = 'pending_review' AND NEW.status IN ('confirmed', 'rejected') THEN
    IF v_req.current_stage_type = 'provider_payment_review' THEN
      SELECT count(*)::integer INTO v_pending_count
      FROM public.payment_receipts pr
      WHERE pr.request_id = v_req.id
        AND pr.status = 'pending_review';

      IF v_pending_count = 0 THEN
        -- Restore prior remaining seconds (min 1h, capped at original remaining or 24h recovery floor — NEVER infinite 72h reset!)
        v_restore_deadline := v_now + make_interval(
          secs => GREATEST(3600, LEAST(COALESCE(v_req.deadline_remaining_seconds, 86400), 259200))
        );

        PERFORM set_config('app.wp04_rpc_context', 'sync_payment_review_timer', true);
        IF v_req.status = 'accepted' THEN
          v_gate := public.compute_request_payment_gate(v_req.id);
          IF COALESCE((v_gate->>'can_start_execution')::boolean, false) IS NOT TRUE THEN
            UPDATE public.service_requests
            SET
              current_stage_type = 'customer_payment',
              stage_started_at = v_now,
              stage_deadline_at = v_restore_deadline,
              deadline_remaining_seconds = NULL,
              deadline_overdue_at = NULL,
              deadline_policy_version = v_policy_version
            WHERE id = v_req.id;
          ELSE
            UPDATE public.service_requests
            SET
              current_stage_type = NULL,
              stage_deadline_at = NULL,
              deadline_remaining_seconds = NULL,
              deadline_overdue_at = NULL
            WHERE id = v_req.id;
          END IF;
        ELSIF v_req.status = 'delivered' THEN
          UPDATE public.service_requests
          SET
            current_stage_type = 'delivery_review',
            stage_started_at = v_now,
            stage_deadline_at = v_restore_deadline,
            deadline_remaining_seconds = NULL,
            deadline_overdue_at = NULL,
            deadline_policy_version = v_policy_version
          WHERE id = v_req.id;
        ELSE
          UPDATE public.service_requests
          SET
            current_stage_type = NULL,
            stage_deadline_at = NULL,
            deadline_remaining_seconds = NULL,
            deadline_overdue_at = NULL
          WHERE id = v_req.id;
        END IF;
        PERFORM set_config('app.wp04_rpc_context', '', true);
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: sync_profile_account_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_profile_account_status() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.account_status = 'suspended' OR NEW.is_active = false THEN
      NEW.account_status := 'suspended';
      NEW.is_active := false;
      NEW.suspended_at := COALESCE(NEW.suspended_at, timezone('utc', now()));
    ELSE
      NEW.account_status := 'active';
      NEW.is_active := true;
      NEW.suspended_at := NULL;
      NEW.suspended_by := NULL;
      NEW.suspension_reason := NULL;
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.account_status IS DISTINCT FROM OLD.account_status THEN
    NEW.is_active := (NEW.account_status = 'active');
  ELSIF NEW.is_active IS DISTINCT FROM OLD.is_active THEN
    NEW.account_status := CASE WHEN NEW.is_active THEN 'active' ELSE 'suspended' END;
  END IF;

  IF NEW.account_status = 'suspended' THEN
    NEW.is_active := false;
    NEW.suspended_at := COALESCE(NEW.suspended_at, OLD.suspended_at, timezone('utc', now()));
  ELSE
    NEW.account_status := 'active';
    NEW.is_active := true;
    NEW.suspended_at := NULL;
    NEW.suspended_by := NULL;
    NEW.suspension_reason := NULL;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: sync_service_publication_status(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_service_publication_status() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  NEW.is_active := (NEW.status = 'published');
  RETURN NEW;
END;
$$;


--
-- Name: sync_service_request_stage_deadline(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.sync_service_request_stage_deadline() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_now timestamptz := timezone('utc', now());
  v_policy jsonb := public.get_transaction_deadline_policy();
  v_policy_version integer := COALESCE((v_policy->>'policy_version')::integer, 1);
  v_auto_cancel_days integer := COALESCE((v_policy->>'auto_cancel_pending_days')::integer, 30);
  v_payment_window_hours integer := COALESCE((v_policy->>'payment_window_hours')::integer, 72);
  v_delivery_review_hours integer := COALESCE((v_policy->>'delivery_review_window_hours')::integer, 72);
  v_revision_hours integer := COALESCE((v_policy->>'revision_delivery_window_hours')::integer, 72);
  v_resume_secs integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    NEW.current_stage_type := 'provider_response';
    NEW.stage_started_at := COALESCE(NEW.created_at, v_now);
    NEW.stage_deadline_at := NEW.stage_started_at + make_interval(days => v_auto_cancel_days);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    NEW.deadline_extensions_used := 0;
    RETURN NEW;
  END IF;

  IF NEW.status IN ('completed', 'rejected', 'cancelled') THEN
    NEW.current_stage_type := NULL;
    NEW.stage_deadline_at := NULL;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    RETURN NEW;
  END IF;

  -- Dispute hold ACTIVATED -> pause participant deadline & preserve remaining seconds
  IF COALESCE(OLD.has_active_dispute, false) = false AND COALESCE(NEW.has_active_dispute, false) = true THEN
    IF NEW.deadline_paused_at IS NULL THEN
      NEW.deadline_paused_at := v_now;
      IF NEW.stage_deadline_at IS NOT NULL THEN
        NEW.deadline_remaining_seconds := GREATEST(
          0,
          FLOOR(EXTRACT(EPOCH FROM (NEW.stage_deadline_at - v_now)))::integer
        );
      ELSE
        NEW.deadline_remaining_seconds := NULL;
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- Dispute hold RELEASED: ONLY resume old timer & early-return if order status stayed the SAME.
  -- If status changed simultaneously (e.g., `return_for_revision` -> `revision_requested`),
  -- clear pause metadata and fall through to compute the new stage's deadline!
  IF COALESCE(OLD.has_active_dispute, false) = true AND COALESCE(NEW.has_active_dispute, false) = false THEN
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    IF NEW.status = OLD.status THEN
      IF OLD.deadline_paused_at IS NOT NULL AND OLD.stage_deadline_at IS NOT NULL THEN
        v_resume_secs := GREATEST(3600, COALESCE(OLD.deadline_remaining_seconds, 3600));
        NEW.stage_deadline_at := v_now + make_interval(secs => v_resume_secs);
        NEW.deadline_overdue_at := NULL;
      END IF;
      RETURN NEW;
    END IF;
  END IF;

  IF OLD.status = 'pending' AND NEW.status = 'accepted' THEN
    NEW.current_stage_type := NULL;
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := NULL;
    NEW.original_stage_deadline_at := NULL;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.agreement_status IS DISTINCT FROM 'approved'
     AND NEW.agreement_status = 'approved'
     AND NEW.status = 'accepted' THEN
    IF COALESCE(NEW.agreement_is_free, false) = false
       AND NEW.payment_timing IN ('upfront_full', 'partial_deposit') THEN
      NEW.current_stage_type := 'customer_payment';
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := v_now + make_interval(hours => v_payment_window_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_policy_version := v_policy_version;
    ELSE
      NEW.current_stage_type := NULL;
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
      NEW.deadline_overdue_at := NULL;
      NEW.deadline_policy_version := v_policy_version;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'accepted' AND NEW.status = 'in_progress' THEN
    NEW.current_stage_type := 'service_execution';
    NEW.stage_started_at := v_now;
    IF NEW.agreed_execution_duration_hours IS NOT NULL AND NEW.agreed_execution_duration_hours > 0 THEN
      NEW.stage_deadline_at := v_now + make_interval(hours => NEW.agreed_execution_duration_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    ELSE
      NEW.stage_deadline_at := NULL;
      NEW.original_stage_deadline_at := NULL;
    END IF;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_paused_at := NULL;
    NEW.deadline_remaining_seconds := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.status = 'in_progress' AND NEW.status = 'delivered' THEN
    NEW.current_stage_type := 'delivery_review';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_delivery_review_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  -- Entering `revision_requested` (from `delivered` or `in_progress` via dispute resolution)
  IF OLD.status IN ('delivered', 'in_progress') AND NEW.status = 'revision_requested' THEN
    NEW.current_stage_type := 'revision_delivery';
    NEW.stage_started_at := v_now;
    NEW.stage_deadline_at := v_now + make_interval(hours => v_revision_hours);
    NEW.original_stage_deadline_at := NEW.stage_deadline_at;
    NEW.deadline_overdue_at := NULL;
    NEW.deadline_policy_version := v_policy_version;
    RETURN NEW;
  END IF;

  IF OLD.status = 'revision_requested' AND NEW.status = 'in_progress' THEN
    NEW.current_stage_type := 'revision_delivery';
    IF NEW.stage_deadline_at IS NULL THEN
      NEW.stage_started_at := v_now;
      NEW.stage_deadline_at := v_now + make_interval(hours => v_revision_hours);
      NEW.original_stage_deadline_at := NEW.stage_deadline_at;
      NEW.deadline_policy_version := v_policy_version;
    END IF;
    RETURN NEW;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: validate_payment_receipt_lifecycle(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_payment_receipt_lifecycle() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $_$
DECLARE
  v_uid uuid := app_private.actor_id();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_req record;
  v_provider_user_id uuid;
  v_expected_prefix text;
  v_clean_path text;
  v_obj_size integer;
  v_obj_mime text;
  v_total_receipts integer := 0;
  v_pending_receipts integer := 0;
  v_gate jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF v_uid IS NOT NULL THEN
      RAISE EXCEPTION 'RECEIPT_IMMUTABLE: Payment receipt records cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  IF TG_OP = 'INSERT' THEN
    SELECT id, customer_id, provider_id, status, agreement_status, agreement_version, agreement_is_free
    INTO v_req
    FROM public.service_requests
    WHERE id = NEW.request_id;

    IF v_req.id IS NULL THEN
      RAISE EXCEPTION 'Target service request was not found.';
    END IF;

    IF v_req.status NOT IN ('accepted', 'in_progress', 'delivered', 'revision_requested') THEN
      RAISE EXCEPTION 'Transfer receipts can only be submitted on active post-acceptance requests.';
    END IF;

    IF v_uid IS NOT NULL THEN
      IF v_req.agreement_status <> 'approved' THEN
        RAISE EXCEPTION 'AGREEMENT_NOT_APPROVED: Customer must approve the financial agreement before uploading a transfer receipt.';
      END IF;
      IF v_req.agreement_is_free = true THEN
        RAISE EXCEPTION 'FREE_SERVICE_NO_RECEIPT: Transfer receipts are not applicable to free services.';
      END IF;

      -- Block bogus receipt uploads after full balance is already confirmed
      v_gate := public.compute_request_payment_gate(v_req.id);
      IF COALESCE((v_gate->>'remaining_amount')::numeric, 1) <= 0 THEN
        RAISE EXCEPTION 'PAYMENT_ALREADY_SATISFIED: The agreed transaction amount has already been fully confirmed.';
      END IF;

      SELECT
        count(*)::integer,
        count(*) FILTER (WHERE status = 'pending_review')::integer
      INTO v_total_receipts, v_pending_receipts
      FROM public.payment_receipts
      WHERE request_id = v_req.id;

      IF v_total_receipts >= 20 THEN
        RAISE EXCEPTION 'RECEIPT_LIMIT_REACHED: Maximum number of payment receipts reached for this request.';
      END IF;
      IF v_pending_receipts >= 3 THEN
        RAISE EXCEPTION 'PENDING_RECEIPT_LIMIT_REACHED: Wait for existing pending payment receipts to be reviewed before uploading more.';
      END IF;
    END IF;

    IF NEW.customer_id IS DISTINCT FROM v_req.customer_id
       OR NEW.provider_id IS DISTINCT FROM v_req.provider_id THEN
      RAISE EXCEPTION 'Receipt customer_id and provider_id must match the linked service request.';
    END IF;

    IF v_uid IS NOT NULL THEN
      IF v_uid IS DISTINCT FROM v_req.customer_id OR NEW.uploaded_by IS DISTINCT FROM v_uid THEN
        RAISE EXCEPTION 'Only the customer who owns the service request may upload a transfer receipt.';
      END IF;
    END IF;

    v_clean_path := btrim(COALESCE(NEW.receipt_storage_path, ''));
    v_expected_prefix := v_req.id::text || '/' || v_req.customer_id::text || '/';

    IF left(v_clean_path, char_length(v_expected_prefix)) <> v_expected_prefix
       OR char_length(v_clean_path) <= char_length(v_expected_prefix)
       OR v_clean_path LIKE '%..%'
       OR v_clean_path LIKE '%\%'
       OR v_clean_path ~ '[\r\n\t]' THEN
      RAISE EXCEPTION 'INVALID_RECEIPT_STORAGE_PATH: Receipt storage path must belong strictly to this request and customer.';
    END IF;
    NEW.receipt_storage_path := v_clean_path;

    -- Verify staged object exists AND validate authoritative size & MIME from app_private.file_inventory
    IF v_uid IS NOT NULL THEN
      SELECT
        CASE WHEN COALESCE(o.metadata->>'size', '') ~ '^[0-9]+$' THEN (o.metadata->>'size')::integer ELSE 0 END,
        lower(btrim(COALESCE(o.metadata->>'mimetype', '')))
      INTO v_obj_size, v_obj_mime
      FROM app_private.file_inventory o
      WHERE o.bucket_id = 'payment-receipts'
        AND o.name = v_clean_path;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'STAGED_RECEIPT_MISSING: Uploaded payment receipt file could not be verified in private storage.';
      END IF;

      IF v_obj_size <= 0 OR v_obj_size > 5242880 THEN
        RAISE EXCEPTION 'INVALID_RECEIPT_SIZE: Uploaded payment receipt is empty or exceeds the 5 MB limit.';
      END IF;

      IF v_obj_mime NOT IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf') THEN
        RAISE EXCEPTION 'INVALID_RECEIPT_MIME: Authoritative storage MIME type is not permitted.';
      END IF;

      NEW.receipt_file_size := v_obj_size;
      NEW.receipt_mime_type := v_obj_mime;
    END IF;

    IF NEW.status <> 'pending_review'
       OR NEW.reviewed_by IS NOT NULL
       OR NEW.reviewed_at IS NOT NULL
       OR NEW.rejection_reason IS NOT NULL THEN
      RAISE EXCEPTION 'Newly uploaded receipts must start in pending_review status.';
    END IF;

    NEW.customer_transfer_confirmed_at := COALESCE(NEW.customer_transfer_confirmed_at, timezone('utc', now()));

    IF v_req.agreement_version > 0 THEN
      NEW.agreement_version := v_req.agreement_version;
    END IF;

    IF NEW.payment_method_id IS NOT NULL THEN
      IF NOT EXISTS (
        SELECT 1
        FROM public.provider_payment_methods pm
        WHERE pm.id = NEW.payment_method_id
          AND pm.provider_id = v_req.provider_id
      ) THEN
        RAISE EXCEPTION 'Selected payment method does not belong to the request provider.';
      END IF;
    END IF;

    RETURN NEW;
  END IF;

  -- TG_OP = 'UPDATE'
  IF OLD.status IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Reviewed payment receipts are immutable and cannot be modified.';
  END IF;

  IF v_uid IS NOT NULL AND v_ctx <> 'review_receipt' THEN
    RAISE EXCEPTION 'RPC_REQUIRED: Payment receipts must be reviewed via review_payment_receipt_atomic.';
  END IF;

  IF NEW.request_id IS DISTINCT FROM OLD.request_id
     OR NEW.customer_id IS DISTINCT FROM OLD.customer_id
     OR NEW.provider_id IS DISTINCT FROM OLD.provider_id
     OR NEW.payment_method_id IS DISTINCT FROM OLD.payment_method_id
     OR NEW.uploaded_by IS DISTINCT FROM OLD.uploaded_by
     OR NEW.transferred_amount IS DISTINCT FROM OLD.transferred_amount
     OR NEW.currency_code IS DISTINCT FROM OLD.currency_code
     OR NEW.transfer_channel_name IS DISTINCT FROM OLD.transfer_channel_name
     OR NEW.transfer_reference IS DISTINCT FROM OLD.transfer_reference
     OR NEW.transfer_date IS DISTINCT FROM OLD.transfer_date
     OR NEW.sender_name IS DISTINCT FROM OLD.sender_name
     OR NEW.customer_note IS DISTINCT FROM OLD.customer_note
     OR NEW.receipt_storage_path IS DISTINCT FROM OLD.receipt_storage_path
     OR NEW.receipt_file_name IS DISTINCT FROM OLD.receipt_file_name
     OR NEW.receipt_mime_type IS DISTINCT FROM OLD.receipt_mime_type
     OR NEW.receipt_file_size IS DISTINCT FROM OLD.receipt_file_size
     OR NEW.agreement_version IS DISTINCT FROM OLD.agreement_version
     OR NEW.customer_transfer_confirmed_at IS DISTINCT FROM OLD.customer_transfer_confirmed_at
     OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'Submitted transfer receipt details cannot be altered.';
  END IF;

  IF NEW.status NOT IN ('confirmed', 'rejected') THEN
    RAISE EXCEPTION 'Invalid payment receipt review status.';
  END IF;

  IF NEW.status = 'rejected' AND NULLIF(btrim(COALESCE(NEW.rejection_reason, '')), '') IS NULL THEN
    RAISE EXCEPTION 'Rejection reason is required when rejecting a payment receipt.';
  END IF;

  IF v_uid IS NOT NULL THEN
    SELECT pp.user_id INTO v_provider_user_id
    FROM public.provider_profiles pp
    WHERE pp.id = OLD.provider_id;

    IF v_provider_user_id IS NULL OR v_provider_user_id <> v_uid THEN
      RAISE EXCEPTION 'Only the assigned provider may review a payment receipt.';
    END IF;
  END IF;

  RETURN NEW;
END;
$_$;


--
-- Name: validate_provider_payment_method_format(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_provider_payment_method_format() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
BEGIN
  IF char_length(btrim(COALESCE(NEW.provider_name, ''))) < 2 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Channel or institution name must be at least 2 characters.';
  END IF;

  IF char_length(btrim(COALESCE(NEW.beneficiary_name, ''))) < 2 THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_METHOD: Beneficiary full name must be at least 2 characters.';
  END IF;

  IF NOT public.is_valid_provider_payment_method_identifier(NEW.method_type, NEW.account_identifier) THEN
    RAISE EXCEPTION 'INVALID_PAYMENT_ACCOUNT_FORMAT:%: Account or transfer identifier does not match the required format for this payment method.',
      NEW.method_type;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: validate_service_request_status_transition(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.validate_service_request_status_transition() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_actor_id uuid := app_private.actor_id();
  v_ctx text := COALESCE(current_setting('app.wp01_rpc_context', true), '');
  v_wp03_ctx text := COALESCE(current_setting('app.wp03_rpc_context', true), '');
  v_is_customer boolean := false;
  v_is_provider boolean := false;
  v_is_admin_force_cancel boolean := false;
  v_is_system_auto_cancel boolean := false;
  v_is_audited_dispute_resolution boolean := false;
  v_service_price numeric;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'pending' THEN
      RAISE EXCEPTION 'INVALID_INITIAL_STATUS: New service requests must start in pending status.';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = NEW.status THEN
    RETURN NEW;
  END IF;

  IF OLD.status IN ('completed', 'rejected', 'cancelled') THEN
    RAISE EXCEPTION 'TERMINAL_STATUS_LOCKED: Cannot transition request out of terminal status %.', OLD.status;
  END IF;

  IF NEW.status = 'completed' AND OLD.status <> 'delivered' THEN
    RAISE EXCEPTION 'DIRECT_COMPLETION_FORBIDDEN: Orders cannot transition directly from % to completed without delivery and customer confirmation.', OLD.status;
  END IF;

  -- Trusted Admin Emergency Force Cancel (active non-terminal -> cancelled ONLY)
  v_is_admin_force_cancel := (
    NEW.status = 'cancelled'
    AND current_setting('app.admin_force_cancel_active', true) = 'true'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('requests:manage')
  );

  IF v_is_admin_force_cancel THEN
    RETURN NEW;
  END IF;

  -- Trusted Audited Dispute Resolution (strictly inside `admin_resolve_request_dispute` with `disputes:resolve`)
  v_is_audited_dispute_resolution := (
    v_wp03_ctx = 'resolve_dispute'
    AND v_actor_id IS NOT NULL
    AND public.has_admin_permission('disputes:resolve')
    AND (
      NEW.status = 'cancelled'
      OR (OLD.status = 'delivered' AND NEW.status = 'completed')
      OR (OLD.status IN ('delivered', 'in_progress') AND NEW.status = 'revision_requested')
    )
  );

  IF v_is_audited_dispute_resolution THEN
    RETURN NEW;
  END IF;

  -- Trusted System Auto-Cancel (`pending` -> `cancelled` ONLY)
  v_is_system_auto_cancel := (
    v_actor_id IS NULL
    AND OLD.status = 'pending'
    AND NEW.status = 'cancelled'
    AND current_setting('app.request_auto_cancel_active', true) = 'true'
  );

  IF v_is_system_auto_cancel THEN
    RETURN NEW;
  END IF;

  IF v_actor_id IS NOT NULL THEN
    v_is_customer := (OLD.customer_id = v_actor_id);

    SELECT EXISTS (
      SELECT 1
      FROM public.provider_profiles pp
      WHERE pp.id = OLD.provider_id
        AND pp.user_id = v_actor_id
    ) INTO v_is_provider;
  END IF;

  IF OLD.status = 'pending' THEN
    IF NEW.status IN ('accepted', 'rejected') THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_provider THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the assigned provider can accept or reject a pending request.';
      END IF;

      IF NEW.status = 'accepted' AND NEW.delivery_type = 'remote' THEN
        SELECT s.price_amount INTO v_service_price
        FROM public.services s WHERE s.id = NEW.service_id;

        IF (v_service_price IS NULL OR v_service_price > 0)
           AND NOT public.provider_has_valid_active_payment_method(NEW.provider_id) THEN
          RAISE EXCEPTION 'REMOTE_PAYMENT_METHOD_REQUIRED: Provider must configure at least one valid active payment-receiving method before accepting a paid remote request.';
        END IF;
      END IF;
    ELSIF NEW.status = 'cancelled' THEN
      IF v_actor_id IS NOT NULL AND NOT v_is_customer THEN
        RAISE EXCEPTION 'FORBIDDEN: Only the customer can cancel a pending request.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: pending requests can only transition to accepted, rejected, or cancelled.';
    END IF;
  ELSIF OLD.status = 'accepted' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Execution can only start via start_service_request_execution RPC after payment gates are satisfied.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: accepted requests can only transition to in_progress via start_service_request_execution.';
    END IF;
  ELSIF OLD.status = 'in_progress' THEN
    IF NEW.status = 'delivered' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'submit_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Deliveries must be submitted via submit_request_delivery RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: in_progress requests can only transition to delivered via submit_request_delivery.';
    END IF;
  ELSIF OLD.status = 'delivered' THEN
    IF NEW.status = 'revision_requested' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'request_revision') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Revisions must be requested by the customer via request_delivery_revision RPC.';
      END IF;
    ELSIF NEW.status = 'completed' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_customer OR v_ctx <> 'confirm_delivery') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Only the customer can confirm delivery and complete the order via confirm_request_delivery_and_complete RPC.';
      END IF;
      IF COALESCE(OLD.has_active_dispute, false) = true OR COALESCE(NEW.has_active_dispute, false) = true THEN
        RAISE EXCEPTION 'DISPUTE_HOLD_ACTIVE: Cannot complete an order while an administrative dispute is active.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: delivered requests can only transition to revision_requested or completed.';
    END IF;
  ELSIF OLD.status = 'revision_requested' THEN
    IF NEW.status = 'in_progress' THEN
      IF v_actor_id IS NOT NULL AND (NOT v_is_provider OR v_ctx <> 'start_execution') THEN
        RAISE EXCEPTION 'RPC_REQUIRED: Resuming work on revisions requires the assigned provider and start_service_request_execution RPC.';
      END IF;
    ELSE
      RAISE EXCEPTION 'INVALID_STATUS_TRANSITION: revision_requested requests can only return to in_progress.';
    END IF;
  END IF;

  RETURN NEW;
END;
$$;


--
-- Name: verify_or_increment_otp_attempt(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.verify_or_increment_otp_attempt(p_challenge_id uuid, p_code_hash text) RETURNS TABLE(status text, attempts integer, max_attempts integer, consumed_at timestamp with time zone)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog', 'public', 'pg_temp'
    AS $$
DECLARE
  v_matched boolean;
  v_attempts integer;
  v_max_attempts integer;
  v_consumed_at timestamptz;
  v_existing_expires_at timestamptz;
  v_existing_consumed_at timestamptz;
  v_existing_attempts integer;
  v_existing_max_attempts integer;
BEGIN
  IF p_challenge_id IS NULL OR p_code_hash IS NULL OR length(btrim(p_code_hash)) = 0 THEN
    RETURN QUERY SELECT 'not_found'::text, 0, 0, NULL::timestamptz;
    RETURN;
  END IF;

  -- Single atomic UPDATE ... RETURNING serializes concurrent verification attempts
  -- at the row lock level, preventing TOCTOU brute-force bypasses on the 4-digit OTP space.
  UPDATE public.email_otp_challenges AS c
  SET
    attempts = CASE
      WHEN c.code_hash = p_code_hash THEN c.attempts
      ELSE c.attempts + 1
    END,
    consumed_at = CASE
      WHEN c.code_hash = p_code_hash THEN timezone('utc', now())
      WHEN (c.attempts + 1) >= c.max_attempts THEN timezone('utc', now())
      ELSE c.consumed_at
    END
  WHERE c.id = p_challenge_id
    AND c.consumed_at IS NULL
    AND c.expires_at > timezone('utc', now())
    AND c.attempts < c.max_attempts
  RETURNING
    (c.code_hash = p_code_hash),
    c.attempts,
    c.max_attempts,
    c.consumed_at
  INTO
    v_matched,
    v_attempts,
    v_max_attempts,
    v_consumed_at;

  IF FOUND THEN
    IF v_matched THEN
      RETURN QUERY SELECT 'matched'::text, v_attempts, v_max_attempts, v_consumed_at;
    ELSIF v_attempts >= v_max_attempts OR v_consumed_at IS NOT NULL THEN
      RETURN QUERY SELECT 'locked'::text, v_attempts, v_max_attempts, v_consumed_at;
    ELSE
      RETURN QUERY SELECT 'invalid'::text, v_attempts, v_max_attempts, v_consumed_at;
    END IF;
    RETURN;
  END IF;

  -- Row was not eligible for active attempt (missing, already consumed, expired, or locked).
  SELECT
    c.expires_at,
    c.consumed_at,
    c.attempts,
    c.max_attempts
  INTO
    v_existing_expires_at,
    v_existing_consumed_at,
    v_existing_attempts,
    v_existing_max_attempts
  FROM public.email_otp_challenges AS c
  WHERE c.id = p_challenge_id;

  IF NOT FOUND THEN
    RETURN QUERY SELECT 'not_found'::text, 0, 0, NULL::timestamptz;
    RETURN;
  END IF;

  IF v_existing_consumed_at IS NULL AND (
    v_existing_expires_at <= timezone('utc', now())
    OR v_existing_attempts >= v_existing_max_attempts
  ) THEN
    UPDATE public.email_otp_challenges AS c
    SET consumed_at = timezone('utc', now())
    WHERE c.id = p_challenge_id
      AND c.consumed_at IS NULL
    RETURNING c.consumed_at
    INTO v_existing_consumed_at;
  END IF;

  IF v_existing_attempts >= v_existing_max_attempts THEN
    RETURN QUERY SELECT 'locked'::text, v_existing_attempts, v_existing_max_attempts, v_existing_consumed_at;
  ELSE
    RETURN QUERY SELECT 'expired'::text, v_existing_attempts, v_existing_max_attempts, v_existing_consumed_at;
  END IF;
END;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: admin_activity_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_activity_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    entity_type text NOT NULL,
    entity_id text NOT NULL,
    action_type text NOT NULL,
    previous_data jsonb,
    new_data jsonb,
    reason text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_admin_activity_logs_action_type_format CHECK ((action_type ~ '^[a-z][a-z0-9_]{1,79}$'::text)),
    CONSTRAINT chk_admin_activity_logs_entity_id_nonempty CHECK (((char_length(btrim(entity_id)) >= 1) AND (char_length(btrim(entity_id)) <= 120))),
    CONSTRAINT chk_admin_activity_logs_entity_type CHECK ((entity_type = ANY (ARRAY['user'::text, 'admin_role'::text, 'category'::text, 'subcategory'::text, 'provider'::text, 'provider_identity'::text, 'qualification'::text, 'service'::text, 'service_request'::text, 'request_dispute'::text, 'safety_report'::text, 'trust_violation_ledger'::text, 'account_restriction'::text, 'review'::text, 'payment_receipt'::text, 'platform_setting'::text, 'location'::text, 'announcement'::text]))),
    CONSTRAINT chk_admin_activity_logs_reason_length CHECK (((reason IS NULL) OR (char_length(btrim(reason)) <= 500)))
);


--
-- Name: admin_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    target_user_id uuid NOT NULL,
    action_type text NOT NULL,
    previous_status text,
    new_status text NOT NULL,
    reason text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_admin_audit_logs_action_type CHECK ((action_type = ANY (ARRAY['suspend_user'::text, 'reactivate_user'::text]))),
    CONSTRAINT chk_admin_audit_logs_new_status CHECK ((new_status = ANY (ARRAY['active'::text, 'suspended'::text]))),
    CONSTRAINT chk_admin_audit_logs_previous_status CHECK (((previous_status IS NULL) OR (previous_status = ANY (ARRAY['active'::text, 'suspended'::text])))),
    CONSTRAINT chk_admin_audit_logs_reason_length CHECK (((reason IS NULL) OR (char_length(btrim(reason)) <= 500)))
);


--
-- Name: admin_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_roles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    role text DEFAULT 'admin'::text NOT NULL,
    permissions text[] DEFAULT ARRAY['all'::text] NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    notes text,
    assigned_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_admin_roles_role CHECK ((role = ANY (ARRAY['admin'::text, 'super_admin'::text, 'support_admin'::text])))
);


--
-- Name: ai_usage_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_usage_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    actor_scope text DEFAULT 'guest'::text NOT NULL,
    feature text NOT NULL,
    model text NOT NULL,
    provider_name text DEFAULT 'openai-compatible'::text NOT NULL,
    status text NOT NULL,
    prompt_tokens integer DEFAULT 0 NOT NULL,
    completion_tokens integer DEFAULT 0 NOT NULL,
    total_tokens integer DEFAULT 0 NOT NULL,
    estimated_cost_usd numeric(10,6) DEFAULT 0 NOT NULL,
    latency_ms integer DEFAULT 0 NOT NULL,
    locale text DEFAULT 'ar'::text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_ai_usage_logs_actor_scope CHECK ((actor_scope = ANY (ARRAY['guest'::text, 'customer'::text, 'provider'::text, 'admin'::text]))),
    CONSTRAINT chk_ai_usage_logs_cost_nonnegative CHECK ((estimated_cost_usd >= (0)::numeric)),
    CONSTRAINT chk_ai_usage_logs_feature CHECK ((feature = ANY (ARRAY['service_draft'::text, 'category_check'::text, 'description_refine'::text, 'profile_improve'::text, 'reply_suggest'::text, 'customer_chat'::text, 'recommendation_rerank'::text, 'identity_document_screening'::text]))),
    CONSTRAINT chk_ai_usage_logs_latency_nonnegative CHECK ((latency_ms >= 0)),
    CONSTRAINT chk_ai_usage_logs_locale CHECK ((locale = ANY (ARRAY['ar'::text, 'en'::text]))),
    CONSTRAINT chk_ai_usage_logs_metadata_size CHECK ((pg_column_size(metadata) <= 8192)),
    CONSTRAINT chk_ai_usage_logs_status CHECK ((status = ANY (ARRAY['success'::text, 'fallback'::text, 'rate_limited'::text, 'timeout'::text, 'error'::text, 'invalid_output'::text]))),
    CONSTRAINT chk_ai_usage_logs_tokens_nonnegative CHECK (((prompt_tokens >= 0) AND (completion_tokens >= 0) AND (total_tokens >= 0)))
);


--
-- Name: categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.categories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    slug text NOT NULL,
    name_ar text NOT NULL,
    name_en text NOT NULL,
    description_ar text,
    description_en text,
    icon_name text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_categories_name_ar_nonempty CHECK ((char_length(btrim(name_ar)) >= 2)),
    CONSTRAINT chk_categories_name_en_nonempty CHECK ((char_length(btrim(name_en)) >= 2)),
    CONSTRAINT chk_categories_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: dispute_case_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dispute_case_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    author_id uuid,
    author_role text NOT NULL,
    entry_type text NOT NULL,
    visibility text DEFAULT 'participants_and_admins'::text NOT NULL,
    body text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_dispute_case_entries_author_role CHECK ((author_role = ANY (ARRAY['customer'::text, 'provider'::text, 'admin'::text, 'system'::text]))),
    CONSTRAINT chk_dispute_case_entries_body_len CHECK (((char_length(btrim(body)) >= 3) AND (char_length(btrim(body)) <= 4000))),
    CONSTRAINT chk_dispute_case_entries_entry_type CHECK ((entry_type = ANY (ARRAY['case_opened'::text, 'participant_response'::text, 'internal_note'::text, 'evidence_request'::text, 'status_change'::text, 'decision'::text, 'appeal_request'::text, 'appeal_decision'::text]))),
    CONSTRAINT chk_dispute_case_entries_internal_strict CHECK (((entry_type <> 'internal_note'::text) OR (visibility = 'admins_only'::text))),
    CONSTRAINT chk_dispute_case_entries_visibility CHECK ((visibility = ANY (ARRAY['participants_and_admins'::text, 'admins_only'::text])))
);


--
-- Name: dispute_case_evidence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.dispute_case_evidence (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    dispute_id uuid NOT NULL,
    request_id uuid NOT NULL,
    uploaded_by uuid NOT NULL,
    uploader_role text NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size integer NOT NULL,
    description text,
    visibility text DEFAULT 'participants_and_admins'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_dispute_case_evidence_mime CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text, 'text/plain'::text]))),
    CONSTRAINT chk_dispute_case_evidence_name_len CHECK (((char_length(btrim(file_name)) >= 1) AND (char_length(btrim(file_name)) <= 255))),
    CONSTRAINT chk_dispute_case_evidence_role CHECK ((uploader_role = ANY (ARRAY['customer'::text, 'provider'::text, 'admin'::text]))),
    CONSTRAINT chk_dispute_case_evidence_size CHECK (((file_size > 0) AND (file_size <= 10485760))),
    CONSTRAINT chk_dispute_case_evidence_visibility CHECK ((visibility = ANY (ARRAY['participants_and_admins'::text, 'admins_only'::text])))
);


--
-- Name: dispute_case_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.dispute_case_number_seq
    START WITH 100001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: email_otp_challenges; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.email_otp_challenges (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    email text NOT NULL,
    purpose text NOT NULL,
    code_hash text NOT NULL,
    salt text NOT NULL,
    attempts smallint DEFAULT 0 NOT NULL,
    max_attempts smallint DEFAULT 5 NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT email_otp_challenges_attempts_check CHECK ((attempts >= 0)),
    CONSTRAINT email_otp_challenges_max_attempts_check CHECK ((max_attempts > 0)),
    CONSTRAINT email_otp_challenges_purpose_check CHECK ((purpose = ANY (ARRAY['signup'::text, 'recovery'::text, 'login'::text])))
);


--
-- Name: locations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.locations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    parent_id uuid,
    level public.location_level NOT NULL,
    slug text NOT NULL,
    name_ar text NOT NULL,
    name_en text NOT NULL,
    country_code character(2) DEFAULT 'YE'::bpchar NOT NULL,
    latitude numeric(9,6),
    longitude numeric(9,6),
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_locations_coordinates CHECK ((((latitude IS NULL) AND (longitude IS NULL)) OR ((latitude IS NOT NULL) AND (longitude IS NOT NULL) AND ((latitude >= ('-90'::integer)::numeric) AND (latitude <= (90)::numeric)) AND ((longitude >= ('-180'::integer)::numeric) AND (longitude <= (180)::numeric))))),
    CONSTRAINT chk_locations_country_code CHECK ((country_code ~ '^[A-Z]{2}$'::text)),
    CONSTRAINT chk_locations_hierarchy_level CHECK ((((level = 'city'::public.location_level) AND (parent_id IS NULL)) OR ((level = 'district'::public.location_level) AND (parent_id IS NOT NULL)))),
    CONSTRAINT chk_locations_name_ar_nonempty CHECK ((char_length(btrim(name_ar)) >= 2)),
    CONSTRAINT chk_locations_name_en_nonempty CHECK ((char_length(btrim(name_en)) >= 2)),
    CONSTRAINT chk_locations_no_self_parent CHECK (((parent_id IS NULL) OR (parent_id <> id))),
    CONSTRAINT chk_locations_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    recipient_id uuid NOT NULL,
    type text NOT NULL,
    title text NOT NULL,
    message text NOT NULL,
    related_entity_id uuid,
    is_read boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_notifications_message_length CHECK (((char_length(btrim(message)) >= 1) AND (char_length(btrim(message)) <= 1000))),
    CONSTRAINT chk_notifications_title_length CHECK (((char_length(btrim(title)) >= 1) AND (char_length(btrim(title)) <= 250))),
    CONSTRAINT chk_notifications_type CHECK ((type = ANY (ARRAY['request_received'::text, 'request_accepted'::text, 'request_rejected'::text, 'request_in_progress'::text, 'request_delivered'::text, 'delivery_revision_requested'::text, 'delivery_confirmed'::text, 'agreement_approved'::text, 'request_completed'::text, 'request_cancelled'::text, 'request_auto_cancelled'::text, 'request_status_changed'::text, 'payment_terms_updated'::text, 'payment_receipt_uploaded'::text, 'payment_confirmed'::text, 'payment_rejected'::text, 'order_message_for_customer'::text, 'order_message_for_provider'::text, 'dispute_opened_for_customer'::text, 'dispute_opened_for_provider'::text, 'dispute_resolved_for_customer'::text, 'dispute_resolved_for_provider'::text, 'dispute_response_for_customer'::text, 'dispute_response_for_provider'::text, 'dispute_appeal_for_customer'::text, 'dispute_appeal_for_provider'::text, 'dispute_queue_alert_for_admin'::text, 'safety_report_updated'::text, 'deadline_reminder_for_customer'::text, 'deadline_reminder_for_provider'::text, 'deadline_overdue_for_customer'::text, 'deadline_overdue_for_provider'::text, 'deadline_extension_for_customer'::text, 'deadline_extension_for_provider'::text, 'trust_violation_finalized'::text, 'trust_restriction_started'::text, 'trust_restriction_expired'::text, 'trust_appeal_resolved'::text, 'review_received'::text, 'verification_updated'::text, 'system_announcement'::text])))
);


--
-- Name: payment_receipt_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_receipt_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    receipt_id uuid NOT NULL,
    request_id uuid NOT NULL,
    actor_id uuid NOT NULL,
    actor_role text NOT NULL,
    action text NOT NULL,
    previous_status text,
    new_status text NOT NULL,
    reason text,
    amount_snapshot numeric(12,2) NOT NULL,
    currency_snapshot text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_payment_receipt_audit_action CHECK ((action = ANY (ARRAY['receipt_uploaded'::text, 'payment_confirmed'::text, 'receipt_rejected'::text]))),
    CONSTRAINT chk_payment_receipt_audit_new_status CHECK ((new_status = ANY (ARRAY['pending_review'::text, 'confirmed'::text, 'rejected'::text]))),
    CONSTRAINT chk_payment_receipt_audit_prev_status CHECK (((previous_status IS NULL) OR (previous_status = ANY (ARRAY['pending_review'::text, 'confirmed'::text, 'rejected'::text])))),
    CONSTRAINT chk_payment_receipt_audit_reason_len CHECK (((reason IS NULL) OR (char_length(btrim(reason)) <= 500))),
    CONSTRAINT chk_payment_receipt_audit_role CHECK ((actor_role = ANY (ARRAY['customer'::text, 'provider'::text, 'admin'::text])))
);


--
-- Name: payment_receipts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payment_receipts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    customer_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    payment_method_id uuid,
    uploaded_by uuid NOT NULL,
    transferred_amount numeric(12,2) NOT NULL,
    currency_code text DEFAULT 'YER'::text NOT NULL,
    transfer_channel_name text NOT NULL,
    transfer_reference text,
    transfer_date date NOT NULL,
    sender_name text NOT NULL,
    customer_note text,
    receipt_storage_path text NOT NULL,
    receipt_file_name text NOT NULL,
    receipt_mime_type text NOT NULL,
    receipt_file_size integer NOT NULL,
    status text DEFAULT 'pending_review'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    rejection_reason text,
    provider_review_note text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    agreement_version integer,
    customer_transfer_confirmed_at timestamp with time zone,
    CONSTRAINT chk_payment_receipts_agreement_version CHECK (((agreement_version IS NULL) OR (agreement_version >= 0))),
    CONSTRAINT chk_payment_receipts_amount CHECK (((transferred_amount > (0)::numeric) AND (transferred_amount <= (999999999)::numeric))),
    CONSTRAINT chk_payment_receipts_channel_len CHECK (((char_length(btrim(transfer_channel_name)) >= 2) AND (char_length(btrim(transfer_channel_name)) <= 160))),
    CONSTRAINT chk_payment_receipts_currency CHECK ((currency_code = ANY (ARRAY['YER'::text, 'SAR'::text, 'USD'::text]))),
    CONSTRAINT chk_payment_receipts_customer_note_len CHECK (((customer_note IS NULL) OR (char_length(btrim(customer_note)) <= 500))),
    CONSTRAINT chk_payment_receipts_file_name_len CHECK (((char_length(btrim(receipt_file_name)) >= 1) AND (char_length(btrim(receipt_file_name)) <= 160))),
    CONSTRAINT chk_payment_receipts_file_size CHECK (((receipt_file_size > 0) AND (receipt_file_size <= 5242880))),
    CONSTRAINT chk_payment_receipts_mime_type CHECK ((receipt_mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text]))),
    CONSTRAINT chk_payment_receipts_provider_note_len CHECK (((provider_review_note IS NULL) OR (char_length(btrim(provider_review_note)) <= 500))),
    CONSTRAINT chk_payment_receipts_reference_len CHECK (((transfer_reference IS NULL) OR ((char_length(btrim(transfer_reference)) >= 1) AND (char_length(btrim(transfer_reference)) <= 120)))),
    CONSTRAINT chk_payment_receipts_rejection_reason_len CHECK (((rejection_reason IS NULL) OR ((char_length(btrim(rejection_reason)) >= 3) AND (char_length(btrim(rejection_reason)) <= 500)))),
    CONSTRAINT chk_payment_receipts_review_consistency CHECK ((((status = 'pending_review'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (rejection_reason IS NULL)) OR ((status = 'confirmed'::text) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL) AND (rejection_reason IS NULL)) OR ((status = 'rejected'::text) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL) AND (rejection_reason IS NOT NULL)))),
    CONSTRAINT chk_payment_receipts_sender_len CHECK (((char_length(btrim(sender_name)) >= 2) AND (char_length(btrim(sender_name)) <= 160))),
    CONSTRAINT chk_payment_receipts_status CHECK ((status = ANY (ARRAY['pending_review'::text, 'confirmed'::text, 'rejected'::text]))),
    CONSTRAINT chk_payment_receipts_storage_path_len CHECK (((char_length(btrim(receipt_storage_path)) >= 5) AND (char_length(btrim(receipt_storage_path)) <= 400)))
);


--
-- Name: platform_setting_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_setting_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    setting_key text NOT NULL,
    previous_value jsonb,
    new_value jsonb NOT NULL,
    changed_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


--
-- Name: platform_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.platform_settings (
    key text NOT NULL,
    value jsonb NOT NULL,
    description text,
    updated_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_platform_settings_key_format CHECK ((key ~ '^[a-z][a-z0-9_]{1,99}$'::text)),
    CONSTRAINT chk_platform_settings_request_auto_cancel_days CHECK (((key <> 'request_auto_cancel_days'::text) OR ((jsonb_typeof(value) = 'object'::text) AND (jsonb_typeof((value -> 'days'::text)) = 'number'::text) AND ((value ->> 'days'::text) ~ '^[0-9]+$'::text) AND ((((value ->> 'days'::text))::integer >= 1) AND (((value ->> 'days'::text))::integer <= 365)))))
);


--
-- Name: portfolio_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.portfolio_items (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    image_url text NOT NULL,
    is_published boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_portfolio_items_description_length CHECK (((description IS NULL) OR (char_length(btrim(description)) <= 2000))),
    CONSTRAINT chk_portfolio_items_image_url_not_empty CHECK ((char_length(btrim(image_url)) > 0)),
    CONSTRAINT chk_portfolio_items_title_length CHECK (((char_length(btrim(title)) >= 2) AND (char_length(btrim(title)) <= 160)))
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    full_name text NOT NULL,
    avatar_url text,
    phone text,
    location_id uuid,
    role public.platform_role DEFAULT 'user'::public.platform_role NOT NULL,
    preferred_locale text DEFAULT 'ar'::text NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    bio text,
    city text,
    area text,
    contact_email text,
    is_phone_visible boolean DEFAULT false NOT NULL,
    is_email_visible boolean DEFAULT false NOT NULL,
    email text,
    account_status text DEFAULT 'active'::text NOT NULL,
    suspended_at timestamp with time zone,
    suspended_by uuid,
    suspension_reason text,
    terms_accepted_at timestamp with time zone,
    terms_version text,
    service_policy_version text,
    CONSTRAINT chk_profiles_account_status CHECK ((account_status = ANY (ARRAY['active'::text, 'suspended'::text]))),
    CONSTRAINT chk_profiles_area_length CHECK (((area IS NULL) OR ((char_length(btrim(area)) >= 2) AND (char_length(btrim(area)) <= 100)))),
    CONSTRAINT chk_profiles_bio_length CHECK (((bio IS NULL) OR (char_length(btrim(bio)) <= 500))),
    CONSTRAINT chk_profiles_city_length CHECK (((city IS NULL) OR ((char_length(btrim(city)) >= 2) AND (char_length(btrim(city)) <= 80)))),
    CONSTRAINT chk_profiles_contact_email_format CHECK (((contact_email IS NULL) OR (((char_length(btrim(contact_email)) >= 3) AND (char_length(btrim(contact_email)) <= 254)) AND (contact_email ~* '^[^@\s]+@[^@\s]+\.[^@\s]+$'::text)))),
    CONSTRAINT chk_profiles_full_name_length CHECK (((char_length(btrim(full_name)) >= 2) AND (char_length(btrim(full_name)) <= 120))),
    CONSTRAINT chk_profiles_phone_format CHECK (((phone IS NULL) OR (phone ~ '^\+?[0-9]{7,15}$'::text))),
    CONSTRAINT chk_profiles_preferred_locale CHECK ((preferred_locale = ANY (ARRAY['ar'::text, 'en'::text]))),
    CONSTRAINT chk_profiles_registration_terms_consistency CHECK ((((terms_accepted_at IS NULL) AND (terms_version IS NULL) AND (service_policy_version IS NULL)) OR ((terms_accepted_at IS NOT NULL) AND (terms_version IS NOT NULL) AND ((char_length(btrim(terms_version)) >= 1) AND (char_length(btrim(terms_version)) <= 64)) AND (service_policy_version IS NOT NULL) AND ((char_length(btrim(service_policy_version)) >= 1) AND (char_length(btrim(service_policy_version)) <= 64))))),
    CONSTRAINT chk_profiles_suspension_reason_length CHECK (((suspension_reason IS NULL) OR (char_length(btrim(suspension_reason)) <= 500)))
);


--
-- Name: provider_favorites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_favorites (
    user_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


--
-- Name: provider_identity_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_identity_audit_logs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    actor_id uuid,
    actor_role text NOT NULL,
    action text NOT NULL,
    previous_status text,
    new_status text,
    reason text,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_identity_audit_action CHECK ((action = ANY (ARRAY['submitted'::text, 'resubmitted'::text, 'screening_started'::text, 'screening_completed'::text, 'screening_failed'::text, 'assigned'::text, 'unassigned'::text, 'document_previewed'::text, 'approved'::text, 'rejected'::text, 'resubmission_requested'::text, 'legal_hold_updated'::text, 'documents_purged'::text]))),
    CONSTRAINT chk_identity_audit_actor_role CHECK ((actor_role = ANY (ARRAY['provider'::text, 'reviewer'::text, 'system'::text]))),
    CONSTRAINT chk_identity_audit_reason_len CHECK (((reason IS NULL) OR (char_length(reason) <= 1000)))
);


--
-- Name: provider_identity_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_identity_documents (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    user_id uuid NOT NULL,
    document_side text NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size_bytes integer NOT NULL,
    sha256_hash text NOT NULL,
    image_width integer,
    image_height integer,
    metadata_stripped boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_identity_documents_dims CHECK ((((image_width IS NULL) OR (image_width > 0)) AND ((image_height IS NULL) OR (image_height > 0)))),
    CONSTRAINT chk_identity_documents_hash CHECK ((char_length(sha256_hash) = 64)),
    CONSTRAINT chk_identity_documents_mime CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text]))),
    CONSTRAINT chk_identity_documents_path_safe CHECK ((((char_length(storage_path) >= 10) AND (char_length(storage_path) <= 300)) AND (POSITION(('..'::text) IN (storage_path)) = 0) AND ("left"(storage_path, 1) <> '/'::text))),
    CONSTRAINT chk_identity_documents_side CHECK ((document_side = ANY (ARRAY['front'::text, 'back'::text, 'passport_photo_page'::text]))),
    CONSTRAINT chk_identity_documents_size CHECK (((file_size_bytes > 0) AND (file_size_bytes <= 5242880)))
);


--
-- Name: provider_identity_screening_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_identity_screening_jobs (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    submission_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    idempotency_key text NOT NULL,
    status text DEFAULT 'queued'::text NOT NULL,
    screening_mode text DEFAULT 'local_only'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    max_attempts integer DEFAULT 3 NOT NULL,
    locked_at timestamp with time zone,
    locked_by text,
    next_run_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    last_error_code text,
    last_error_message text,
    estimated_cost_usd numeric(10,6) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_identity_jobs_attempts CHECK (((attempt_count >= 0) AND ((max_attempts >= 1) AND (max_attempts <= 5)))),
    CONSTRAINT chk_identity_jobs_cost CHECK ((estimated_cost_usd >= (0)::numeric)),
    CONSTRAINT chk_identity_jobs_error_len CHECK (((last_error_message IS NULL) OR (char_length(last_error_message) <= 300))),
    CONSTRAINT chk_identity_jobs_mode CHECK ((screening_mode = ANY (ARRAY['local_only'::text, 'external_ai_vision'::text]))),
    CONSTRAINT chk_identity_jobs_status CHECK ((status = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'skipped_budget'::text, 'manual_fallback'::text])))
);


--
-- Name: provider_identity_submissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_identity_submissions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id uuid NOT NULL,
    user_id uuid NOT NULL,
    document_type text NOT NULL,
    submission_version integer DEFAULT 1 NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    screening_status text DEFAULT 'pending'::text NOT NULL,
    review_queue text DEFAULT 'detailed_review'::text NOT NULL,
    review_priority text DEFAULT 'normal'::text NOT NULL,
    assigned_reviewer_id uuid,
    assigned_at timestamp with time zone,
    reviewer_id uuid,
    decision text,
    decision_at timestamp with time zone,
    rejection_reason text,
    resubmission_instructions text,
    internal_review_notes text,
    screening_report jsonb,
    screening_model text,
    screening_version text,
    screening_completed_at timestamp with time zone,
    content_hash text NOT NULL,
    provider_consent_accepted boolean DEFAULT false NOT NULL,
    provider_consent_at timestamp with time zone,
    retention_delete_after timestamp with time zone,
    legal_hold boolean DEFAULT false NOT NULL,
    legal_hold_reason text,
    documents_purged_at timestamp with time zone,
    submitted_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_identity_submissions_content_hash CHECK (((char_length(content_hash) >= 16) AND (char_length(content_hash) <= 128))),
    CONSTRAINT chk_identity_submissions_decision CHECK (((decision IS NULL) OR (decision = ANY (ARRAY['approved'::text, 'rejected'::text, 'resubmission_required'::text])))),
    CONSTRAINT chk_identity_submissions_document_type CHECK ((document_type = ANY (ARRAY['national_id'::text, 'passport'::text]))),
    CONSTRAINT chk_identity_submissions_internal_notes_len CHECK (((internal_review_notes IS NULL) OR (char_length(btrim(internal_review_notes)) <= 2000))),
    CONSTRAINT chk_identity_submissions_legal_hold_reason_len CHECK (((legal_hold_reason IS NULL) OR (char_length(btrim(legal_hold_reason)) <= 500))),
    CONSTRAINT chk_identity_submissions_rejection_reason_len CHECK (((rejection_reason IS NULL) OR (char_length(btrim(rejection_reason)) <= 1000))),
    CONSTRAINT chk_identity_submissions_resubmission_len CHECK (((resubmission_instructions IS NULL) OR (char_length(btrim(resubmission_instructions)) <= 1000))),
    CONSTRAINT chk_identity_submissions_review_priority CHECK ((review_priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
    CONSTRAINT chk_identity_submissions_review_queue CHECK ((review_queue = ANY (ARRAY['ready_quick_review'::text, 'detailed_review'::text, 'resubmission_suggested'::text, 'technical_failure'::text]))),
    CONSTRAINT chk_identity_submissions_screening_status CHECK ((screening_status = ANY (ARRAY['pending'::text, 'processing'::text, 'completed'::text, 'failed'::text, 'skipped'::text]))),
    CONSTRAINT chk_identity_submissions_status CHECK ((status = ANY (ARRAY['not_submitted'::text, 'submitted'::text, 'screening_pending'::text, 'screening_completed'::text, 'under_review'::text, 'resubmission_required'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT chk_identity_submissions_version_positive CHECK ((submission_version >= 1))
);


--
-- Name: provider_payment_methods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_payment_methods (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id uuid NOT NULL,
    method_type text NOT NULL,
    provider_name text NOT NULL,
    beneficiary_name text NOT NULL,
    account_identifier text NOT NULL,
    account_label text,
    currency_code text DEFAULT 'YER'::text NOT NULL,
    instructions text,
    is_active boolean DEFAULT true NOT NULL,
    sort_order integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_provider_payment_methods_beneficiary_len CHECK (((char_length(btrim(beneficiary_name)) >= 2) AND (char_length(btrim(beneficiary_name)) <= 160))),
    CONSTRAINT chk_provider_payment_methods_currency CHECK ((currency_code = ANY (ARRAY['YER'::text, 'SAR'::text, 'USD'::text]))),
    CONSTRAINT chk_provider_payment_methods_identifier_len CHECK (((char_length(btrim(account_identifier)) >= 2) AND (char_length(btrim(account_identifier)) <= 120))),
    CONSTRAINT chk_provider_payment_methods_instructions_len CHECK (((instructions IS NULL) OR (char_length(btrim(instructions)) <= 500))),
    CONSTRAINT chk_provider_payment_methods_label_len CHECK (((account_label IS NULL) OR (char_length(btrim(account_label)) <= 80))),
    CONSTRAINT chk_provider_payment_methods_provider_name_len CHECK (((char_length(btrim(provider_name)) >= 2) AND (char_length(btrim(provider_name)) <= 160))),
    CONSTRAINT chk_provider_payment_methods_type CHECK ((method_type = ANY (ARRAY['kuraimi'::text, 'yemeni_bank'::text, 'exchange_company'::text, 'local_network'::text])))
);


--
-- Name: provider_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.provider_profiles (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    slug text NOT NULL,
    display_name text NOT NULL,
    headline_ar text,
    headline_en text,
    bio_ar text,
    bio_en text,
    primary_category_id uuid,
    location_id uuid,
    years_of_experience smallint DEFAULT 0 NOT NULL,
    verification_status public.provider_verification_status DEFAULT 'unverified'::public.provider_verification_status NOT NULL,
    verified_at timestamp with time zone,
    is_available boolean DEFAULT true NOT NULL,
    is_published boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    primary_specialization text,
    skills text[] DEFAULT '{}'::text[] NOT NULL,
    experience_summary text,
    city text,
    area text,
    delivery_preference public.provider_delivery_preference DEFAULT 'both'::public.provider_delivery_preference NOT NULL,
    verified_by uuid,
    verification_notes text,
    rejection_reason text,
    identity_verification_status text DEFAULT 'not_submitted'::text NOT NULL,
    identity_verified_at timestamp with time zone,
    identity_submission_id uuid,
    provider_terms_accepted_at timestamp with time zone,
    provider_terms_version text,
    service_creation_restricted boolean DEFAULT false NOT NULL,
    service_publication_restricted boolean DEFAULT false NOT NULL,
    service_restriction_reason text,
    service_restricted_at timestamp with time zone,
    service_restricted_by uuid,
    CONSTRAINT chk_provider_profiles_area_length CHECK (((area IS NULL) OR ((char_length(btrim(area)) >= 2) AND (char_length(btrim(area)) <= 100)))),
    CONSTRAINT chk_provider_profiles_city_length CHECK (((city IS NULL) OR ((char_length(btrim(city)) >= 2) AND (char_length(btrim(city)) <= 80)))),
    CONSTRAINT chk_provider_profiles_display_name CHECK (((char_length(btrim(display_name)) >= 2) AND (char_length(btrim(display_name)) <= 120))),
    CONSTRAINT chk_provider_profiles_experience_range CHECK (((years_of_experience >= 0) AND (years_of_experience <= 70))),
    CONSTRAINT chk_provider_profiles_experience_summary_length CHECK (((experience_summary IS NULL) OR (char_length(btrim(experience_summary)) <= 2000))),
    CONSTRAINT chk_provider_profiles_identity_status CHECK ((identity_verification_status = ANY (ARRAY['not_submitted'::text, 'submitted'::text, 'screening_pending'::text, 'screening_completed'::text, 'under_review'::text, 'resubmission_required'::text, 'approved'::text, 'rejected'::text]))),
    CONSTRAINT chk_provider_profiles_rejection_reason_length CHECK (((rejection_reason IS NULL) OR (char_length(btrim(rejection_reason)) <= 1000))),
    CONSTRAINT chk_provider_profiles_service_restriction_reason CHECK (((service_restriction_reason IS NULL) OR ((char_length(btrim(service_restriction_reason)) >= 5) AND (char_length(btrim(service_restriction_reason)) <= 1000)))),
    CONSTRAINT chk_provider_profiles_skills_limit CHECK ((COALESCE(array_length(skills, 1), 0) <= 25)),
    CONSTRAINT chk_provider_profiles_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT chk_provider_profiles_specialization_length CHECK (((primary_specialization IS NULL) OR ((char_length(btrim(primary_specialization)) >= 2) AND (char_length(btrim(primary_specialization)) <= 120)))),
    CONSTRAINT chk_provider_profiles_terms_pair CHECK ((((provider_terms_accepted_at IS NULL) AND (provider_terms_version IS NULL)) OR ((provider_terms_accepted_at IS NOT NULL) AND (provider_terms_version IS NOT NULL) AND ((char_length(btrim(provider_terms_version)) >= 3) AND (char_length(btrim(provider_terms_version)) <= 40))))),
    CONSTRAINT chk_provider_profiles_verification_notes_length CHECK (((verification_notes IS NULL) OR (char_length(btrim(verification_notes)) <= 2000))),
    CONSTRAINT chk_provider_profiles_verified_timestamp CHECK ((((verification_status = 'verified'::public.provider_verification_status) AND (verified_at IS NOT NULL)) OR ((verification_status <> 'verified'::public.provider_verification_status) AND (verified_at IS NULL))))
);


--
-- Name: public_profiles; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.public_profiles WITH (security_invoker='true') AS
 SELECT id,
    full_name,
    avatar_url,
    location_id,
    created_at,
    bio,
    city,
    area
   FROM app_private.list_public_profiles() list_public_profiles(id, full_name, avatar_url, location_id, created_at, bio, city, area);


--
-- Name: public_qualifications; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.public_qualifications WITH (security_invoker='true') AS
 SELECT id,
    provider_id,
    title,
    institution_name,
    credential_type,
    issue_year,
    has_supporting_document,
    verification_status,
    verified_at,
    created_at
   FROM app_private.list_public_qualifications() list_public_qualifications(id, provider_id, title, institution_name, credential_type, issue_year, has_supporting_document, verification_status, verified_at, created_at);


--
-- Name: qualifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.qualifications (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id uuid NOT NULL,
    verified_by uuid,
    title text NOT NULL,
    institution_name text NOT NULL,
    credential_type public.qualification_type DEFAULT 'certificate'::public.qualification_type NOT NULL,
    issue_year smallint,
    document_storage_path text,
    document_file_name text,
    verification_status public.qualification_verification_status DEFAULT 'pending'::public.qualification_verification_status NOT NULL,
    verified_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    rejection_reason text,
    CONSTRAINT chk_qualifications_institution_length CHECK (((char_length(btrim(institution_name)) >= 2) AND (char_length(btrim(institution_name)) <= 160))),
    CONSTRAINT chk_qualifications_issue_year CHECK (((issue_year IS NULL) OR ((issue_year >= 1950) AND (issue_year <= 2100)))),
    CONSTRAINT chk_qualifications_rejection_reason_length CHECK (((rejection_reason IS NULL) OR (char_length(btrim(rejection_reason)) <= 1000))),
    CONSTRAINT chk_qualifications_title_length CHECK (((char_length(btrim(title)) >= 2) AND (char_length(btrim(title)) <= 160)))
);


--
-- Name: request_chat_read_states; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_chat_read_states (
    request_id uuid NOT NULL,
    user_id uuid NOT NULL,
    last_read_message_id uuid,
    last_read_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL
);


--
-- Name: request_deadline_extensions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_deadline_extensions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    stage_type text NOT NULL,
    requested_by uuid NOT NULL,
    requested_by_role text NOT NULL,
    previous_deadline_at timestamp with time zone NOT NULL,
    proposed_deadline_at timestamp with time zone NOT NULL,
    extension_hours integer NOT NULL,
    reason text NOT NULL,
    status text DEFAULT 'pending_approval'::text NOT NULL,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    review_note text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_request_deadline_extensions_future CHECK ((proposed_deadline_at > previous_deadline_at)),
    CONSTRAINT chk_request_deadline_extensions_hours CHECK (((extension_hours >= 1) AND (extension_hours <= 720))),
    CONSTRAINT chk_request_deadline_extensions_reason_len CHECK (((char_length(btrim(reason)) >= 5) AND (char_length(btrim(reason)) <= 1000))),
    CONSTRAINT chk_request_deadline_extensions_review_note_len CHECK (((review_note IS NULL) OR (char_length(btrim(review_note)) <= 1000))),
    CONSTRAINT chk_request_deadline_extensions_role CHECK ((requested_by_role = ANY (ARRAY['customer'::text, 'provider'::text]))),
    CONSTRAINT chk_request_deadline_extensions_stage_type CHECK ((stage_type = ANY (ARRAY['customer_payment'::text, 'service_execution'::text, 'delivery_review'::text, 'revision_delivery'::text]))),
    CONSTRAINT chk_request_deadline_extensions_status CHECK ((status = ANY (ARRAY['pending_approval'::text, 'approved'::text, 'rejected'::text, 'cancelled'::text, 'expired'::text])))
);


--
-- Name: request_deadline_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_deadline_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    dispute_id uuid,
    stage_type text NOT NULL,
    reminder_kind text NOT NULL,
    deadline_snapshot_at timestamp with time zone NOT NULL,
    recipient_id uuid NOT NULL,
    notification_id uuid,
    sent_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_request_deadline_reminders_kind CHECK ((reminder_kind = ANY (ARRAY['before_deadline'::text, 'overdue_notice'::text, 'dispute_sla_reminder'::text, 'dispute_sla_overdue'::text])))
);


--
-- Name: request_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    submitted_by uuid NOT NULL,
    version_number integer NOT NULL,
    delivery_mode text NOT NULL,
    summary text NOT NULL,
    completion_proof_note text,
    external_links jsonb DEFAULT '[]'::jsonb NOT NULL,
    review_status text DEFAULT 'pending_review'::text NOT NULL,
    customer_feedback text,
    reviewed_by uuid,
    reviewed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_request_deliveries_external_links_array CHECK (((jsonb_typeof(external_links) = 'array'::text) AND (jsonb_array_length(external_links) <= 5))),
    CONSTRAINT chk_request_deliveries_feedback_len CHECK (((customer_feedback IS NULL) OR ((char_length(btrim(customer_feedback)) >= 5) AND (char_length(btrim(customer_feedback)) <= 2000)))),
    CONSTRAINT chk_request_deliveries_mode CHECK ((delivery_mode = ANY (ARRAY['digital_files'::text, 'external_links'::text, 'in_person_proof'::text, 'mixed'::text]))),
    CONSTRAINT chk_request_deliveries_proof_note_len CHECK (((completion_proof_note IS NULL) OR ((char_length(btrim(completion_proof_note)) >= 5) AND (char_length(btrim(completion_proof_note)) <= 2000)))),
    CONSTRAINT chk_request_deliveries_review_consistency CHECK ((((review_status = 'pending_review'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL) AND (customer_feedback IS NULL)) OR ((review_status = 'accepted'::text) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL)) OR ((review_status = 'revision_requested'::text) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL) AND (customer_feedback IS NOT NULL)))),
    CONSTRAINT chk_request_deliveries_review_status CHECK ((review_status = ANY (ARRAY['pending_review'::text, 'revision_requested'::text, 'accepted'::text]))),
    CONSTRAINT chk_request_deliveries_summary_len CHECK (((char_length(btrim(summary)) >= 10) AND (char_length(btrim(summary)) <= 4000))),
    CONSTRAINT chk_request_deliveries_version_positive CHECK ((version_number >= 1))
);


--
-- Name: request_delivery_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_delivery_files (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    delivery_id uuid NOT NULL,
    request_id uuid NOT NULL,
    uploaded_by uuid NOT NULL,
    storage_path text NOT NULL,
    file_name text NOT NULL,
    mime_type text NOT NULL,
    file_size integer NOT NULL,
    sha256_hex text,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_request_delivery_files_file_name_len CHECK (((char_length(btrim(file_name)) >= 1) AND (char_length(btrim(file_name)) <= 180))),
    CONSTRAINT chk_request_delivery_files_file_size CHECK (((file_size > 0) AND (file_size <= 10485760))),
    CONSTRAINT chk_request_delivery_files_mime_type CHECK ((mime_type = ANY (ARRAY['image/jpeg'::text, 'image/png'::text, 'image/webp'::text, 'application/pdf'::text, 'application/zip'::text, 'text/plain'::text, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'::text, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'::text, 'application/vnd.openxmlformats-officedocument.presentationml.presentation'::text]))),
    CONSTRAINT chk_request_delivery_files_sha256 CHECK (((sha256_hex IS NULL) OR (sha256_hex ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT chk_request_delivery_files_storage_path_len CHECK (((char_length(btrim(storage_path)) >= 5) AND (char_length(btrim(storage_path)) <= 400)))
);


--
-- Name: request_disputes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_disputes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    opened_by uuid NOT NULL,
    opened_by_role text NOT NULL,
    reason_category text NOT NULL,
    summary text NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    preserve_evidence_hold boolean DEFAULT true NOT NULL,
    assigned_admin_id uuid,
    resolution_outcome text,
    resolution_note text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    admin_handling_deadline_at timestamp with time zone,
    admin_handling_overdue_at timestamp with time zone,
    deadline_policy_version integer DEFAULT 1 NOT NULL,
    case_number text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    findings_summary text,
    participant_visible_reason text,
    appeal_eligible_until timestamp with time zone,
    appealed_at timestamp with time zone,
    appeal_reason text,
    appeal_requested_by uuid,
    appeal_status text DEFAULT 'none'::text NOT NULL,
    appeal_reviewer_id uuid,
    appeal_decision_note text,
    appeal_decided_at timestamp with time zone,
    retention_release_at timestamp with time zone,
    CONSTRAINT chk_request_disputes_appeal_status CHECK ((appeal_status = ANY (ARRAY['none'::text, 'pending'::text, 'upheld'::text, 'overturned'::text]))),
    CONSTRAINT chk_request_disputes_opened_by_role CHECK ((opened_by_role = ANY (ARRAY['customer'::text, 'provider'::text]))),
    CONSTRAINT chk_request_disputes_priority CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
    CONSTRAINT chk_request_disputes_reason_category CHECK ((reason_category = ANY (ARRAY['non_delivery'::text, 'incomplete_delivery'::text, 'delivery_mismatch'::text, 'delivery_quality'::text, 'payment_not_received'::text, 'payment_evidence_disagreement'::text, 'payment_disagreement'::text, 'unjustified_delay'::text, 'unresponsive_party'::text, 'unauthorized_cancellation'::text, 'fraud_or_impersonation'::text, 'abusive_conduct'::text, 'other'::text]))),
    CONSTRAINT chk_request_disputes_resolution_consistency CHECK ((((status = ANY (ARRAY['submitted'::text, 'open'::text, 'awaiting_response'::text, 'under_review'::text, 'awaiting_evidence'::text])) AND (resolved_by IS NULL) AND (resolved_at IS NULL) AND (preserve_evidence_hold = true)) OR ((status = ANY (ARRAY['resolved'::text, 'resolved_resume'::text, 'resolved_cancelled'::text, 'resolved_completed'::text, 'dismissed'::text, 'appealed'::text])) AND (resolution_outcome IS NOT NULL) AND (resolution_note IS NOT NULL) AND (resolved_by IS NOT NULL) AND (resolved_at IS NOT NULL)))),
    CONSTRAINT chk_request_disputes_resolution_note_len CHECK (((resolution_note IS NULL) OR ((char_length(btrim(resolution_note)) >= 10) AND (char_length(btrim(resolution_note)) <= 2000)))),
    CONSTRAINT chk_request_disputes_resolution_outcome CHECK (((resolution_outcome IS NULL) OR (resolution_outcome = ANY (ARRAY['request_additional_evidence'::text, 'return_for_revision'::text, 'dismiss_dispute'::text, 'restore_transaction'::text, 'resume_normal_workflow'::text, 'admin_cancel_order'::text, 'record_confirmed_settlement'::text, 'refer_trust_safety'::text, 'exceptional_complete_order'::text])))),
    CONSTRAINT chk_request_disputes_status CHECK ((status = ANY (ARRAY['submitted'::text, 'open'::text, 'awaiting_response'::text, 'under_review'::text, 'awaiting_evidence'::text, 'resolved'::text, 'resolved_resume'::text, 'resolved_cancelled'::text, 'resolved_completed'::text, 'dismissed'::text, 'appealed'::text]))),
    CONSTRAINT chk_request_disputes_summary_len CHECK (((char_length(btrim(summary)) >= 10) AND (char_length(btrim(summary)) <= 2000)))
);


--
-- Name: request_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_messages (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    sender_id uuid NOT NULL,
    body text NOT NULL,
    client_message_id uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_request_messages_body_valid CHECK ((((char_length(body) >= 1) AND (char_length(body) <= 2000)) AND (char_length(btrim(body)) >= 1)))
);


--
-- Name: request_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.request_status_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    request_id uuid NOT NULL,
    previous_status text,
    new_status text NOT NULL,
    changed_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    actor_type text DEFAULT 'customer'::text NOT NULL,
    reason_code text,
    reason text,
    metadata jsonb,
    CONSTRAINT chk_request_status_history_actor_consistency CHECK ((((actor_type = 'system'::text) AND (changed_by IS NULL)) OR ((actor_type <> 'system'::text) AND (changed_by IS NOT NULL)))),
    CONSTRAINT chk_request_status_history_actor_type CHECK ((actor_type = ANY (ARRAY['customer'::text, 'provider'::text, 'admin'::text, 'system'::text]))),
    CONSTRAINT chk_request_status_history_new_status CHECK ((new_status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT chk_request_status_history_previous_status CHECK (((previous_status IS NULL) OR (previous_status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text, 'completed'::text, 'cancelled'::text])))),
    CONSTRAINT chk_request_status_history_reason_code CHECK (((reason_code IS NULL) OR (reason_code = ANY (ARRAY['auto_cancelled_unaccepted'::text, 'admin_force_cancelled'::text, 'delivery_submitted'::text, 'revision_requested'::text, 'customer_confirmed_delivery'::text, 'dispute_resolved_cancelled'::text, 'dispute_resolved_completed'::text])))),
    CONSTRAINT chk_request_status_history_reason_length CHECK (((reason IS NULL) OR (char_length(btrim(reason)) <= 2000)))
);


--
-- Name: reviews; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.reviews (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    service_request_id uuid NOT NULL,
    rating smallint NOT NULL,
    comment text NOT NULL,
    is_visible boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    moderated_by uuid,
    moderated_at timestamp with time zone,
    moderation_reason text,
    CONSTRAINT chk_reviews_comment_length CHECK (((char_length(btrim(comment)) >= 5) AND (char_length(btrim(comment)) <= 2000))),
    CONSTRAINT chk_reviews_moderation_reason_length CHECK (((moderation_reason IS NULL) OR (char_length(btrim(moderation_reason)) <= 500))),
    CONSTRAINT chk_reviews_rating CHECK (((rating >= 1) AND (rating <= 5)))
);


--
-- Name: safety_report_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.safety_report_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    report_id uuid NOT NULL,
    actor_id uuid,
    actor_role text NOT NULL,
    event_type text NOT NULL,
    visibility text DEFAULT 'admins_only'::text NOT NULL,
    body text NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_safety_report_events_internal_strict CHECK (((event_type <> 'internal_note'::text) OR (visibility = 'admins_only'::text))),
    CONSTRAINT chk_safety_report_events_role CHECK ((actor_role = ANY (ARRAY['reporter'::text, 'admin'::text, 'system'::text]))),
    CONSTRAINT chk_safety_report_events_type CHECK ((event_type = ANY (ARRAY['submitted'::text, 'internal_note'::text, 'status_change'::text, 'decision'::text]))),
    CONSTRAINT chk_safety_report_events_visibility CHECK ((visibility = ANY (ARRAY['reporter_and_admins'::text, 'admins_only'::text])))
);


--
-- Name: safety_report_number_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.safety_report_number_seq
    START WITH 100001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: safety_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.safety_reports (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_number text NOT NULL,
    reporter_id uuid NOT NULL,
    target_type text NOT NULL,
    target_provider_id uuid,
    target_service_id uuid,
    target_user_id uuid,
    category text NOT NULL,
    description text NOT NULL,
    status text DEFAULT 'submitted'::text NOT NULL,
    priority text DEFAULT 'normal'::text NOT NULL,
    assigned_admin_id uuid,
    findings_summary text,
    resolution_action text,
    participant_visible_reason text,
    resolved_by uuid,
    resolved_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_safety_reports_category CHECK ((category = ANY (ARRAY['fraud_or_impersonation'::text, 'harassment'::text, 'misleading_service'::text, 'prohibited_conduct'::text, 'spam_or_abuse'::text, 'other'::text]))),
    CONSTRAINT chk_safety_reports_description_len CHECK (((char_length(btrim(description)) >= 15) AND (char_length(btrim(description)) <= 2000))),
    CONSTRAINT chk_safety_reports_priority CHECK ((priority = ANY (ARRAY['low'::text, 'normal'::text, 'high'::text, 'urgent'::text]))),
    CONSTRAINT chk_safety_reports_resolution_action CHECK (((resolution_action IS NULL) OR (resolution_action = ANY (ARRAY['no_violation_found'::text, 'warning_recorded'::text, 'content_flagged_for_review'::text, 'referred_to_trust_safety'::text, 'dismissed'::text])))),
    CONSTRAINT chk_safety_reports_status CHECK ((status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'awaiting_evidence'::text, 'resolved'::text, 'dismissed'::text]))),
    CONSTRAINT chk_safety_reports_target_type CHECK ((target_type = ANY (ARRAY['provider_profile'::text, 'service'::text, 'user'::text, 'platform_safety'::text])))
);


--
-- Name: service_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.service_requests (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    customer_id uuid NOT NULL,
    provider_id uuid NOT NULL,
    service_id uuid NOT NULL,
    description text NOT NULL,
    location text,
    delivery_type text DEFAULT 'in_person'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    agreed_amount numeric(12,2),
    agreed_currency text DEFAULT 'YER'::text NOT NULL,
    payment_timing text DEFAULT 'agreed_with_provider'::text NOT NULL,
    payment_terms_note text,
    upfront_required_amount numeric(12,2) DEFAULT 0 NOT NULL,
    agreement_status text DEFAULT 'not_set'::text NOT NULL,
    agreement_version integer DEFAULT 0 NOT NULL,
    agreement_proposed_at timestamp with time zone,
    agreement_proposed_by uuid,
    agreement_approved_at timestamp with time zone,
    agreement_approved_by uuid,
    agreement_is_free boolean DEFAULT false NOT NULL,
    completed_at timestamp with time zone,
    completed_by uuid,
    current_delivery_id uuid,
    has_active_dispute boolean DEFAULT false NOT NULL,
    evidence_preservation_hold boolean DEFAULT false NOT NULL,
    active_dispute_id uuid,
    agreed_execution_duration_hours integer,
    current_stage_type text,
    stage_started_at timestamp with time zone,
    stage_deadline_at timestamp with time zone,
    original_stage_deadline_at timestamp with time zone,
    deadline_paused_at timestamp with time zone,
    deadline_remaining_seconds integer,
    deadline_overdue_at timestamp with time zone,
    deadline_policy_version integer DEFAULT 1 NOT NULL,
    deadline_extensions_used integer DEFAULT 0 NOT NULL,
    provider_attributable_failure boolean DEFAULT false NOT NULL,
    exclude_from_trust_metrics boolean DEFAULT false NOT NULL,
    CONSTRAINT chk_service_requests_agreed_amount CHECK (((agreed_amount IS NULL) OR ((agreement_is_free = true) AND (payment_timing = 'free_service'::text) AND (agreed_amount = (0)::numeric)) OR ((agreement_is_free = false) AND (agreed_amount > (0)::numeric) AND (agreed_amount <= (999999999)::numeric)))),
    CONSTRAINT chk_service_requests_agreed_currency CHECK ((agreed_currency = ANY (ARRAY['YER'::text, 'SAR'::text, 'USD'::text]))),
    CONSTRAINT chk_service_requests_agreement_approval_consistency CHECK (((agreement_status <> 'approved'::text) OR ((agreement_approved_at IS NOT NULL) AND (agreement_approved_by IS NOT NULL) AND (agreement_version >= 1)))),
    CONSTRAINT chk_service_requests_agreement_status CHECK ((agreement_status = ANY (ARRAY['not_set'::text, 'proposed'::text, 'approved'::text]))),
    CONSTRAINT chk_service_requests_agreement_version CHECK ((agreement_version >= 0)),
    CONSTRAINT chk_service_requests_current_stage_type CHECK (((current_stage_type IS NULL) OR (current_stage_type = ANY (ARRAY['provider_response'::text, 'customer_payment'::text, 'provider_payment_review'::text, 'service_execution'::text, 'delivery_review'::text, 'revision_delivery'::text])))),
    CONSTRAINT chk_service_requests_deadline_extensions_nonneg CHECK ((deadline_extensions_used >= 0)),
    CONSTRAINT chk_service_requests_deadline_remaining_nonneg CHECK (((deadline_remaining_seconds IS NULL) OR (deadline_remaining_seconds >= 0))),
    CONSTRAINT chk_service_requests_delivery_type CHECK ((delivery_type = ANY (ARRAY['in_person'::text, 'remote'::text, 'both'::text]))),
    CONSTRAINT chk_service_requests_description_length CHECK (((char_length(btrim(description)) >= 10) AND (char_length(btrim(description)) <= 3000))),
    CONSTRAINT chk_service_requests_execution_duration_hours CHECK (((agreed_execution_duration_hours IS NULL) OR ((agreed_execution_duration_hours >= 1) AND (agreed_execution_duration_hours <= 4320)))),
    CONSTRAINT chk_service_requests_location_length CHECK (((location IS NULL) OR ((char_length(btrim(location)) >= 2) AND (char_length(btrim(location)) <= 250)))),
    CONSTRAINT chk_service_requests_payment_terms_note_len CHECK (((payment_terms_note IS NULL) OR (char_length(btrim(payment_terms_note)) <= 600))),
    CONSTRAINT chk_service_requests_payment_timing CHECK ((payment_timing = ANY (ARRAY['agreed_with_provider'::text, 'upfront_full'::text, 'partial_deposit'::text, 'upon_completion'::text, 'free_service'::text, 'not_required_yet'::text]))),
    CONSTRAINT chk_service_requests_status CHECK ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'rejected'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text, 'completed'::text, 'cancelled'::text]))),
    CONSTRAINT chk_service_requests_upfront_required_amount CHECK (((upfront_required_amount >= (0)::numeric) AND (upfront_required_amount <= (999999999)::numeric) AND ((agreed_amount IS NULL) OR (upfront_required_amount <= agreed_amount))))
);


--
-- Name: services; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.services (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    provider_id uuid NOT NULL,
    category_id uuid NOT NULL,
    subcategory_id uuid,
    location_id uuid,
    slug text NOT NULL,
    title_ar text NOT NULL,
    title_en text,
    description_ar text NOT NULL,
    description_en text,
    pricing_model public.service_pricing_model DEFAULT 'fixed'::public.service_pricing_model NOT NULL,
    price_amount numeric(12,2),
    currency_code character(3) DEFAULT 'YER'::bpchar NOT NULL,
    delivery_mode public.service_delivery_mode DEFAULT 'onsite'::public.service_delivery_mode NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    status public.service_publication_status DEFAULT 'draft'::public.service_publication_status NOT NULL,
    pricing_unit text,
    delivery_type public.provider_delivery_preference DEFAULT 'both'::public.provider_delivery_preference NOT NULL,
    city text,
    area text,
    cover_image_url text,
    CONSTRAINT chk_services_area_length CHECK (((area IS NULL) OR ((char_length(btrim(area)) >= 2) AND (char_length(btrim(area)) <= 100)))),
    CONSTRAINT chk_services_city_length CHECK (((city IS NULL) OR ((char_length(btrim(city)) >= 2) AND (char_length(btrim(city)) <= 80)))),
    CONSTRAINT chk_services_currency_code CHECK ((currency_code ~ '^[A-Z]{3}$'::text)),
    CONSTRAINT chk_services_description_ar_length CHECK ((char_length(btrim(description_ar)) >= 10)),
    CONSTRAINT chk_services_pricing_consistency CHECK ((((pricing_model = 'custom_quote'::public.service_pricing_model) AND ((price_amount IS NULL) OR (price_amount >= (0)::numeric))) OR ((pricing_model = ANY (ARRAY['fixed'::public.service_pricing_model, 'hourly'::public.service_pricing_model, 'starting_at'::public.service_pricing_model])) AND (price_amount IS NOT NULL) AND (price_amount >= (0)::numeric)))),
    CONSTRAINT chk_services_pricing_unit_length CHECK (((pricing_unit IS NULL) OR ((char_length(btrim(pricing_unit)) >= 1) AND (char_length(btrim(pricing_unit)) <= 60)))),
    CONSTRAINT chk_services_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT chk_services_title_ar_length CHECK (((char_length(btrim(title_ar)) >= 3) AND (char_length(btrim(title_ar)) <= 160))),
    CONSTRAINT chk_services_title_en_length CHECK (((title_en IS NULL) OR ((char_length(btrim(title_en)) >= 3) AND (char_length(btrim(title_en)) <= 160))))
);


--
-- Name: subcategories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.subcategories (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    category_id uuid NOT NULL,
    slug text NOT NULL,
    name_ar text NOT NULL,
    name_en text NOT NULL,
    description_ar text,
    description_en text,
    sort_order integer DEFAULT 0 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    icon_name text,
    CONSTRAINT chk_subcategories_name_ar_nonempty CHECK ((char_length(btrim(name_ar)) >= 2)),
    CONSTRAINT chk_subcategories_name_en_nonempty CHECK ((char_length(btrim(name_en)) >= 2)),
    CONSTRAINT chk_subcategories_slug_format CHECK ((slug ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text))
);


--
-- Name: system_announcements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_announcements (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    title_ar text NOT NULL,
    body_ar text NOT NULL,
    title_en text NOT NULL,
    body_en text NOT NULL,
    audience text NOT NULL,
    target_user_id uuid,
    idempotency_key text,
    recipient_count integer DEFAULT 0 NOT NULL,
    created_by uuid NOT NULL,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_system_announcements_audience CHECK ((audience = ANY (ARRAY['all'::text, 'providers'::text, 'specific_user'::text]))),
    CONSTRAINT chk_system_announcements_body_ar_len CHECK (((char_length(btrim(body_ar)) >= 1) AND (char_length(btrim(body_ar)) <= 1000))),
    CONSTRAINT chk_system_announcements_body_en_len CHECK (((char_length(btrim(body_en)) >= 1) AND (char_length(btrim(body_en)) <= 1000))),
    CONSTRAINT chk_system_announcements_recipient_count CHECK ((recipient_count >= 0)),
    CONSTRAINT chk_system_announcements_target_consistency CHECK ((((audience = 'specific_user'::text) AND (target_user_id IS NOT NULL)) OR ((audience <> 'specific_user'::text) AND (target_user_id IS NULL)))),
    CONSTRAINT chk_system_announcements_title_ar_len CHECK (((char_length(btrim(title_ar)) >= 1) AND (char_length(btrim(title_ar)) <= 250))),
    CONSTRAINT chk_system_announcements_title_en_len CHECK (((char_length(btrim(title_en)) >= 1) AND (char_length(btrim(title_en)) <= 250)))
);


--
-- Name: trust_violation_code_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trust_violation_code_seq
    START WITH 100001
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trust_violation_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trust_violation_ledger (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    case_code text NOT NULL,
    subject_user_id uuid NOT NULL,
    role_context text NOT NULL,
    entry_kind text DEFAULT 'violation'::text NOT NULL,
    reverses_entry_id uuid,
    violation_category text NOT NULL,
    related_dispute_id uuid,
    related_safety_report_id uuid,
    related_request_id uuid,
    incident_key text,
    severity text NOT NULL,
    points integer NOT NULL,
    policy_version integer DEFAULT 1 NOT NULL,
    evidence_reference text NOT NULL,
    findings_summary text NOT NULL,
    participant_visible_reason text NOT NULL,
    decision_maker_id uuid NOT NULL,
    approval_status text DEFAULT 'approved'::text NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    effective_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    expires_at timestamp with time zone,
    appeal_status text DEFAULT 'none'::text NOT NULL,
    appeal_eligible_until timestamp with time zone,
    appeal_reason text,
    appealed_at timestamp with time zone,
    appeal_reviewer_id uuid,
    appeal_decision_note text,
    appeal_decided_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_trust_ledger_appeal_status CHECK ((appeal_status = ANY (ARRAY['none'::text, 'pending'::text, 'upheld'::text, 'overturned'::text]))),
    CONSTRAINT chk_trust_ledger_approval_status CHECK ((approval_status = ANY (ARRAY['approved'::text, 'pending_approval'::text, 'rejected'::text]))),
    CONSTRAINT chk_trust_ledger_category CHECK ((violation_category = ANY (ARRAY['proven_payment_evidence_fraud'::text, 'proven_delivery_fraud'::text, 'confirmed_harassment_or_abuse'::text, 'confirmed_impersonation'::text, 'confirmed_transaction_manipulation'::text, 'repeated_intentional_non_delivery'::text, 'proven_reporting_or_dispute_abuse'::text]))),
    CONSTRAINT chk_trust_ledger_entry_kind CHECK ((entry_kind = ANY (ARRAY['violation'::text, 'reversal'::text]))),
    CONSTRAINT chk_trust_ledger_no_self_decision CHECK ((decision_maker_id <> subject_user_id)),
    CONSTRAINT chk_trust_ledger_reason_len CHECK (((char_length(btrim(participant_visible_reason)) >= 10) AND (char_length(btrim(participant_visible_reason)) <= 2000))),
    CONSTRAINT chk_trust_ledger_reversal_consistency CHECK ((((entry_kind = 'violation'::text) AND (reverses_entry_id IS NULL) AND (points > 0) AND (points <= 100)) OR ((entry_kind = 'reversal'::text) AND (reverses_entry_id IS NOT NULL) AND (points < 0) AND (points >= '-100'::integer)))),
    CONSTRAINT chk_trust_ledger_role_context CHECK ((role_context = ANY (ARRAY['customer'::text, 'provider'::text, 'both'::text]))),
    CONSTRAINT chk_trust_ledger_severity CHECK ((severity = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text, 'critical'::text])))
);


--
-- Name: user_trust_restrictions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_trust_restrictions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    restriction_type text NOT NULL,
    role_scope text DEFAULT 'both'::text NOT NULL,
    source text DEFAULT 'progressive_engine'::text NOT NULL,
    source_points_snapshot integer DEFAULT 0 NOT NULL,
    reason_visible text NOT NULL,
    internal_reason text,
    is_active boolean DEFAULT true NOT NULL,
    starts_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    expires_at timestamp with time zone,
    lifted_at timestamp with time zone,
    lifted_by uuid,
    lift_reason text,
    created_by uuid,
    created_at timestamp with time zone DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT chk_user_trust_restrictions_role_scope CHECK ((role_scope = ANY (ARRAY['customer'::text, 'provider'::text, 'both'::text]))),
    CONSTRAINT chk_user_trust_restrictions_source CHECK ((source = ANY (ARRAY['progressive_engine'::text, 'manual_admin'::text]))),
    CONSTRAINT chk_user_trust_restrictions_type CHECK ((restriction_type = ANY (ARRAY['formal_warning'::text, 'restrict_new_requests'::text, 'restrict_accept_orders'::text, 'restrict_create_services'::text, 'restrict_publish_services'::text, 'restrict_new_transactions'::text, 'restrict_messaging'::text, 'temporary_suspension'::text, 'elevated_review_hold'::text])))
);


--
-- Name: admin_activity_logs admin_activity_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_activity_logs
    ADD CONSTRAINT admin_activity_logs_pkey PRIMARY KEY (id);


--
-- Name: admin_audit_logs admin_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_logs
    ADD CONSTRAINT admin_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: admin_roles admin_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_roles
    ADD CONSTRAINT admin_roles_pkey PRIMARY KEY (id);


--
-- Name: ai_usage_logs ai_usage_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_logs
    ADD CONSTRAINT ai_usage_logs_pkey PRIMARY KEY (id);


--
-- Name: categories categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT categories_pkey PRIMARY KEY (id);


--
-- Name: dispute_case_entries dispute_case_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_entries
    ADD CONSTRAINT dispute_case_entries_pkey PRIMARY KEY (id);


--
-- Name: dispute_case_evidence dispute_case_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_evidence
    ADD CONSTRAINT dispute_case_evidence_pkey PRIMARY KEY (id);


--
-- Name: dispute_case_evidence dispute_case_evidence_storage_path_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_evidence
    ADD CONSTRAINT dispute_case_evidence_storage_path_key UNIQUE (storage_path);


--
-- Name: email_otp_challenges email_otp_challenges_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.email_otp_challenges
    ADD CONSTRAINT email_otp_challenges_pkey PRIMARY KEY (id);


--
-- Name: locations locations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT locations_pkey PRIMARY KEY (id);


--
-- Name: notifications notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT notifications_pkey PRIMARY KEY (id);


--
-- Name: payment_receipt_audit_logs payment_receipt_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipt_audit_logs
    ADD CONSTRAINT payment_receipt_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: payment_receipts payment_receipts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT payment_receipts_pkey PRIMARY KEY (id);


--
-- Name: platform_setting_audit_logs platform_setting_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_setting_audit_logs
    ADD CONSTRAINT platform_setting_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: platform_settings platform_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT platform_settings_pkey PRIMARY KEY (key);


--
-- Name: portfolio_items portfolio_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.portfolio_items
    ADD CONSTRAINT portfolio_items_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: provider_favorites provider_favorites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_favorites
    ADD CONSTRAINT provider_favorites_pkey PRIMARY KEY (user_id, provider_id);


--
-- Name: provider_identity_audit_logs provider_identity_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_audit_logs
    ADD CONSTRAINT provider_identity_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: provider_identity_documents provider_identity_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT provider_identity_documents_pkey PRIMARY KEY (id);


--
-- Name: provider_identity_screening_jobs provider_identity_screening_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_screening_jobs
    ADD CONSTRAINT provider_identity_screening_jobs_pkey PRIMARY KEY (id);


--
-- Name: provider_identity_submissions provider_identity_submissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT provider_identity_submissions_pkey PRIMARY KEY (id);


--
-- Name: provider_payment_methods provider_payment_methods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_payment_methods
    ADD CONSTRAINT provider_payment_methods_pkey PRIMARY KEY (id);


--
-- Name: provider_profiles provider_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT provider_profiles_pkey PRIMARY KEY (id);


--
-- Name: qualifications qualifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.qualifications
    ADD CONSTRAINT qualifications_pkey PRIMARY KEY (id);


--
-- Name: request_chat_read_states request_chat_read_states_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_chat_read_states
    ADD CONSTRAINT request_chat_read_states_pkey PRIMARY KEY (request_id, user_id);


--
-- Name: request_deadline_extensions request_deadline_extensions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_extensions
    ADD CONSTRAINT request_deadline_extensions_pkey PRIMARY KEY (id);


--
-- Name: request_deadline_reminders request_deadline_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_reminders
    ADD CONSTRAINT request_deadline_reminders_pkey PRIMARY KEY (id);


--
-- Name: request_deliveries request_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT request_deliveries_pkey PRIMARY KEY (id);


--
-- Name: request_delivery_files request_delivery_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_delivery_files
    ADD CONSTRAINT request_delivery_files_pkey PRIMARY KEY (id);


--
-- Name: request_disputes request_disputes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT request_disputes_pkey PRIMARY KEY (id);


--
-- Name: request_messages request_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_messages
    ADD CONSTRAINT request_messages_pkey PRIMARY KEY (id);


--
-- Name: request_status_history request_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_status_history
    ADD CONSTRAINT request_status_history_pkey PRIMARY KEY (id);


--
-- Name: reviews reviews_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT reviews_pkey PRIMARY KEY (id);


--
-- Name: safety_report_events safety_report_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_report_events
    ADD CONSTRAINT safety_report_events_pkey PRIMARY KEY (id);


--
-- Name: safety_reports safety_reports_case_number_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_case_number_key UNIQUE (case_number);


--
-- Name: safety_reports safety_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_pkey PRIMARY KEY (id);


--
-- Name: service_requests service_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT service_requests_pkey PRIMARY KEY (id);


--
-- Name: services services_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT services_pkey PRIMARY KEY (id);


--
-- Name: subcategories subcategories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT subcategories_pkey PRIMARY KEY (id);


--
-- Name: system_announcements system_announcements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_announcements
    ADD CONSTRAINT system_announcements_pkey PRIMARY KEY (id);


--
-- Name: trust_violation_ledger trust_violation_ledger_case_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_case_code_key UNIQUE (case_code);


--
-- Name: trust_violation_ledger trust_violation_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_pkey PRIMARY KEY (id);


--
-- Name: admin_roles uq_admin_roles_user_id; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_roles
    ADD CONSTRAINT uq_admin_roles_user_id UNIQUE (user_id);


--
-- Name: categories uq_categories_name_ar; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT uq_categories_name_ar UNIQUE (name_ar);


--
-- Name: categories uq_categories_name_en; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT uq_categories_name_en UNIQUE (name_en);


--
-- Name: categories uq_categories_slug; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.categories
    ADD CONSTRAINT uq_categories_slug UNIQUE (slug);


--
-- Name: provider_identity_documents uq_identity_documents_storage_path; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT uq_identity_documents_storage_path UNIQUE (storage_path);


--
-- Name: provider_identity_documents uq_identity_documents_submission_side; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT uq_identity_documents_submission_side UNIQUE (submission_id, document_side);


--
-- Name: provider_identity_screening_jobs uq_identity_jobs_idempotency_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_screening_jobs
    ADD CONSTRAINT uq_identity_jobs_idempotency_key UNIQUE (idempotency_key);


--
-- Name: provider_identity_submissions uq_identity_submissions_provider_version; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT uq_identity_submissions_provider_version UNIQUE (provider_id, submission_version);


--
-- Name: locations uq_locations_slug; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT uq_locations_slug UNIQUE (slug);


--
-- Name: provider_profiles uq_provider_profiles_slug; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT uq_provider_profiles_slug UNIQUE (slug);


--
-- Name: provider_profiles uq_provider_profiles_user_id; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT uq_provider_profiles_user_id UNIQUE (user_id);


--
-- Name: request_deliveries uq_request_deliveries_request_version; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT uq_request_deliveries_request_version UNIQUE (request_id, version_number);


--
-- Name: request_delivery_files uq_request_delivery_files_storage_path; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_delivery_files
    ADD CONSTRAINT uq_request_delivery_files_storage_path UNIQUE (storage_path);


--
-- Name: reviews uq_reviews_service_request_id; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT uq_reviews_service_request_id UNIQUE (service_request_id);


--
-- Name: services uq_services_slug; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT uq_services_slug UNIQUE (slug);


--
-- Name: subcategories uq_subcategories_category_name_ar; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT uq_subcategories_category_name_ar UNIQUE (category_id, name_ar);


--
-- Name: subcategories uq_subcategories_category_name_en; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT uq_subcategories_category_name_en UNIQUE (category_id, name_en);


--
-- Name: subcategories uq_subcategories_id_category; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT uq_subcategories_id_category UNIQUE (id, category_id);


--
-- Name: subcategories uq_subcategories_slug; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT uq_subcategories_slug UNIQUE (slug);


--
-- Name: system_announcements uq_system_announcements_idempotency; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_announcements
    ADD CONSTRAINT uq_system_announcements_idempotency UNIQUE (idempotency_key);


--
-- Name: user_trust_restrictions user_trust_restrictions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_trust_restrictions
    ADD CONSTRAINT user_trust_restrictions_pkey PRIMARY KEY (id);


--
-- Name: idx_admin_activity_logs_action_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_activity_logs_action_created ON public.admin_activity_logs USING btree (action_type, created_at DESC);


--
-- Name: idx_admin_activity_logs_admin_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_activity_logs_admin_created ON public.admin_activity_logs USING btree (admin_id, created_at DESC);


--
-- Name: idx_admin_activity_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_activity_logs_created_at ON public.admin_activity_logs USING btree (created_at DESC);


--
-- Name: idx_admin_activity_logs_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_activity_logs_entity ON public.admin_activity_logs USING btree (entity_type, entity_id, created_at DESC);


--
-- Name: idx_admin_audit_logs_admin_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_audit_logs_admin_created ON public.admin_audit_logs USING btree (admin_id, created_at DESC);


--
-- Name: idx_admin_audit_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_audit_logs_created_at ON public.admin_audit_logs USING btree (created_at DESC);


--
-- Name: idx_admin_audit_logs_target_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_audit_logs_target_created ON public.admin_audit_logs USING btree (target_user_id, created_at DESC);


--
-- Name: idx_admin_roles_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_roles_active ON public.admin_roles USING btree (is_active) WHERE (is_active = true);


--
-- Name: idx_admin_roles_assigned_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_admin_roles_assigned_by ON public.admin_roles USING btree (assigned_by) WHERE (assigned_by IS NOT NULL);


--
-- Name: idx_ai_usage_logs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_logs_created_at ON public.ai_usage_logs USING btree (created_at DESC);


--
-- Name: idx_ai_usage_logs_daily_cost; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_logs_daily_cost ON public.ai_usage_logs USING btree (created_at DESC) WHERE (estimated_cost_usd > (0)::numeric);


--
-- Name: idx_ai_usage_logs_feature_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_logs_feature_created ON public.ai_usage_logs USING btree (feature, created_at DESC);


--
-- Name: idx_ai_usage_logs_user_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ai_usage_logs_user_created ON public.ai_usage_logs USING btree (user_id, created_at DESC);


--
-- Name: idx_categories_active_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_categories_active_sort ON public.categories USING btree (is_active, sort_order);


--
-- Name: idx_categories_name_ar_norm_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_categories_name_ar_norm_trgm ON public.categories USING gin (app_private.normalize_search_text(name_ar) public.gin_trgm_ops);


--
-- Name: idx_categories_name_en_norm_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_categories_name_en_norm_trgm ON public.categories USING gin (app_private.normalize_search_text(name_en) public.gin_trgm_ops);


--
-- Name: idx_dispute_case_entries_author_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispute_case_entries_author_id ON public.dispute_case_entries USING btree (author_id) WHERE (author_id IS NOT NULL);


--
-- Name: idx_dispute_case_entries_dispute_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispute_case_entries_dispute_created ON public.dispute_case_entries USING btree (dispute_id, created_at);


--
-- Name: idx_dispute_case_evidence_dispute; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispute_case_evidence_dispute ON public.dispute_case_evidence USING btree (dispute_id, created_at DESC);


--
-- Name: idx_dispute_case_evidence_request_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispute_case_evidence_request_id ON public.dispute_case_evidence USING btree (request_id);


--
-- Name: idx_dispute_case_evidence_uploaded_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_dispute_case_evidence_uploaded_by ON public.dispute_case_evidence USING btree (uploaded_by);


--
-- Name: idx_email_otp_challenges_active_expires; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_otp_challenges_active_expires ON public.email_otp_challenges USING btree (expires_at) WHERE (consumed_at IS NULL);


--
-- Name: idx_email_otp_challenges_email_purpose_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_email_otp_challenges_email_purpose_created ON public.email_otp_challenges USING btree (email, purpose, created_at DESC);


--
-- Name: idx_identity_audit_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_audit_provider ON public.provider_identity_audit_logs USING btree (provider_id, created_at DESC);


--
-- Name: idx_identity_audit_submission; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_audit_submission ON public.provider_identity_audit_logs USING btree (submission_id, created_at DESC);


--
-- Name: idx_identity_documents_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_documents_provider ON public.provider_identity_documents USING btree (provider_id);


--
-- Name: idx_identity_documents_submission; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_documents_submission ON public.provider_identity_documents USING btree (submission_id);


--
-- Name: idx_identity_jobs_claim; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_jobs_claim ON public.provider_identity_screening_jobs USING btree (next_run_at) WHERE (status = 'queued'::text);


--
-- Name: idx_identity_jobs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_jobs_created_at ON public.provider_identity_screening_jobs USING btree (created_at DESC);


--
-- Name: idx_identity_jobs_processing_lock; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_jobs_processing_lock ON public.provider_identity_screening_jobs USING btree (locked_at) WHERE (status = 'processing'::text);


--
-- Name: idx_identity_jobs_submission; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_jobs_submission ON public.provider_identity_screening_jobs USING btree (submission_id, created_at DESC);


--
-- Name: idx_identity_submissions_assigned_reviewer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_submissions_assigned_reviewer ON public.provider_identity_submissions USING btree (assigned_reviewer_id) WHERE (assigned_reviewer_id IS NOT NULL);


--
-- Name: idx_identity_submissions_provider_version; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_submissions_provider_version ON public.provider_identity_submissions USING btree (provider_id, submission_version DESC);


--
-- Name: idx_identity_submissions_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_submissions_queue ON public.provider_identity_submissions USING btree (status, review_queue, submitted_at DESC);


--
-- Name: idx_identity_submissions_retention; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_submissions_retention ON public.provider_identity_submissions USING btree (retention_delete_after) WHERE ((documents_purged_at IS NULL) AND (legal_hold = false) AND (retention_delete_after IS NOT NULL));


--
-- Name: idx_identity_submissions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_identity_submissions_user_id ON public.provider_identity_submissions USING btree (user_id);


--
-- Name: idx_locations_level_active_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_locations_level_active_sort ON public.locations USING btree (level, is_active, sort_order);


--
-- Name: idx_locations_parent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_locations_parent_id ON public.locations USING btree (parent_id);


--
-- Name: idx_notifications_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_dedup ON public.notifications USING btree (recipient_id, type, related_entity_id, created_at DESC);


--
-- Name: idx_notifications_recipient_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_recipient_created ON public.notifications USING btree (recipient_id, created_at DESC);


--
-- Name: idx_notifications_recipient_unread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_recipient_unread ON public.notifications USING btree (recipient_id, is_read, created_at DESC);


--
-- Name: idx_notifications_related_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_related_entity ON public.notifications USING btree (related_entity_id) WHERE (related_entity_id IS NOT NULL);


--
-- Name: idx_notifications_system_announcement_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_system_announcement_entity ON public.notifications USING btree (related_entity_id, is_read) WHERE ((type = 'system_announcement'::text) AND (related_entity_id IS NOT NULL));


--
-- Name: idx_notifications_unread_order_chat; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notifications_unread_order_chat ON public.notifications USING btree (recipient_id, related_entity_id, type) WHERE ((is_read = false) AND (type = ANY (ARRAY['order_message_for_customer'::text, 'order_message_for_provider'::text])));


--
-- Name: idx_payment_receipt_audit_actor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipt_audit_actor_id ON public.payment_receipt_audit_logs USING btree (actor_id);


--
-- Name: idx_payment_receipt_audit_receipt_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipt_audit_receipt_id ON public.payment_receipt_audit_logs USING btree (receipt_id, created_at);


--
-- Name: idx_payment_receipt_audit_request_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipt_audit_request_created ON public.payment_receipt_audit_logs USING btree (request_id, created_at);


--
-- Name: idx_payment_receipts_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_customer_id ON public.payment_receipts USING btree (customer_id, created_at DESC);


--
-- Name: idx_payment_receipts_payment_method_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_payment_method_id ON public.payment_receipts USING btree (payment_method_id) WHERE (payment_method_id IS NOT NULL);


--
-- Name: idx_payment_receipts_pending_review_by_request; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_pending_review_by_request ON public.payment_receipts USING btree (request_id, created_at DESC) WHERE (status = 'pending_review'::text);


--
-- Name: idx_payment_receipts_provider_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_provider_status ON public.payment_receipts USING btree (provider_id, status, created_at DESC);


--
-- Name: idx_payment_receipts_request_confirmed_currency; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_request_confirmed_currency ON public.payment_receipts USING btree (request_id, currency_code, agreement_version) WHERE (status = 'confirmed'::text);


--
-- Name: idx_payment_receipts_request_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_request_created ON public.payment_receipts USING btree (request_id, created_at DESC);


--
-- Name: idx_payment_receipts_reviewed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_reviewed_by ON public.payment_receipts USING btree (reviewed_by) WHERE (reviewed_by IS NOT NULL);


--
-- Name: idx_payment_receipts_unique_active_transfer_ref; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_payment_receipts_unique_active_transfer_ref ON public.payment_receipts USING btree (provider_id, lower(btrim(transfer_channel_name)), lower(btrim(transfer_reference)), currency_code) WHERE ((transfer_reference IS NOT NULL) AND (char_length(btrim(transfer_reference)) >= 3) AND (status = ANY (ARRAY['pending_review'::text, 'confirmed'::text])));


--
-- Name: idx_payment_receipts_uploaded_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_payment_receipts_uploaded_by ON public.payment_receipts USING btree (uploaded_by);


--
-- Name: idx_platform_setting_audit_logs_changed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_platform_setting_audit_logs_changed_by ON public.platform_setting_audit_logs USING btree (changed_by);


--
-- Name: idx_platform_setting_audit_logs_key_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_platform_setting_audit_logs_key_created ON public.platform_setting_audit_logs USING btree (setting_key, created_at DESC);


--
-- Name: idx_platform_settings_updated_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_platform_settings_updated_by ON public.platform_settings USING btree (updated_by);


--
-- Name: idx_portfolio_items_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_portfolio_items_created_at ON public.portfolio_items USING btree (created_at DESC);


--
-- Name: idx_portfolio_items_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_portfolio_items_provider_id ON public.portfolio_items USING btree (provider_id);


--
-- Name: idx_portfolio_items_provider_published; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_portfolio_items_provider_published ON public.portfolio_items USING btree (provider_id, is_published);


--
-- Name: idx_profiles_account_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_account_status ON public.profiles USING btree (account_status);


--
-- Name: idx_profiles_email_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_email_lower ON public.profiles USING btree (lower(email));


--
-- Name: idx_profiles_email_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_email_trgm ON public.profiles USING gin (email public.gin_trgm_ops);


--
-- Name: idx_profiles_full_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_full_name_trgm ON public.profiles USING gin (full_name public.gin_trgm_ops);


--
-- Name: idx_profiles_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_is_active ON public.profiles USING btree (is_active);


--
-- Name: idx_profiles_location_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_location_id ON public.profiles USING btree (location_id);


--
-- Name: idx_profiles_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_role ON public.profiles USING btree (role);


--
-- Name: idx_profiles_suspended_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_suspended_by ON public.profiles USING btree (suspended_by) WHERE (suspended_by IS NOT NULL);


--
-- Name: idx_provider_favorites_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_favorites_provider_id ON public.provider_favorites USING btree (provider_id);


--
-- Name: idx_provider_favorites_user_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_favorites_user_created ON public.provider_favorites USING btree (user_id, created_at DESC, provider_id);


--
-- Name: idx_provider_identity_audit_logs_actor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_identity_audit_logs_actor_id ON public.provider_identity_audit_logs USING btree (actor_id) WHERE (actor_id IS NOT NULL);


--
-- Name: idx_provider_identity_documents_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_identity_documents_user_id ON public.provider_identity_documents USING btree (user_id);


--
-- Name: idx_provider_identity_screening_jobs_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_identity_screening_jobs_provider_id ON public.provider_identity_screening_jobs USING btree (provider_id);


--
-- Name: idx_provider_identity_submissions_reviewer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_identity_submissions_reviewer_id ON public.provider_identity_submissions USING btree (reviewer_id) WHERE (reviewer_id IS NOT NULL);


--
-- Name: idx_provider_payment_methods_provider_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_payment_methods_provider_active ON public.provider_payment_methods USING btree (provider_id, is_active, sort_order, created_at);


--
-- Name: idx_provider_payment_methods_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_payment_methods_provider_id ON public.provider_payment_methods USING btree (provider_id);


--
-- Name: idx_provider_profiles_admin_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_admin_queue ON public.provider_profiles USING btree (verification_status, updated_at DESC);


--
-- Name: idx_provider_profiles_display_name_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_display_name_trgm ON public.provider_profiles USING gin (display_name public.gin_trgm_ops);


--
-- Name: idx_provider_profiles_headline_ar_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_headline_ar_trgm ON public.provider_profiles USING gin (headline_ar public.gin_trgm_ops);


--
-- Name: idx_provider_profiles_headline_en_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_headline_en_trgm ON public.provider_profiles USING gin (headline_en public.gin_trgm_ops);


--
-- Name: idx_provider_profiles_identity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_identity_status ON public.provider_profiles USING btree (identity_verification_status) WHERE (identity_verification_status <> 'not_submitted'::text);


--
-- Name: idx_provider_profiles_identity_submission_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_identity_submission_id ON public.provider_profiles USING btree (identity_submission_id) WHERE (identity_submission_id IS NOT NULL);


--
-- Name: idx_provider_profiles_location_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_location_id ON public.provider_profiles USING btree (location_id);


--
-- Name: idx_provider_profiles_marketplace_filter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_marketplace_filter ON public.provider_profiles USING btree (is_published, is_available, verification_status);


--
-- Name: idx_provider_profiles_primary_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_primary_category_id ON public.provider_profiles USING btree (primary_category_id);


--
-- Name: idx_provider_profiles_published_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_published_created_at ON public.provider_profiles USING btree (created_at DESC) WHERE (is_published = true);


--
-- Name: idx_provider_profiles_search_doc_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_search_doc_trgm ON public.provider_profiles USING gin (app_private.provider_search_doc(display_name, headline_ar, headline_en, primary_specialization, bio_ar, bio_en, experience_summary, skills, city, area) public.gin_trgm_ops);


--
-- Name: idx_provider_profiles_service_restricted_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_service_restricted_by ON public.provider_profiles USING btree (service_restricted_by) WHERE (service_restricted_by IS NOT NULL);


--
-- Name: idx_provider_profiles_service_restrictions; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_service_restrictions ON public.provider_profiles USING btree (service_creation_restricted, service_publication_restricted) WHERE ((service_creation_restricted = true) OR (service_publication_restricted = true));


--
-- Name: idx_provider_profiles_skills_gin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_skills_gin ON public.provider_profiles USING gin (skills);


--
-- Name: idx_provider_profiles_specialization_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_specialization_trgm ON public.provider_profiles USING gin (primary_specialization public.gin_trgm_ops);


--
-- Name: idx_provider_profiles_verified_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_provider_profiles_verified_by ON public.provider_profiles USING btree (verified_by) WHERE (verified_by IS NOT NULL);


--
-- Name: idx_qualifications_pending_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qualifications_pending_queue ON public.qualifications USING btree (verification_status, created_at) WHERE (verification_status = 'pending'::public.qualification_verification_status);


--
-- Name: idx_qualifications_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qualifications_provider_id ON public.qualifications USING btree (provider_id);


--
-- Name: idx_qualifications_verification_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qualifications_verification_status ON public.qualifications USING btree (verification_status);


--
-- Name: idx_qualifications_verified_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_qualifications_verified_by ON public.qualifications USING btree (verified_by);


--
-- Name: idx_request_chat_read_states_last_read_message_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_chat_read_states_last_read_message_id ON public.request_chat_read_states USING btree (last_read_message_id) WHERE (last_read_message_id IS NOT NULL);


--
-- Name: idx_request_chat_read_states_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_chat_read_states_user_id ON public.request_chat_read_states USING btree (user_id);


--
-- Name: idx_request_deadline_extensions_request_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_extensions_request_created ON public.request_deadline_extensions USING btree (request_id, created_at DESC);


--
-- Name: idx_request_deadline_extensions_requested_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_extensions_requested_by ON public.request_deadline_extensions USING btree (requested_by);


--
-- Name: idx_request_deadline_extensions_reviewed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_extensions_reviewed_by ON public.request_deadline_extensions USING btree (reviewed_by) WHERE (reviewed_by IS NOT NULL);


--
-- Name: idx_request_deadline_reminders_dispute_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_reminders_dispute_id ON public.request_deadline_reminders USING btree (dispute_id) WHERE (dispute_id IS NOT NULL);


--
-- Name: idx_request_deadline_reminders_recipient_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_reminders_recipient_id ON public.request_deadline_reminders USING btree (recipient_id);


--
-- Name: idx_request_deadline_reminders_request_sent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deadline_reminders_request_sent ON public.request_deadline_reminders USING btree (request_id, sent_at DESC);


--
-- Name: idx_request_deliveries_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deliveries_provider_id ON public.request_deliveries USING btree (provider_id, created_at DESC);


--
-- Name: idx_request_deliveries_request_version; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deliveries_request_version ON public.request_deliveries USING btree (request_id, version_number DESC);


--
-- Name: idx_request_deliveries_reviewed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deliveries_reviewed_by ON public.request_deliveries USING btree (reviewed_by) WHERE (reviewed_by IS NOT NULL);


--
-- Name: idx_request_deliveries_submitted_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_deliveries_submitted_by ON public.request_deliveries USING btree (submitted_by);


--
-- Name: idx_request_delivery_files_delivery_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_delivery_files_delivery_id ON public.request_delivery_files USING btree (delivery_id);


--
-- Name: idx_request_delivery_files_request_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_delivery_files_request_id ON public.request_delivery_files USING btree (request_id);


--
-- Name: idx_request_delivery_files_uploaded_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_delivery_files_uploaded_by ON public.request_delivery_files USING btree (uploaded_by);


--
-- Name: idx_request_disputes_admin_deadline; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_admin_deadline ON public.request_disputes USING btree (admin_handling_deadline_at) WHERE ((status = ANY (ARRAY['submitted'::text, 'open'::text, 'awaiting_response'::text, 'under_review'::text, 'awaiting_evidence'::text, 'appealed'::text])) AND (admin_handling_deadline_at IS NOT NULL) AND (admin_handling_overdue_at IS NULL));


--
-- Name: idx_request_disputes_appeal_requested_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_appeal_requested_by ON public.request_disputes USING btree (appeal_requested_by) WHERE (appeal_requested_by IS NOT NULL);


--
-- Name: idx_request_disputes_appeal_reviewer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_appeal_reviewer_id ON public.request_disputes USING btree (appeal_reviewer_id) WHERE (appeal_reviewer_id IS NOT NULL);


--
-- Name: idx_request_disputes_assigned_admin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_assigned_admin ON public.request_disputes USING btree (assigned_admin_id) WHERE (assigned_admin_id IS NOT NULL);


--
-- Name: idx_request_disputes_assigned_admin_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_assigned_admin_status ON public.request_disputes USING btree (assigned_admin_id, status) WHERE (assigned_admin_id IS NOT NULL);


--
-- Name: idx_request_disputes_opened_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_opened_by ON public.request_disputes USING btree (opened_by);


--
-- Name: idx_request_disputes_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_queue ON public.request_disputes USING btree (status, priority, created_at DESC);


--
-- Name: idx_request_disputes_request_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_request_created ON public.request_disputes USING btree (request_id, created_at DESC);


--
-- Name: idx_request_disputes_resolved_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_resolved_by ON public.request_disputes USING btree (resolved_by) WHERE (resolved_by IS NOT NULL);


--
-- Name: idx_request_disputes_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_disputes_status_created ON public.request_disputes USING btree (status, created_at DESC);


--
-- Name: idx_request_messages_request_cursor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_messages_request_cursor ON public.request_messages USING btree (request_id, created_at DESC, id DESC);


--
-- Name: idx_request_messages_sender_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_messages_sender_id ON public.request_messages USING btree (sender_id);


--
-- Name: idx_request_status_history_changed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_status_history_changed_by ON public.request_status_history USING btree (changed_by);


--
-- Name: idx_request_status_history_request_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_request_status_history_request_created ON public.request_status_history USING btree (request_id, created_at);


--
-- Name: idx_reviews_admin_visibility_rating_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_admin_visibility_rating_created ON public.reviews USING btree (is_visible, rating, created_at DESC);


--
-- Name: idx_reviews_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_customer_id ON public.reviews USING btree (customer_id);


--
-- Name: idx_reviews_moderated_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_moderated_by ON public.reviews USING btree (moderated_by) WHERE (moderated_by IS NOT NULL);


--
-- Name: idx_reviews_provider_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_provider_created ON public.reviews USING btree (provider_id, created_at DESC);


--
-- Name: idx_reviews_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_provider_id ON public.reviews USING btree (provider_id);


--
-- Name: idx_reviews_provider_rating; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_provider_rating ON public.reviews USING btree (provider_id, rating);


--
-- Name: idx_reviews_service_request_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_service_request_id ON public.reviews USING btree (service_request_id);


--
-- Name: idx_reviews_visible_provider_rating; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_reviews_visible_provider_rating ON public.reviews USING btree (provider_id, rating) WHERE (is_visible = true);


--
-- Name: idx_safety_report_events_actor_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_report_events_actor_id ON public.safety_report_events USING btree (actor_id) WHERE (actor_id IS NOT NULL);


--
-- Name: idx_safety_report_events_report; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_report_events_report ON public.safety_report_events USING btree (report_id, created_at);


--
-- Name: idx_safety_reports_assigned_admin_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_assigned_admin_id ON public.safety_reports USING btree (assigned_admin_id) WHERE (assigned_admin_id IS NOT NULL);


--
-- Name: idx_safety_reports_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_queue ON public.safety_reports USING btree (status, priority, created_at DESC);


--
-- Name: idx_safety_reports_reporter_recent; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_reporter_recent ON public.safety_reports USING btree (reporter_id, created_at DESC);


--
-- Name: idx_safety_reports_resolved_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_resolved_by ON public.safety_reports USING btree (resolved_by) WHERE (resolved_by IS NOT NULL);


--
-- Name: idx_safety_reports_target_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_target_provider_id ON public.safety_reports USING btree (target_provider_id) WHERE (target_provider_id IS NOT NULL);


--
-- Name: idx_safety_reports_target_service_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_target_service_id ON public.safety_reports USING btree (target_service_id) WHERE (target_service_id IS NOT NULL);


--
-- Name: idx_safety_reports_target_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_safety_reports_target_user_id ON public.safety_reports USING btree (target_user_id) WHERE (target_user_id IS NOT NULL);


--
-- Name: idx_service_requests_active_customer_provider_service; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_active_customer_provider_service ON public.service_requests USING btree (customer_id, provider_id, service_id, created_at DESC) WHERE ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text])) OR (has_active_dispute = true));


--
-- Name: idx_service_requests_active_dispute_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_active_dispute_id ON public.service_requests USING btree (active_dispute_id) WHERE (active_dispute_id IS NOT NULL);


--
-- Name: idx_service_requests_active_stage_deadline; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_active_stage_deadline ON public.service_requests USING btree (stage_deadline_at) WHERE ((status = ANY (ARRAY['pending'::text, 'accepted'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text])) AND (stage_deadline_at IS NOT NULL) AND (deadline_paused_at IS NULL) AND (has_active_dispute = false));


--
-- Name: idx_service_requests_agreement_approved_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_agreement_approved_by ON public.service_requests USING btree (agreement_approved_by) WHERE (agreement_approved_by IS NOT NULL);


--
-- Name: idx_service_requests_agreement_proposed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_agreement_proposed_by ON public.service_requests USING btree (agreement_proposed_by) WHERE (agreement_proposed_by IS NOT NULL);


--
-- Name: idx_service_requests_agreement_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_agreement_status ON public.service_requests USING btree (agreement_status, status);


--
-- Name: idx_service_requests_completed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_completed_by ON public.service_requests USING btree (completed_by) WHERE (completed_by IS NOT NULL);


--
-- Name: idx_service_requests_current_delivery_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_current_delivery_id ON public.service_requests USING btree (current_delivery_id) WHERE (current_delivery_id IS NOT NULL);


--
-- Name: idx_service_requests_customer_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_customer_created ON public.service_requests USING btree (customer_id, created_at DESC);


--
-- Name: idx_service_requests_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_customer_id ON public.service_requests USING btree (customer_id);


--
-- Name: idx_service_requests_holds; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_holds ON public.service_requests USING btree (has_active_dispute, evidence_preservation_hold) WHERE ((has_active_dispute = true) OR (evidence_preservation_hold = true));


--
-- Name: idx_service_requests_pending_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_pending_created_at ON public.service_requests USING btree (created_at) WHERE (status = 'pending'::text);


--
-- Name: idx_service_requests_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_provider_id ON public.service_requests USING btree (provider_id);


--
-- Name: idx_service_requests_provider_status_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_provider_status_created ON public.service_requests USING btree (provider_id, status, created_at DESC);


--
-- Name: idx_service_requests_provider_trust_metrics; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_provider_trust_metrics ON public.service_requests USING btree (provider_id, status, completed_at, updated_at) WHERE (exclude_from_trust_metrics = false);


--
-- Name: idx_service_requests_service_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_service_id ON public.service_requests USING btree (service_id);


--
-- Name: idx_service_requests_service_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_service_status ON public.service_requests USING btree (service_id, status);


--
-- Name: idx_service_requests_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_status ON public.service_requests USING btree (status);


--
-- Name: idx_service_requests_status_created_desc; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_service_requests_status_created_desc ON public.service_requests USING btree (status, created_at DESC);


--
-- Name: idx_services_category_subcategory; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_category_subcategory ON public.services USING btree (category_id, subcategory_id);


--
-- Name: idx_services_city_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_city_lower ON public.services USING btree (lower(btrim(city))) WHERE (city IS NOT NULL);


--
-- Name: idx_services_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_created_at ON public.services USING btree (created_at DESC);


--
-- Name: idx_services_discovery; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_discovery ON public.services USING btree (is_active, category_id, delivery_mode, pricing_model);


--
-- Name: idx_services_location_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_location_id ON public.services USING btree (location_id);


--
-- Name: idx_services_provider_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_provider_id ON public.services USING btree (provider_id);


--
-- Name: idx_services_published_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_published_category ON public.services USING btree (category_id, created_at DESC) WHERE ((status = 'published'::public.service_publication_status) AND (is_active = true));


--
-- Name: idx_services_published_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_published_created_at ON public.services USING btree (created_at DESC) WHERE ((status = 'published'::public.service_publication_status) AND (is_active = true));


--
-- Name: idx_services_published_provider; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_published_provider ON public.services USING btree (provider_id) WHERE ((status = 'published'::public.service_publication_status) AND (is_active = true));


--
-- Name: idx_services_search_doc_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_search_doc_trgm ON public.services USING gin (app_private.service_search_doc(title_ar, title_en, description_ar, description_en, pricing_unit, city, area) public.gin_trgm_ops);


--
-- Name: idx_services_status_category_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_status_category_created ON public.services USING btree (status, category_id, created_at DESC);


--
-- Name: idx_services_subcategory_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_subcategory_category ON public.services USING btree (subcategory_id, category_id);


--
-- Name: idx_services_title_ar_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_title_ar_trgm ON public.services USING gin (title_ar public.gin_trgm_ops);


--
-- Name: idx_services_title_en_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_services_title_en_trgm ON public.services USING gin (title_en public.gin_trgm_ops);


--
-- Name: idx_subcategories_category_active_sort; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subcategories_category_active_sort ON public.subcategories USING btree (category_id, is_active, sort_order);


--
-- Name: idx_subcategories_name_ar_norm_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subcategories_name_ar_norm_trgm ON public.subcategories USING gin (app_private.normalize_search_text(name_ar) public.gin_trgm_ops);


--
-- Name: idx_subcategories_name_en_norm_trgm; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_subcategories_name_en_norm_trgm ON public.subcategories USING gin (app_private.normalize_search_text(name_en) public.gin_trgm_ops);


--
-- Name: idx_system_announcements_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_announcements_created_at ON public.system_announcements USING btree (created_at DESC);


--
-- Name: idx_system_announcements_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_announcements_created_by ON public.system_announcements USING btree (created_by);


--
-- Name: idx_system_announcements_target_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_system_announcements_target_user ON public.system_announcements USING btree (target_user_id) WHERE (target_user_id IS NOT NULL);


--
-- Name: idx_trust_ledger_subject_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_ledger_subject_active ON public.trust_violation_ledger USING btree (subject_user_id, approval_status, effective_at DESC);


--
-- Name: idx_trust_violation_ledger_appeal_reviewer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_appeal_reviewer_id ON public.trust_violation_ledger USING btree (appeal_reviewer_id) WHERE (appeal_reviewer_id IS NOT NULL);


--
-- Name: idx_trust_violation_ledger_approved_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_approved_by ON public.trust_violation_ledger USING btree (approved_by) WHERE (approved_by IS NOT NULL);


--
-- Name: idx_trust_violation_ledger_decision_maker_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_decision_maker_id ON public.trust_violation_ledger USING btree (decision_maker_id);


--
-- Name: idx_trust_violation_ledger_pending_appeals_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_pending_appeals_queue ON public.trust_violation_ledger USING btree (appealed_at DESC) WHERE (appeal_status = 'pending'::text);


--
-- Name: idx_trust_violation_ledger_pending_approval_queue; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_pending_approval_queue ON public.trust_violation_ledger USING btree (created_at DESC) WHERE (approval_status = 'pending_approval'::text);


--
-- Name: idx_trust_violation_ledger_related_dispute_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_related_dispute_id ON public.trust_violation_ledger USING btree (related_dispute_id) WHERE (related_dispute_id IS NOT NULL);


--
-- Name: idx_trust_violation_ledger_related_report_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_related_report_id ON public.trust_violation_ledger USING btree (related_safety_report_id) WHERE (related_safety_report_id IS NOT NULL);


--
-- Name: idx_trust_violation_ledger_related_request_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_trust_violation_ledger_related_request_id ON public.trust_violation_ledger USING btree (related_request_id) WHERE (related_request_id IS NOT NULL);


--
-- Name: idx_user_trust_restrictions_created_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_trust_restrictions_created_by ON public.user_trust_restrictions USING btree (created_by) WHERE (created_by IS NOT NULL);


--
-- Name: idx_user_trust_restrictions_expiring; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_trust_restrictions_expiring ON public.user_trust_restrictions USING btree (expires_at) WHERE ((is_active = true) AND (expires_at IS NOT NULL));


--
-- Name: idx_user_trust_restrictions_lifted_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_trust_restrictions_lifted_by ON public.user_trust_restrictions USING btree (lifted_by) WHERE (lifted_by IS NOT NULL);


--
-- Name: idx_user_trust_restrictions_user_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_trust_restrictions_user_active ON public.user_trust_restrictions USING btree (user_id, is_active, expires_at);


--
-- Name: uq_locations_city_name_ar; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_locations_city_name_ar ON public.locations USING btree (name_ar) WHERE (parent_id IS NULL);


--
-- Name: uq_locations_city_name_en; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_locations_city_name_en ON public.locations USING btree (name_en) WHERE (parent_id IS NULL);


--
-- Name: uq_locations_district_parent_name_ar; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_locations_district_parent_name_ar ON public.locations USING btree (parent_id, name_ar) WHERE (parent_id IS NOT NULL);


--
-- Name: uq_locations_district_parent_name_en; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_locations_district_parent_name_en ON public.locations USING btree (parent_id, name_en) WHERE (parent_id IS NOT NULL);


--
-- Name: uq_payment_receipts_storage_path; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_payment_receipts_storage_path ON public.payment_receipts USING btree (receipt_storage_path);


--
-- Name: uq_provider_identity_active_submission; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_provider_identity_active_submission ON public.provider_identity_submissions USING btree (provider_id) WHERE (status = ANY (ARRAY['submitted'::text, 'screening_pending'::text, 'screening_completed'::text, 'under_review'::text]));


--
-- Name: uq_request_deadline_extensions_one_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_request_deadline_extensions_one_pending ON public.request_deadline_extensions USING btree (request_id) WHERE (status = 'pending_approval'::text);


--
-- Name: uq_request_deadline_reminders_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_request_deadline_reminders_dedup ON public.request_deadline_reminders USING btree (request_id, stage_type, reminder_kind, deadline_snapshot_at, recipient_id);


--
-- Name: uq_request_disputes_case_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_request_disputes_case_number ON public.request_disputes USING btree (case_number);


--
-- Name: uq_request_disputes_one_active_per_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_request_disputes_one_active_per_request ON public.request_disputes USING btree (request_id) WHERE (status = ANY (ARRAY['submitted'::text, 'open'::text, 'awaiting_response'::text, 'under_review'::text, 'awaiting_evidence'::text, 'appealed'::text]));


--
-- Name: uq_request_messages_idempotency; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_request_messages_idempotency ON public.request_messages USING btree (request_id, sender_id, client_message_id) WHERE (client_message_id IS NOT NULL);


--
-- Name: uq_reviews_customer_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_reviews_customer_request ON public.reviews USING btree (customer_id, service_request_id) WHERE (service_request_id IS NOT NULL);


--
-- Name: uq_safety_reports_one_open_per_target; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_safety_reports_one_open_per_target ON public.safety_reports USING btree (reporter_id, target_type, COALESCE(target_provider_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(target_service_id, '00000000-0000-0000-0000-000000000000'::uuid), COALESCE(target_user_id, '00000000-0000-0000-0000-000000000000'::uuid)) WHERE (status = ANY (ARRAY['submitted'::text, 'under_review'::text, 'awaiting_evidence'::text]));


--
-- Name: uq_trust_ledger_dispute_cat_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_trust_ledger_dispute_cat_dedup ON public.trust_violation_ledger USING btree (subject_user_id, violation_category, related_dispute_id) WHERE ((entry_kind = 'violation'::text) AND (related_dispute_id IS NOT NULL) AND (approval_status <> 'rejected'::text) AND (appeal_status <> 'overturned'::text));


--
-- Name: uq_trust_ledger_incident_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_trust_ledger_incident_dedup ON public.trust_violation_ledger USING btree (subject_user_id, violation_category, incident_key) WHERE ((entry_kind = 'violation'::text) AND (incident_key IS NOT NULL) AND (approval_status <> 'rejected'::text));


--
-- Name: uq_trust_ledger_one_reversal_per_entry; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_trust_ledger_one_reversal_per_entry ON public.trust_violation_ledger USING btree (reverses_entry_id) WHERE ((entry_kind = 'reversal'::text) AND (reverses_entry_id IS NOT NULL));


--
-- Name: uq_trust_ledger_report_cat_dedup; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_trust_ledger_report_cat_dedup ON public.trust_violation_ledger USING btree (subject_user_id, violation_category, related_safety_report_id) WHERE ((entry_kind = 'violation'::text) AND (related_safety_report_id IS NOT NULL) AND (approval_status <> 'rejected'::text) AND (appeal_status <> 'overturned'::text));


--
-- Name: uq_user_trust_restrictions_active_type; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_user_trust_restrictions_active_type ON public.user_trust_restrictions USING btree (user_id, restriction_type) WHERE (is_active = true);


--
-- Name: admin_roles trg_admin_roles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_admin_roles_updated_at BEFORE UPDATE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_disputes trg_assign_dispute_case_number; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_assign_dispute_case_number BEFORE INSERT ON public.request_disputes FOR EACH ROW EXECUTE FUNCTION public.assign_dispute_case_number();


--
-- Name: safety_reports trg_assign_safety_report_case_number; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_assign_safety_report_case_number BEFORE INSERT ON public.safety_reports FOR EACH ROW EXECUTE FUNCTION public.assign_safety_report_case_number();


--
-- Name: trust_violation_ledger trg_assign_trust_violation_code; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_assign_trust_violation_code BEFORE INSERT ON public.trust_violation_ledger FOR EACH ROW EXECUTE FUNCTION public.assign_trust_violation_code();


--
-- Name: categories trg_categories_record_admin_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_categories_record_admin_activity AFTER INSERT OR DELETE OR UPDATE ON public.categories FOR EACH ROW EXECUTE FUNCTION public.record_category_admin_activity();


--
-- Name: categories trg_categories_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_categories_updated_at BEFORE UPDATE ON public.categories FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: service_requests trg_enforce_trust_restrictions_on_requests; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_enforce_trust_restrictions_on_requests BEFORE INSERT OR UPDATE OF status ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.enforce_trust_restrictions_on_requests();


--
-- Name: services trg_enforce_trust_restrictions_on_services; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_enforce_trust_restrictions_on_services BEFORE INSERT OR UPDATE OF status, is_active ON public.services FOR EACH ROW EXECUTE FUNCTION public.enforce_trust_restrictions_on_services();


--
-- Name: admin_roles trg_guard_admin_role_assignment; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_admin_role_assignment BEFORE INSERT OR DELETE OR UPDATE ON public.admin_roles FOR EACH ROW EXECUTE FUNCTION public.guard_admin_role_assignment();


--
-- Name: dispute_case_entries trg_guard_dispute_case_entries_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_dispute_case_entries_immutable BEFORE DELETE OR UPDATE ON public.dispute_case_entries FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();


--
-- Name: dispute_case_evidence trg_guard_dispute_case_evidence_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_dispute_case_evidence_immutable BEFORE DELETE OR UPDATE ON public.dispute_case_evidence FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();


--
-- Name: provider_identity_audit_logs trg_guard_identity_audit_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_identity_audit_immutable BEFORE DELETE OR UPDATE ON public.provider_identity_audit_logs FOR EACH ROW EXECUTE FUNCTION public.guard_identity_audit_immutable();


--
-- Name: platform_settings trg_guard_platform_settings_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_platform_settings_mutation BEFORE INSERT OR UPDATE ON public.platform_settings FOR EACH ROW EXECUTE FUNCTION public.guard_platform_settings_mutation();


--
-- Name: safety_report_events trg_guard_safety_report_events_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_safety_report_events_immutable BEFORE DELETE OR UPDATE ON public.safety_report_events FOR EACH ROW EXECUTE FUNCTION public.guard_wp05_append_only_record();


--
-- Name: service_requests trg_guard_service_request_trust_metric_flags; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_service_request_trust_metric_flags BEFORE INSERT OR UPDATE OF provider_attributable_failure, exclude_from_trust_metrics ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.guard_service_request_trust_metric_flags();


--
-- Name: trust_violation_ledger trg_guard_trust_violation_ledger_immutable; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_guard_trust_violation_ledger_immutable BEFORE DELETE OR UPDATE ON public.trust_violation_ledger FOR EACH ROW EXECUTE FUNCTION public.guard_trust_violation_ledger_immutable();


--
-- Name: provider_identity_screening_jobs trg_identity_jobs_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_identity_jobs_updated_at BEFORE UPDATE ON public.provider_identity_screening_jobs FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: provider_identity_submissions trg_identity_submissions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_identity_submissions_updated_at BEFORE UPDATE ON public.provider_identity_submissions FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: locations trg_locations_record_admin_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_locations_record_admin_activity AFTER INSERT OR DELETE OR UPDATE ON public.locations FOR EACH ROW EXECUTE FUNCTION public.record_location_admin_activity();


--
-- Name: locations trg_locations_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_locations_updated_at BEFORE UPDATE ON public.locations FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: admin_audit_logs trg_mirror_admin_audit_log_to_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_mirror_admin_audit_log_to_activity AFTER INSERT ON public.admin_audit_logs FOR EACH ROW EXECUTE FUNCTION public.mirror_admin_audit_log_to_activity();


--
-- Name: platform_setting_audit_logs trg_mirror_platform_setting_audit_to_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_mirror_platform_setting_audit_to_activity AFTER INSERT ON public.platform_setting_audit_logs FOR EACH ROW EXECUTE FUNCTION public.mirror_platform_setting_audit_to_activity();


--
-- Name: payment_receipts trg_payment_receipts_audit_and_notify; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_payment_receipts_audit_and_notify AFTER INSERT OR UPDATE OF status ON public.payment_receipts FOR EACH ROW EXECUTE FUNCTION public.record_payment_receipt_audit_and_notify();


--
-- Name: payment_receipts trg_payment_receipts_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_payment_receipts_updated_at BEFORE UPDATE ON public.payment_receipts FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: platform_settings trg_platform_settings_record_audit; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_platform_settings_record_audit AFTER INSERT OR UPDATE ON public.platform_settings FOR EACH ROW EXECUTE FUNCTION public.record_platform_setting_audit_log();


--
-- Name: platform_settings trg_platform_settings_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_platform_settings_updated_at BEFORE UPDATE ON public.platform_settings FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: portfolio_items trg_portfolio_items_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_portfolio_items_updated_at BEFORE UPDATE ON public.portfolio_items FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: admin_activity_logs trg_prevent_admin_activity_log_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_admin_activity_log_mutation BEFORE DELETE OR UPDATE ON public.admin_activity_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_activity_log_mutation();


--
-- Name: admin_audit_logs trg_prevent_admin_audit_log_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_admin_audit_log_mutation BEFORE DELETE OR UPDATE ON public.admin_audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_admin_audit_log_mutation();


--
-- Name: service_requests trg_prevent_duplicate_active_service_request; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_duplicate_active_service_request BEFORE INSERT ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_active_service_request();


--
-- Name: payment_receipt_audit_logs trg_prevent_payment_audit_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_payment_audit_mutation BEFORE DELETE OR UPDATE ON public.payment_receipt_audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_payment_audit_mutation();


--
-- Name: platform_setting_audit_logs trg_prevent_platform_setting_audit_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_platform_setting_audit_mutation BEFORE DELETE OR UPDATE ON public.platform_setting_audit_logs FOR EACH ROW EXECUTE FUNCTION public.prevent_platform_setting_audit_mutation();


--
-- Name: request_status_history trg_prevent_request_status_history_mutation; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_prevent_request_status_history_mutation BEFORE DELETE OR UPDATE ON public.request_status_history FOR EACH ROW EXECUTE FUNCTION public.prevent_request_status_history_mutation();


--
-- Name: profiles trg_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: profiles trg_protect_profile_privileged_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_profile_privileged_columns BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_columns();


--
-- Name: provider_profiles trg_protect_provider_privileged_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_provider_privileged_columns BEFORE INSERT OR UPDATE ON public.provider_profiles FOR EACH ROW EXECUTE FUNCTION public.protect_provider_privileged_columns();


--
-- Name: qualifications trg_protect_qualification_privileged_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_qualification_privileged_columns BEFORE UPDATE ON public.qualifications FOR EACH ROW EXECUTE FUNCTION public.protect_qualification_privileged_columns();


--
-- Name: service_requests trg_protect_service_request_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_protect_service_request_columns BEFORE INSERT OR UPDATE ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.protect_service_request_columns();


--
-- Name: provider_favorites trg_provider_favorites_guard_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_provider_favorites_guard_integrity BEFORE INSERT OR UPDATE ON public.provider_favorites FOR EACH ROW EXECUTE FUNCTION public.guard_provider_favorites_integrity();


--
-- Name: provider_payment_methods trg_provider_payment_methods_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_provider_payment_methods_updated_at BEFORE UPDATE ON public.provider_payment_methods FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: provider_payment_methods trg_provider_payment_methods_validate_format; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_provider_payment_methods_validate_format BEFORE INSERT OR UPDATE OF method_type, provider_name, beneficiary_name, account_identifier ON public.provider_payment_methods FOR EACH ROW EXECUTE FUNCTION public.validate_provider_payment_method_format();


--
-- Name: provider_profiles trg_provider_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_provider_profiles_updated_at BEFORE UPDATE ON public.provider_profiles FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: qualifications trg_qualifications_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_qualifications_updated_at BEFORE UPDATE ON public.qualifications FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_chat_read_states trg_request_chat_read_states_guard_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_chat_read_states_guard_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.request_chat_read_states FOR EACH ROW EXECUTE FUNCTION public.guard_request_chat_read_states_integrity();


--
-- Name: request_deadline_extensions trg_request_deadline_extensions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_deadline_extensions_updated_at BEFORE UPDATE ON public.request_deadline_extensions FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_deliveries trg_request_deliveries_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_deliveries_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.request_deliveries FOR EACH ROW EXECUTE FUNCTION public.guard_request_deliveries_integrity();


--
-- Name: request_deliveries trg_request_deliveries_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_deliveries_updated_at BEFORE UPDATE ON public.request_deliveries FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_delivery_files trg_request_delivery_files_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_delivery_files_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.request_delivery_files FOR EACH ROW EXECUTE FUNCTION public.guard_request_delivery_files_integrity();


--
-- Name: request_disputes trg_request_disputes_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_disputes_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.request_disputes FOR EACH ROW EXECUTE FUNCTION public.guard_request_disputes_integrity();


--
-- Name: request_disputes trg_request_disputes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_disputes_updated_at BEFORE UPDATE ON public.request_disputes FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_messages trg_request_messages_guard_integrity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_request_messages_guard_integrity BEFORE INSERT OR DELETE OR UPDATE ON public.request_messages FOR EACH ROW EXECUTE FUNCTION public.guard_request_messages_integrity();


--
-- Name: reviews trg_reviews_guard_moderation_columns; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_reviews_guard_moderation_columns BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.guard_review_moderation_columns();


--
-- Name: reviews trg_reviews_notify_provider; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_reviews_notify_provider AFTER INSERT ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.handle_review_created_notification();


--
-- Name: reviews trg_reviews_prevent_self_review; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_reviews_prevent_self_review BEFORE INSERT OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.check_review_eligibility();


--
-- Name: reviews trg_reviews_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_reviews_updated_at BEFORE UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: safety_reports trg_safety_reports_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_safety_reports_updated_at BEFORE UPDATE ON public.safety_reports FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: service_requests trg_service_requests_notify; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_notify AFTER INSERT OR UPDATE OF status ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.handle_service_request_notification();


--
-- Name: service_requests trg_service_requests_prevent_self_request; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_prevent_self_request BEFORE INSERT OR UPDATE ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.check_service_request_eligibility();


--
-- Name: service_requests trg_service_requests_purge_ephemeral_chat; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_purge_ephemeral_chat AFTER UPDATE OF status, has_active_dispute, evidence_preservation_hold ON public.service_requests FOR EACH ROW WHEN (((new.status = ANY (ARRAY['completed'::text, 'rejected'::text, 'cancelled'::text])) AND (new.has_active_dispute = false) AND (new.evidence_preservation_hold = false) AND ((old.status IS DISTINCT FROM new.status) OR (old.has_active_dispute IS DISTINCT FROM new.has_active_dispute) OR (old.evidence_preservation_hold IS DISTINCT FROM new.evidence_preservation_hold)))) EXECUTE FUNCTION public.purge_ephemeral_order_chat_on_close();


--
-- Name: service_requests trg_service_requests_record_history; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_record_history AFTER INSERT OR UPDATE OF status ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.record_service_request_status_history();


--
-- Name: service_requests trg_service_requests_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_updated_at BEFORE UPDATE ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: service_requests trg_service_requests_validate_status_transition; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_service_requests_validate_status_transition BEFORE INSERT OR UPDATE ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.validate_service_request_status_transition();


--
-- Name: services trg_services_enforce_provider_eligibility; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_services_enforce_provider_eligibility BEFORE INSERT OR UPDATE ON public.services FOR EACH ROW EXECUTE FUNCTION public.enforce_service_provider_eligibility();


--
-- Name: services trg_services_sync_publication_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_services_sync_publication_status BEFORE INSERT OR UPDATE ON public.services FOR EACH ROW EXECUTE FUNCTION public.sync_service_publication_status();


--
-- Name: services trg_services_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_services_updated_at BEFORE UPDATE ON public.services FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: request_disputes trg_stamp_dispute_admin_handling_deadline; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_stamp_dispute_admin_handling_deadline BEFORE INSERT ON public.request_disputes FOR EACH ROW EXECUTE FUNCTION public.stamp_dispute_admin_handling_deadline();


--
-- Name: subcategories trg_subcategories_record_admin_activity; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_subcategories_record_admin_activity AFTER INSERT OR DELETE OR UPDATE ON public.subcategories FOR EACH ROW EXECUTE FUNCTION public.record_subcategory_admin_activity();


--
-- Name: subcategories trg_subcategories_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_subcategories_updated_at BEFORE UPDATE ON public.subcategories FOR EACH ROW EXECUTE FUNCTION public.handle_updated_at();


--
-- Name: profiles trg_sync_profile_account_status; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_sync_profile_account_status BEFORE INSERT OR UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.sync_profile_account_status();


--
-- Name: payment_receipts trg_validate_payment_receipt_lifecycle; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_validate_payment_receipt_lifecycle BEFORE INSERT OR DELETE OR UPDATE ON public.payment_receipts FOR EACH ROW EXECUTE FUNCTION public.validate_payment_receipt_lifecycle();


--
-- Name: service_requests trg_z_expire_stale_deadline_extensions; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_z_expire_stale_deadline_extensions AFTER UPDATE OF current_stage_type, status ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.expire_stale_deadline_extensions();


--
-- Name: payment_receipts trg_z_prevent_duplicate_pending_payment_receipt; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_z_prevent_duplicate_pending_payment_receipt BEFORE INSERT ON public.payment_receipts FOR EACH ROW EXECUTE FUNCTION public.prevent_duplicate_pending_payment_receipt();


--
-- Name: payment_receipts trg_z_sync_payment_receipt_review_timer; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_z_sync_payment_receipt_review_timer AFTER INSERT OR UPDATE OF status ON public.payment_receipts FOR EACH ROW EXECUTE FUNCTION public.sync_payment_receipt_review_timer();


--
-- Name: service_requests trg_z_sync_service_request_stage_deadline; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER trg_z_sync_service_request_stage_deadline BEFORE INSERT OR UPDATE ON public.service_requests FOR EACH ROW EXECUTE FUNCTION public.sync_service_request_stage_deadline();


--
-- Name: dispute_case_entries dispute_case_entries_author_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_entries
    ADD CONSTRAINT dispute_case_entries_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: dispute_case_entries dispute_case_entries_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_entries
    ADD CONSTRAINT dispute_case_entries_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.request_disputes(id) ON DELETE RESTRICT;


--
-- Name: dispute_case_evidence dispute_case_evidence_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_evidence
    ADD CONSTRAINT dispute_case_evidence_dispute_id_fkey FOREIGN KEY (dispute_id) REFERENCES public.request_disputes(id) ON DELETE RESTRICT;


--
-- Name: dispute_case_evidence dispute_case_evidence_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_evidence
    ADD CONSTRAINT dispute_case_evidence_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: dispute_case_evidence dispute_case_evidence_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.dispute_case_evidence
    ADD CONSTRAINT dispute_case_evidence_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: admin_activity_logs fk_admin_activity_logs_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_activity_logs
    ADD CONSTRAINT fk_admin_activity_logs_admin FOREIGN KEY (admin_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: admin_audit_logs fk_admin_audit_logs_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_logs
    ADD CONSTRAINT fk_admin_audit_logs_admin FOREIGN KEY (admin_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: admin_audit_logs fk_admin_audit_logs_target_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_audit_logs
    ADD CONSTRAINT fk_admin_audit_logs_target_user FOREIGN KEY (target_user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: admin_roles fk_admin_roles_assigned_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_roles
    ADD CONSTRAINT fk_admin_roles_assigned_by FOREIGN KEY (assigned_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: admin_roles fk_admin_roles_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_roles
    ADD CONSTRAINT fk_admin_roles_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: ai_usage_logs fk_ai_usage_logs_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_usage_logs
    ADD CONSTRAINT fk_ai_usage_logs_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_identity_audit_logs fk_identity_audit_actor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_audit_logs
    ADD CONSTRAINT fk_identity_audit_actor FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_identity_audit_logs fk_identity_audit_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_audit_logs
    ADD CONSTRAINT fk_identity_audit_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE RESTRICT;


--
-- Name: provider_identity_audit_logs fk_identity_audit_submission; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_audit_logs
    ADD CONSTRAINT fk_identity_audit_submission FOREIGN KEY (submission_id) REFERENCES public.provider_identity_submissions(id) ON DELETE RESTRICT;


--
-- Name: provider_identity_documents fk_identity_documents_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT fk_identity_documents_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: provider_identity_documents fk_identity_documents_submission; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT fk_identity_documents_submission FOREIGN KEY (submission_id) REFERENCES public.provider_identity_submissions(id) ON DELETE CASCADE;


--
-- Name: provider_identity_documents fk_identity_documents_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_documents
    ADD CONSTRAINT fk_identity_documents_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: provider_identity_screening_jobs fk_identity_jobs_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_screening_jobs
    ADD CONSTRAINT fk_identity_jobs_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: provider_identity_screening_jobs fk_identity_jobs_submission; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_screening_jobs
    ADD CONSTRAINT fk_identity_jobs_submission FOREIGN KEY (submission_id) REFERENCES public.provider_identity_submissions(id) ON DELETE CASCADE;


--
-- Name: provider_identity_submissions fk_identity_submissions_assigned_reviewer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT fk_identity_submissions_assigned_reviewer FOREIGN KEY (assigned_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_identity_submissions fk_identity_submissions_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT fk_identity_submissions_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: provider_identity_submissions fk_identity_submissions_reviewer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT fk_identity_submissions_reviewer FOREIGN KEY (reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_identity_submissions fk_identity_submissions_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_identity_submissions
    ADD CONSTRAINT fk_identity_submissions_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: locations fk_locations_parent; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.locations
    ADD CONSTRAINT fk_locations_parent FOREIGN KEY (parent_id) REFERENCES public.locations(id) ON DELETE RESTRICT;


--
-- Name: notifications fk_notifications_recipient; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notifications
    ADD CONSTRAINT fk_notifications_recipient FOREIGN KEY (recipient_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: payment_receipt_audit_logs fk_payment_receipt_audit_actor; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipt_audit_logs
    ADD CONSTRAINT fk_payment_receipt_audit_actor FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_receipt_audit_logs fk_payment_receipt_audit_receipt; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipt_audit_logs
    ADD CONSTRAINT fk_payment_receipt_audit_receipt FOREIGN KEY (receipt_id) REFERENCES public.payment_receipts(id) ON DELETE CASCADE;


--
-- Name: payment_receipt_audit_logs fk_payment_receipt_audit_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipt_audit_logs
    ADD CONSTRAINT fk_payment_receipt_audit_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE CASCADE;


--
-- Name: payment_receipts fk_payment_receipts_customer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_customer FOREIGN KEY (customer_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_receipts fk_payment_receipts_payment_method; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_payment_method FOREIGN KEY (payment_method_id) REFERENCES public.provider_payment_methods(id) ON DELETE SET NULL;


--
-- Name: payment_receipts fk_payment_receipts_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_receipts fk_payment_receipts_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: payment_receipts fk_payment_receipts_reviewed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: payment_receipts fk_payment_receipts_uploaded_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payment_receipts
    ADD CONSTRAINT fk_payment_receipts_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: platform_setting_audit_logs fk_platform_setting_audit_logs_changed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_setting_audit_logs
    ADD CONSTRAINT fk_platform_setting_audit_logs_changed_by FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: platform_setting_audit_logs fk_platform_setting_audit_logs_setting; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_setting_audit_logs
    ADD CONSTRAINT fk_platform_setting_audit_logs_setting FOREIGN KEY (setting_key) REFERENCES public.platform_settings(key) ON DELETE CASCADE;


--
-- Name: platform_settings fk_platform_settings_updated_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.platform_settings
    ADD CONSTRAINT fk_platform_settings_updated_by FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: portfolio_items fk_portfolio_items_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.portfolio_items
    ADD CONSTRAINT fk_portfolio_items_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: profiles fk_profiles_auth_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT fk_profiles_auth_user FOREIGN KEY (id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: profiles fk_profiles_location; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT fk_profiles_location FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: profiles fk_profiles_suspended_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT fk_profiles_suspended_by FOREIGN KEY (suspended_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_favorites fk_provider_favorites_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_favorites
    ADD CONSTRAINT fk_provider_favorites_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: provider_favorites fk_provider_favorites_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_favorites
    ADD CONSTRAINT fk_provider_favorites_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: provider_payment_methods fk_provider_payment_methods_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_payment_methods
    ADD CONSTRAINT fk_provider_payment_methods_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: provider_profiles fk_provider_profiles_identity_submission; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_identity_submission FOREIGN KEY (identity_submission_id) REFERENCES public.provider_identity_submissions(id) ON DELETE SET NULL;


--
-- Name: provider_profiles fk_provider_profiles_location; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_location FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: provider_profiles fk_provider_profiles_primary_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_primary_category FOREIGN KEY (primary_category_id) REFERENCES public.categories(id) ON DELETE SET NULL;


--
-- Name: provider_profiles fk_provider_profiles_service_restricted_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_service_restricted_by FOREIGN KEY (service_restricted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: provider_profiles fk_provider_profiles_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: provider_profiles fk_provider_profiles_verified_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.provider_profiles
    ADD CONSTRAINT fk_provider_profiles_verified_by FOREIGN KEY (verified_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: qualifications fk_qualifications_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.qualifications
    ADD CONSTRAINT fk_qualifications_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: qualifications fk_qualifications_verified_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.qualifications
    ADD CONSTRAINT fk_qualifications_verified_by FOREIGN KEY (verified_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_chat_read_states fk_request_chat_read_states_last_message; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_chat_read_states
    ADD CONSTRAINT fk_request_chat_read_states_last_message FOREIGN KEY (last_read_message_id) REFERENCES public.request_messages(id) ON DELETE SET NULL;


--
-- Name: request_chat_read_states fk_request_chat_read_states_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_chat_read_states
    ADD CONSTRAINT fk_request_chat_read_states_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE CASCADE;


--
-- Name: request_chat_read_states fk_request_chat_read_states_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_chat_read_states
    ADD CONSTRAINT fk_request_chat_read_states_user FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: request_deadline_extensions fk_request_deadline_extensions_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_extensions
    ADD CONSTRAINT fk_request_deadline_extensions_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: request_deadline_extensions fk_request_deadline_extensions_requested_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_extensions
    ADD CONSTRAINT fk_request_deadline_extensions_requested_by FOREIGN KEY (requested_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: request_deadline_extensions fk_request_deadline_extensions_reviewed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_extensions
    ADD CONSTRAINT fk_request_deadline_extensions_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_deadline_reminders fk_request_deadline_reminders_dispute; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_reminders
    ADD CONSTRAINT fk_request_deadline_reminders_dispute FOREIGN KEY (dispute_id) REFERENCES public.request_disputes(id) ON DELETE CASCADE;


--
-- Name: request_deadline_reminders fk_request_deadline_reminders_recipient; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_reminders
    ADD CONSTRAINT fk_request_deadline_reminders_recipient FOREIGN KEY (recipient_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: request_deadline_reminders fk_request_deadline_reminders_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deadline_reminders
    ADD CONSTRAINT fk_request_deadline_reminders_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE CASCADE;


--
-- Name: request_deliveries fk_request_deliveries_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT fk_request_deliveries_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE RESTRICT;


--
-- Name: request_deliveries fk_request_deliveries_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT fk_request_deliveries_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: request_deliveries fk_request_deliveries_reviewed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT fk_request_deliveries_reviewed_by FOREIGN KEY (reviewed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_deliveries fk_request_deliveries_submitted_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_deliveries
    ADD CONSTRAINT fk_request_deliveries_submitted_by FOREIGN KEY (submitted_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: request_delivery_files fk_request_delivery_files_delivery; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_delivery_files
    ADD CONSTRAINT fk_request_delivery_files_delivery FOREIGN KEY (delivery_id) REFERENCES public.request_deliveries(id) ON DELETE RESTRICT;


--
-- Name: request_delivery_files fk_request_delivery_files_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_delivery_files
    ADD CONSTRAINT fk_request_delivery_files_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: request_delivery_files fk_request_delivery_files_uploaded_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_delivery_files
    ADD CONSTRAINT fk_request_delivery_files_uploaded_by FOREIGN KEY (uploaded_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: request_disputes fk_request_disputes_assigned_admin; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT fk_request_disputes_assigned_admin FOREIGN KEY (assigned_admin_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_disputes fk_request_disputes_opened_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT fk_request_disputes_opened_by FOREIGN KEY (opened_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: request_disputes fk_request_disputes_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT fk_request_disputes_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: request_disputes fk_request_disputes_resolved_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT fk_request_disputes_resolved_by FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_messages fk_request_messages_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_messages
    ADD CONSTRAINT fk_request_messages_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE CASCADE;


--
-- Name: request_messages fk_request_messages_sender; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_messages
    ADD CONSTRAINT fk_request_messages_sender FOREIGN KEY (sender_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: request_status_history fk_request_status_history_changed_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_status_history
    ADD CONSTRAINT fk_request_status_history_changed_by FOREIGN KEY (changed_by) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: request_status_history fk_request_status_history_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_status_history
    ADD CONSTRAINT fk_request_status_history_request FOREIGN KEY (request_id) REFERENCES public.service_requests(id) ON DELETE CASCADE;


--
-- Name: reviews fk_reviews_customer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT fk_reviews_customer FOREIGN KEY (customer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: reviews fk_reviews_moderated_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT fk_reviews_moderated_by FOREIGN KEY (moderated_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: reviews fk_reviews_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT fk_reviews_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: reviews fk_reviews_service_request; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.reviews
    ADD CONSTRAINT fk_reviews_service_request FOREIGN KEY (service_request_id) REFERENCES public.service_requests(id) ON DELETE RESTRICT;


--
-- Name: service_requests fk_service_requests_active_dispute; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT fk_service_requests_active_dispute FOREIGN KEY (active_dispute_id) REFERENCES public.request_disputes(id) ON DELETE SET NULL;


--
-- Name: service_requests fk_service_requests_current_delivery; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT fk_service_requests_current_delivery FOREIGN KEY (current_delivery_id) REFERENCES public.request_deliveries(id) ON DELETE SET NULL;


--
-- Name: service_requests fk_service_requests_customer; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT fk_service_requests_customer FOREIGN KEY (customer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: service_requests fk_service_requests_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT fk_service_requests_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: service_requests fk_service_requests_service; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT fk_service_requests_service FOREIGN KEY (service_id) REFERENCES public.services(id) ON DELETE RESTRICT;


--
-- Name: services fk_services_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT fk_services_category FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE RESTRICT;


--
-- Name: services fk_services_location; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT fk_services_location FOREIGN KEY (location_id) REFERENCES public.locations(id) ON DELETE SET NULL;


--
-- Name: services fk_services_provider; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT fk_services_provider FOREIGN KEY (provider_id) REFERENCES public.provider_profiles(id) ON DELETE CASCADE;


--
-- Name: services fk_services_subcategory_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.services
    ADD CONSTRAINT fk_services_subcategory_category FOREIGN KEY (subcategory_id, category_id) REFERENCES public.subcategories(id, category_id) ON DELETE RESTRICT;


--
-- Name: subcategories fk_subcategories_category; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.subcategories
    ADD CONSTRAINT fk_subcategories_category FOREIGN KEY (category_id) REFERENCES public.categories(id) ON DELETE RESTRICT;


--
-- Name: system_announcements fk_system_announcements_created_by; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_announcements
    ADD CONSTRAINT fk_system_announcements_created_by FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: system_announcements fk_system_announcements_target_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_announcements
    ADD CONSTRAINT fk_system_announcements_target_user FOREIGN KEY (target_user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_disputes request_disputes_appeal_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT request_disputes_appeal_requested_by_fkey FOREIGN KEY (appeal_requested_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: request_disputes request_disputes_appeal_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.request_disputes
    ADD CONSTRAINT request_disputes_appeal_reviewer_id_fkey FOREIGN KEY (appeal_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: safety_report_events safety_report_events_actor_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_report_events
    ADD CONSTRAINT safety_report_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: safety_report_events safety_report_events_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_report_events
    ADD CONSTRAINT safety_report_events_report_id_fkey FOREIGN KEY (report_id) REFERENCES public.safety_reports(id) ON DELETE RESTRICT;


--
-- Name: safety_reports safety_reports_assigned_admin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_assigned_admin_id_fkey FOREIGN KEY (assigned_admin_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: safety_reports safety_reports_reporter_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: safety_reports safety_reports_resolved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: safety_reports safety_reports_target_provider_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_target_provider_id_fkey FOREIGN KEY (target_provider_id) REFERENCES public.provider_profiles(id) ON DELETE SET NULL;


--
-- Name: safety_reports safety_reports_target_service_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_target_service_id_fkey FOREIGN KEY (target_service_id) REFERENCES public.services(id) ON DELETE SET NULL;


--
-- Name: safety_reports safety_reports_target_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.safety_reports
    ADD CONSTRAINT safety_reports_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: service_requests service_requests_agreement_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT service_requests_agreement_approved_by_fkey FOREIGN KEY (agreement_approved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: service_requests service_requests_agreement_proposed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT service_requests_agreement_proposed_by_fkey FOREIGN KEY (agreement_proposed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: service_requests service_requests_completed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.service_requests
    ADD CONSTRAINT service_requests_completed_by_fkey FOREIGN KEY (completed_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_appeal_reviewer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_appeal_reviewer_id_fkey FOREIGN KEY (appeal_reviewer_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_decision_maker_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_decision_maker_id_fkey FOREIGN KEY (decision_maker_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: trust_violation_ledger trust_violation_ledger_related_dispute_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_related_dispute_id_fkey FOREIGN KEY (related_dispute_id) REFERENCES public.request_disputes(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_related_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_related_request_id_fkey FOREIGN KEY (related_request_id) REFERENCES public.service_requests(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_related_safety_report_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_related_safety_report_id_fkey FOREIGN KEY (related_safety_report_id) REFERENCES public.safety_reports(id) ON DELETE SET NULL;


--
-- Name: trust_violation_ledger trust_violation_ledger_reverses_entry_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_reverses_entry_id_fkey FOREIGN KEY (reverses_entry_id) REFERENCES public.trust_violation_ledger(id) ON DELETE RESTRICT;


--
-- Name: trust_violation_ledger trust_violation_ledger_subject_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trust_violation_ledger
    ADD CONSTRAINT trust_violation_ledger_subject_user_id_fkey FOREIGN KEY (subject_user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: user_trust_restrictions user_trust_restrictions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_trust_restrictions
    ADD CONSTRAINT user_trust_restrictions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: user_trust_restrictions user_trust_restrictions_lifted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_trust_restrictions
    ADD CONSTRAINT user_trust_restrictions_lifted_by_fkey FOREIGN KEY (lifted_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: user_trust_restrictions user_trust_restrictions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_trust_restrictions
    ADD CONSTRAINT user_trust_restrictions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE RESTRICT;


--
-- Name: admin_roles Admins can delete admin_roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can delete admin_roles" ON public.admin_roles FOR DELETE TO dalilak_member USING (public.is_super_admin());


--
-- Name: admin_roles Admins can insert admin_roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can insert admin_roles" ON public.admin_roles FOR INSERT TO dalilak_member WITH CHECK (public.is_super_admin());


--
-- Name: admin_roles Admins can update admin_roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can update admin_roles" ON public.admin_roles FOR UPDATE TO dalilak_member USING (public.is_super_admin()) WITH CHECK (public.is_super_admin());


--
-- Name: admin_roles Admins can view admin_roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can view admin_roles" ON public.admin_roles FOR SELECT TO dalilak_member USING ((((( SELECT app_private.actor_id() AS uid) = user_id) AND public.is_active_admin()) OR public.is_super_admin()));


--
-- Name: admin_activity_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_activity_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_activity_logs admin_activity_logs_select_audit_read; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_activity_logs_select_audit_read ON public.admin_activity_logs FOR SELECT TO dalilak_member USING (public.has_admin_permission('audit:read'::text));


--
-- Name: admin_audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: admin_audit_logs admin_audit_logs_insert_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_audit_logs_insert_admin ON public.admin_audit_logs FOR INSERT TO dalilak_member WITH CHECK ((public.is_active_admin() AND (admin_id = ( SELECT app_private.actor_id() AS uid))));


--
-- Name: admin_audit_logs admin_audit_logs_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY admin_audit_logs_select_admin ON public.admin_audit_logs FOR SELECT TO dalilak_member USING ((public.has_admin_permission('audit:read'::text) OR public.has_admin_permission('users:read'::text)));


--
-- Name: admin_roles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.admin_roles ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_usage_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_usage_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_usage_logs ai_usage_logs_select_own_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY ai_usage_logs_select_own_or_admin ON public.ai_usage_logs FOR SELECT TO dalilak_member USING ((((( SELECT app_private.actor_id() AS uid) = user_id) AND public.is_account_active(( SELECT app_private.actor_id() AS uid))) OR public.is_active_admin()));


--
-- Name: categories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;

--
-- Name: categories categories_delete_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_delete_admin_only ON public.categories FOR DELETE TO dalilak_member USING (public.has_admin_permission('categories:manage'::text));


--
-- Name: categories categories_insert_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_insert_admin_only ON public.categories FOR INSERT TO dalilak_member WITH CHECK (public.has_admin_permission('categories:manage'::text));


--
-- Name: categories categories_select_public_active_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_select_public_active_anon ON public.categories FOR SELECT TO dalilak_guest USING ((is_active = true));


--
-- Name: categories categories_select_public_active_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_select_public_active_or_staff ON public.categories FOR SELECT TO dalilak_member USING (((is_active = true) OR public.is_moderator_or_admin()));


--
-- Name: categories categories_update_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY categories_update_admin_only ON public.categories FOR UPDATE TO dalilak_member USING (public.has_admin_permission('categories:manage'::text)) WITH CHECK (public.has_admin_permission('categories:manage'::text));


--
-- Name: dispute_case_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dispute_case_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: dispute_case_entries dispute_case_entries_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dispute_case_entries_select_authorized ON public.dispute_case_entries FOR SELECT TO dalilak_member USING ((public.has_admin_permission('disputes:read'::text) OR ((visibility = 'participants_and_admins'::text) AND public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM ((public.request_disputes d
     JOIN public.service_requests sr ON ((sr.id = d.request_id)))
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((d.id = dispute_case_entries.dispute_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))))));


--
-- Name: dispute_case_evidence; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.dispute_case_evidence ENABLE ROW LEVEL SECURITY;

--
-- Name: dispute_case_evidence dispute_case_evidence_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY dispute_case_evidence_select_authorized ON public.dispute_case_evidence FOR SELECT TO dalilak_member USING ((public.has_admin_permission('disputes:read'::text) OR ((visibility = 'participants_and_admins'::text) AND public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM (public.service_requests sr
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((sr.id = dispute_case_evidence.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))))));


--
-- Name: email_otp_challenges; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.email_otp_challenges ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_identity_audit_logs identity_audit_select_reviewer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY identity_audit_select_reviewer ON public.provider_identity_audit_logs FOR SELECT TO dalilak_member USING (public.has_identity_review_permission());


--
-- Name: provider_identity_documents identity_documents_select_reviewer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY identity_documents_select_reviewer ON public.provider_identity_documents FOR SELECT TO dalilak_member USING (public.has_identity_review_permission());


--
-- Name: provider_identity_screening_jobs identity_jobs_select_reviewer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY identity_jobs_select_reviewer ON public.provider_identity_screening_jobs FOR SELECT TO dalilak_member USING (public.has_identity_review_permission());


--
-- Name: provider_identity_submissions identity_submissions_select_reviewer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY identity_submissions_select_reviewer ON public.provider_identity_submissions FOR SELECT TO dalilak_member USING (public.has_identity_review_permission());


--
-- Name: locations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.locations ENABLE ROW LEVEL SECURITY;

--
-- Name: locations locations_delete_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_delete_admin_only ON public.locations FOR DELETE TO dalilak_member USING (public.has_admin_permission('locations:manage'::text));


--
-- Name: locations locations_insert_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_insert_admin_only ON public.locations FOR INSERT TO dalilak_member WITH CHECK (public.has_admin_permission('locations:manage'::text));


--
-- Name: locations locations_select_public_active_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_select_public_active_anon ON public.locations FOR SELECT TO dalilak_guest USING ((is_active = true));


--
-- Name: locations locations_select_public_active_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_select_public_active_or_staff ON public.locations FOR SELECT TO dalilak_member USING (((is_active = true) OR public.is_moderator_or_admin()));


--
-- Name: locations locations_update_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY locations_update_admin_only ON public.locations FOR UPDATE TO dalilak_member USING (public.has_admin_permission('locations:manage'::text)) WITH CHECK (public.has_admin_permission('locations:manage'::text));


--
-- Name: notifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;

--
-- Name: notifications notifications_delete_recipient; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_delete_recipient ON public.notifications FOR DELETE TO dalilak_member USING ((recipient_id = ( SELECT app_private.actor_id() AS uid)));


--
-- Name: notifications notifications_select_recipient; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_select_recipient ON public.notifications FOR SELECT TO dalilak_member USING ((recipient_id = ( SELECT app_private.actor_id() AS uid)));


--
-- Name: notifications notifications_update_recipient; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY notifications_update_recipient ON public.notifications FOR UPDATE TO dalilak_member USING ((recipient_id = ( SELECT app_private.actor_id() AS uid))) WITH CHECK ((recipient_id = ( SELECT app_private.actor_id() AS uid)));


--
-- Name: payment_receipt_audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_receipt_audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_receipt_audit_logs payment_receipt_audit_logs_select_participants_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_receipt_audit_logs_select_participants_or_staff ON public.payment_receipt_audit_logs FOR SELECT TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = payment_receipt_audit_logs.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
           FROM public.provider_profiles pp
          WHERE ((pp.id = sr.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))))) OR public.can_read_admin_payments()));


--
-- Name: payment_receipts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.payment_receipts ENABLE ROW LEVEL SECURITY;

--
-- Name: payment_receipts payment_receipts_insert_customer_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_receipts_insert_customer_only ON public.payment_receipts FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (customer_id = ( SELECT app_private.actor_id() AS uid)) AND (uploaded_by = ( SELECT app_private.actor_id() AS uid)) AND (status = 'pending_review'::text) AND (EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = payment_receipts.request_id) AND (sr.customer_id = ( SELECT app_private.actor_id() AS uid)) AND (sr.provider_id = payment_receipts.provider_id) AND (sr.status = ANY (ARRAY['accepted'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text])) AND (sr.agreement_status = 'approved'::text) AND (sr.agreement_is_free = false))))));


--
-- Name: payment_receipts payment_receipts_select_participants_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY payment_receipts_select_participants_or_staff ON public.payment_receipts FOR SELECT TO dalilak_member USING (((customer_id = ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = payment_receipts.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.can_read_admin_requests() OR public.has_admin_permission('payments:read'::text)));


--
-- Name: platform_setting_audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_setting_audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_setting_audit_logs platform_setting_audit_logs_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_setting_audit_logs_select_admin ON public.platform_setting_audit_logs FOR SELECT TO dalilak_member USING (public.is_active_admin());


--
-- Name: platform_settings; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.platform_settings ENABLE ROW LEVEL SECURITY;

--
-- Name: platform_settings platform_settings_insert_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_settings_insert_admin ON public.platform_settings FOR INSERT TO dalilak_member WITH CHECK ((public.can_manage_platform_settings() AND ((key <> ALL (ARRAY['trust_enforcement_policy'::text, 'dispute_resolution_policy'::text, 'identity_verification_policy'::text])) OR public.is_super_admin())));


--
-- Name: platform_settings platform_settings_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_settings_select_admin ON public.platform_settings FOR SELECT TO dalilak_member USING (((key = 'operations_policy'::text) OR public.is_active_admin()));


--
-- Name: platform_settings platform_settings_select_public_operations_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_settings_select_public_operations_anon ON public.platform_settings FOR SELECT TO dalilak_guest USING ((key = 'operations_policy'::text));


--
-- Name: platform_settings platform_settings_update_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY platform_settings_update_admin ON public.platform_settings FOR UPDATE TO dalilak_member USING ((public.can_manage_platform_settings() AND ((key <> ALL (ARRAY['trust_enforcement_policy'::text, 'dispute_resolution_policy'::text, 'identity_verification_policy'::text])) OR public.is_super_admin()))) WITH CHECK ((public.can_manage_platform_settings() AND ((key <> ALL (ARRAY['trust_enforcement_policy'::text, 'dispute_resolution_policy'::text, 'identity_verification_policy'::text])) OR public.is_super_admin())));


--
-- Name: portfolio_items; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.portfolio_items ENABLE ROW LEVEL SECURITY;

--
-- Name: portfolio_items portfolio_items_delete_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_delete_owner ON public.portfolio_items FOR DELETE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.is_active_admin()));


--
-- Name: portfolio_items portfolio_items_insert_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_insert_owner ON public.portfolio_items FOR INSERT TO dalilak_member WITH CHECK ((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))));


--
-- Name: portfolio_items portfolio_items_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_restrict_suspended_delete ON public.portfolio_items AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: portfolio_items portfolio_items_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_restrict_suspended_insert ON public.portfolio_items AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: portfolio_items portfolio_items_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_restrict_suspended_update ON public.portfolio_items AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: portfolio_items portfolio_items_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_select ON public.portfolio_items FOR SELECT TO dalilak_member USING ((((is_published = true) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.is_published = true))))) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.is_moderator_or_admin()));


--
-- Name: portfolio_items portfolio_items_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_select_anon ON public.portfolio_items FOR SELECT TO dalilak_guest USING (((is_published = true) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.is_published = true))))));


--
-- Name: portfolio_items portfolio_items_update_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY portfolio_items_update_owner ON public.portfolio_items FOR UPDATE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.is_moderator_or_admin())) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = portfolio_items.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.is_moderator_or_admin()));


--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_delete_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_delete_admin_only ON public.profiles FOR DELETE TO dalilak_member USING (public.is_super_admin());


--
-- Name: profiles profiles_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_insert_own ON public.profiles FOR INSERT TO dalilak_member WITH CHECK (((( SELECT app_private.actor_id() AS uid) = id) AND (role = 'user'::public.platform_role) AND (is_active = true)));


--
-- Name: profiles profiles_restrict_suspended_self_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_restrict_suspended_self_update ON public.profiles AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: profiles profiles_select_own_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_own_or_staff ON public.profiles FOR SELECT TO dalilak_member USING (((( SELECT app_private.actor_id() AS uid) = id) OR public.is_active_admin() OR public.is_moderator_or_admin()));


--
-- Name: profiles profiles_update_own_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_own_or_admin ON public.profiles FOR UPDATE TO dalilak_member USING (((( SELECT app_private.actor_id() AS uid) = id) OR public.has_admin_permission('users:manage'::text))) WITH CHECK (((( SELECT app_private.actor_id() AS uid) = id) OR public.has_admin_permission('users:manage'::text)));


--
-- Name: provider_favorites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_favorites ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_favorites provider_favorites_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_favorites_delete_own ON public.provider_favorites FOR DELETE TO dalilak_member USING (((user_id = ( SELECT app_private.actor_id() AS uid)) AND public.is_account_active(( SELECT app_private.actor_id() AS uid))));


--
-- Name: provider_favorites provider_favorites_insert_own_eligible_provider; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_favorites_insert_own_eligible_provider ON public.provider_favorites FOR INSERT TO dalilak_member WITH CHECK (((user_id = ( SELECT app_private.actor_id() AS uid)) AND public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_favorites.provider_id) AND (pp.is_published = true) AND (pp.user_id <> ( SELECT app_private.actor_id() AS uid)) AND app_private.is_account_active(pp.user_id))))));


--
-- Name: provider_favorites provider_favorites_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_favorites_select_own ON public.provider_favorites FOR SELECT TO dalilak_member USING (((user_id = ( SELECT app_private.actor_id() AS uid)) AND public.is_account_active(( SELECT app_private.actor_id() AS uid))));


--
-- Name: provider_identity_audit_logs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_identity_audit_logs ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_identity_documents; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_identity_documents ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_identity_screening_jobs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_identity_screening_jobs ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_identity_submissions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_identity_submissions ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_payment_methods; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_payment_methods ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_payment_methods provider_payment_methods_delete_owner_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_payment_methods_delete_owner_or_admin ON public.provider_payment_methods FOR DELETE TO dalilak_member USING (((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_payment_methods.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))) OR public.is_admin()));


--
-- Name: provider_payment_methods provider_payment_methods_insert_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_payment_methods_insert_owner ON public.provider_payment_methods FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_payment_methods.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))));


--
-- Name: provider_payment_methods provider_payment_methods_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_payment_methods_select_authorized ON public.provider_payment_methods FOR SELECT TO dalilak_member USING ((public.can_read_admin_payments() OR public.has_admin_permission('providers:read'::text) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_payment_methods.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR ((is_active = true) AND (EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.provider_id = provider_payment_methods.provider_id) AND (sr.customer_id = ( SELECT app_private.actor_id() AS uid)) AND (sr.agreement_is_free = false) AND (sr.status = ANY (ARRAY['accepted'::text, 'in_progress'::text, 'delivered'::text, 'revision_requested'::text, 'completed'::text])) AND ((sr.agreement_status = 'approved'::text) OR ((sr.agreement_status = 'not_set'::text) AND (sr.status = ANY (ARRAY['in_progress'::text, 'delivered'::text, 'revision_requested'::text, 'completed'::text]))))))))));


--
-- Name: provider_payment_methods provider_payment_methods_update_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_payment_methods_update_owner ON public.provider_payment_methods FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_payment_methods.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = provider_payment_methods.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))));


--
-- Name: provider_profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.provider_profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: provider_profiles provider_profiles_insert_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_insert_owner ON public.provider_profiles FOR INSERT TO dalilak_member WITH CHECK (((user_id = ( SELECT app_private.actor_id() AS uid)) AND app_private.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (is_published = false) AND (verification_status = 'unverified'::public.provider_verification_status) AND (verified_at IS NULL) AND (verified_by IS NULL) AND (verification_notes IS NULL) AND (rejection_reason IS NULL) AND (identity_verification_status = 'not_submitted'::text) AND (identity_verified_at IS NULL) AND (identity_submission_id IS NULL) AND (provider_terms_accepted_at IS NULL) AND (provider_terms_version IS NULL) AND (service_creation_restricted = false) AND (service_publication_restricted = false) AND (service_restriction_reason IS NULL) AND (service_restricted_at IS NULL) AND (service_restricted_by IS NULL)));


--
-- Name: provider_profiles provider_profiles_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_restrict_suspended_delete ON public.provider_profiles AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: provider_profiles provider_profiles_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_restrict_suspended_insert ON public.provider_profiles AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: provider_profiles provider_profiles_restrict_suspended_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_restrict_suspended_select ON public.provider_profiles AS RESTRICTIVE FOR SELECT TO dalilak_member USING (((user_id = ( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin() OR public.is_moderator_or_admin() OR app_private.is_account_active(user_id)));


--
-- Name: provider_profiles provider_profiles_restrict_suspended_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_restrict_suspended_select_anon ON public.provider_profiles AS RESTRICTIVE FOR SELECT TO dalilak_guest USING ((EXISTS ( SELECT 1
   FROM public.public_profiles pub
  WHERE (pub.id = provider_profiles.user_id))));


--
-- Name: provider_profiles provider_profiles_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_restrict_suspended_update ON public.provider_profiles AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: provider_profiles provider_profiles_select_published_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_select_published_anon ON public.provider_profiles FOR SELECT TO dalilak_guest USING ((is_published = true));


--
-- Name: provider_profiles provider_profiles_select_published_or_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_select_published_or_owner_or_staff ON public.provider_profiles FOR SELECT TO dalilak_member USING (((is_published = true) OR (user_id = ( SELECT app_private.actor_id() AS uid)) OR public.can_read_admin_providers() OR public.is_moderator_or_admin()));


--
-- Name: provider_profiles provider_profiles_update_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY provider_profiles_update_owner_or_staff ON public.provider_profiles FOR UPDATE TO dalilak_member USING (((user_id = ( SELECT app_private.actor_id() AS uid)) OR public.has_admin_permission('providers:verify'::text) OR public.has_admin_permission('providers:manage'::text))) WITH CHECK (((user_id = ( SELECT app_private.actor_id() AS uid)) OR public.has_admin_permission('providers:verify'::text) OR public.has_admin_permission('providers:manage'::text)));


--
-- Name: qualifications; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.qualifications ENABLE ROW LEVEL SECURITY;

--
-- Name: qualifications qualifications_delete_provider_owner_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_delete_provider_owner_or_admin ON public.qualifications FOR DELETE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = qualifications.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.is_active_admin() OR public.is_admin()));


--
-- Name: qualifications qualifications_insert_provider_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_insert_provider_owner ON public.qualifications FOR INSERT TO dalilak_member WITH CHECK (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = qualifications.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) AND (verification_status = 'pending'::public.qualification_verification_status) AND (verified_at IS NULL) AND (verified_by IS NULL) AND (rejection_reason IS NULL)));


--
-- Name: qualifications qualifications_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_restrict_suspended_delete ON public.qualifications AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: qualifications qualifications_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_restrict_suspended_insert ON public.qualifications AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: qualifications qualifications_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_restrict_suspended_update ON public.qualifications AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: qualifications qualifications_select_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_select_owner_or_staff ON public.qualifications FOR SELECT TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = qualifications.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.can_read_admin_providers() OR public.is_moderator_or_admin()));


--
-- Name: qualifications qualifications_update_provider_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY qualifications_update_provider_owner_or_staff ON public.qualifications FOR UPDATE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = qualifications.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.has_admin_permission('providers:verify'::text))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = qualifications.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.has_admin_permission('providers:verify'::text)));


--
-- Name: request_chat_read_states; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_chat_read_states ENABLE ROW LEVEL SECURITY;

--
-- Name: request_chat_read_states request_chat_read_states_select_participants_open_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_chat_read_states_select_participants_open_only ON public.request_chat_read_states FOR SELECT TO dalilak_member USING ((public.is_active_request_chat_participant(request_id) AND (EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = request_chat_read_states.request_id) AND public.is_open_order_chat_status(sr.status))))));


--
-- Name: request_deadline_extensions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_deadline_extensions ENABLE ROW LEVEL SECURITY;

--
-- Name: request_deadline_extensions request_deadline_extensions_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_deadline_extensions_select_authorized ON public.request_deadline_extensions FOR SELECT TO dalilak_member USING ((public.can_read_admin_requests() OR public.can_read_admin_payments() OR (EXISTS ( SELECT 1
   FROM (public.service_requests sr
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((sr.id = request_deadline_extensions.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))));


--
-- Name: request_deadline_reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_deadline_reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: request_deadline_reminders request_deadline_reminders_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_deadline_reminders_select_admin ON public.request_deadline_reminders FOR SELECT TO dalilak_member USING (public.can_read_admin_requests());


--
-- Name: request_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: request_deliveries request_deliveries_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_deliveries_select_authorized ON public.request_deliveries FOR SELECT TO dalilak_member USING ((public.can_read_admin_requests() OR public.can_read_admin_payments() OR (EXISTS ( SELECT 1
   FROM (public.service_requests sr
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((sr.id = request_deliveries.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))));


--
-- Name: request_delivery_files; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_delivery_files ENABLE ROW LEVEL SECURITY;

--
-- Name: request_delivery_files request_delivery_files_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_delivery_files_select_authorized ON public.request_delivery_files FOR SELECT TO dalilak_member USING ((public.can_read_admin_requests() OR public.can_read_admin_payments() OR (EXISTS ( SELECT 1
   FROM (public.service_requests sr
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((sr.id = request_delivery_files.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))));


--
-- Name: request_disputes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_disputes ENABLE ROW LEVEL SECURITY;

--
-- Name: request_disputes request_disputes_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_disputes_select_authorized ON public.request_disputes FOR SELECT TO dalilak_member USING ((public.has_admin_permission('disputes:read'::text) OR (public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM (public.service_requests sr
     LEFT JOIN public.provider_profiles pp ON ((pp.id = sr.provider_id)))
  WHERE ((sr.id = request_disputes.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))))));


--
-- Name: request_messages; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_messages ENABLE ROW LEVEL SECURITY;

--
-- Name: request_messages request_messages_select_participants_open_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_messages_select_participants_open_only ON public.request_messages FOR SELECT TO dalilak_member USING ((public.is_active_request_chat_participant(request_id) AND (EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = request_messages.request_id) AND public.is_open_order_chat_status(sr.status))))));


--
-- Name: request_status_history; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.request_status_history ENABLE ROW LEVEL SECURITY;

--
-- Name: request_status_history request_status_history_select_participants_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY request_status_history_select_participants_or_staff ON public.request_status_history FOR SELECT TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = request_status_history.request_id) AND ((sr.customer_id = ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
           FROM public.provider_profiles pp
          WHERE ((pp.id = sr.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))))) OR public.can_read_admin_requests() OR public.can_read_admin_payments()));


--
-- Name: reviews; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;

--
-- Name: reviews reviews_delete_customer_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_delete_customer_or_admin ON public.reviews FOR DELETE TO dalilak_member USING (((customer_id = ( SELECT app_private.actor_id() AS uid)) OR public.has_admin_permission('reviews:manage'::text)));


--
-- Name: reviews reviews_insert_customer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_insert_customer ON public.reviews FOR INSERT TO dalilak_member WITH CHECK (((customer_id = ( SELECT app_private.actor_id() AS uid)) AND (service_request_id IS NOT NULL) AND (moderated_by IS NULL) AND (moderated_at IS NULL) AND (moderation_reason IS NULL) AND (NOT (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = reviews.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))) AND (EXISTS ( SELECT 1
   FROM public.service_requests sr
  WHERE ((sr.id = reviews.service_request_id) AND (sr.customer_id = ( SELECT app_private.actor_id() AS uid)) AND (sr.provider_id = reviews.provider_id) AND (sr.status = 'completed'::text))))));


--
-- Name: reviews reviews_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_restrict_suspended_delete ON public.reviews AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: reviews reviews_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_restrict_suspended_insert ON public.reviews AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: reviews reviews_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_restrict_suspended_update ON public.reviews AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: reviews reviews_select_public; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_select_public ON public.reviews FOR SELECT TO dalilak_member USING (((is_visible = true) OR (customer_id = ( SELECT app_private.actor_id() AS uid)) OR public.can_read_admin_reviews()));


--
-- Name: reviews reviews_select_public_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_select_public_anon ON public.reviews FOR SELECT TO dalilak_guest USING ((is_visible = true));


--
-- Name: reviews reviews_update_customer_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY reviews_update_customer_or_admin ON public.reviews FOR UPDATE TO dalilak_member USING (((customer_id = ( SELECT app_private.actor_id() AS uid)) OR public.has_admin_permission('reviews:manage'::text))) WITH CHECK (((customer_id = ( SELECT app_private.actor_id() AS uid)) OR public.has_admin_permission('reviews:manage'::text)));


--
-- Name: safety_report_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.safety_report_events ENABLE ROW LEVEL SECURITY;

--
-- Name: safety_report_events safety_report_events_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY safety_report_events_select_authorized ON public.safety_report_events FOR SELECT TO dalilak_member USING ((public.has_admin_permission('reports:read'::text) OR ((visibility = 'reporter_and_admins'::text) AND public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.safety_reports sr
  WHERE ((sr.id = safety_report_events.report_id) AND (sr.reporter_id = ( SELECT app_private.actor_id() AS uid))))))));


--
-- Name: safety_reports; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.safety_reports ENABLE ROW LEVEL SECURITY;

--
-- Name: safety_reports safety_reports_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY safety_reports_select_authorized ON public.safety_reports FOR SELECT TO dalilak_member USING ((public.has_admin_permission('reports:read'::text) OR ((reporter_id = ( SELECT app_private.actor_id() AS uid)) AND public.is_account_active(( SELECT app_private.actor_id() AS uid)))));


--
-- Name: service_requests; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.service_requests ENABLE ROW LEVEL SECURITY;

--
-- Name: service_requests service_requests_insert_customer; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_insert_customer ON public.service_requests FOR INSERT TO dalilak_member WITH CHECK (((customer_id = ( SELECT app_private.actor_id() AS uid)) AND (status = 'pending'::text) AND (NOT (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = service_requests.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))))));


--
-- Name: service_requests service_requests_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_restrict_suspended_delete ON public.service_requests AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: service_requests service_requests_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_restrict_suspended_insert ON public.service_requests AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((app_private.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = service_requests.provider_id) AND app_private.is_account_active(pp.user_id))))));


--
-- Name: service_requests service_requests_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_restrict_suspended_update ON public.service_requests AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: service_requests service_requests_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_select ON public.service_requests FOR SELECT TO dalilak_member USING (((customer_id = ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = service_requests.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.can_read_admin_requests()));


--
-- Name: service_requests service_requests_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY service_requests_update ON public.service_requests FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (status = 'pending'::text) AND ((customer_id = ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = service_requests.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)))))))) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (((customer_id = ( SELECT app_private.actor_id() AS uid)) AND (status = 'cancelled'::text)) OR ((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = service_requests.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) AND (status = ANY (ARRAY['accepted'::text, 'rejected'::text]))))));


--
-- Name: services; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.services ENABLE ROW LEVEL SECURITY;

--
-- Name: services services_delete_provider_owner_or_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_delete_provider_owner_or_admin ON public.services FOR DELETE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.has_admin_permission('services:manage'::text)));


--
-- Name: services services_insert_provider_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_insert_provider_owner ON public.services FOR INSERT TO dalilak_member WITH CHECK ((app_private.is_account_active(( SELECT app_private.actor_id() AS uid)) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid)) AND (pp.identity_verification_status = 'approved'::text) AND (pp.provider_terms_accepted_at IS NOT NULL) AND (pp.service_creation_restricted = false))))));


--
-- Name: services services_restrict_suspended_delete; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_restrict_suspended_delete ON public.services AS RESTRICTIVE FOR DELETE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: services services_restrict_suspended_insert; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_restrict_suspended_insert ON public.services AS RESTRICTIVE FOR INSERT TO dalilak_member WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: services services_restrict_suspended_select; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_restrict_suspended_select ON public.services AS RESTRICTIVE FOR SELECT TO dalilak_member USING ((public.can_read_admin_services() OR public.is_active_admin() OR app_private.has_customer_request_for_service(id, ( SELECT app_private.actor_id() AS uid)) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND ((pp.user_id = ( SELECT app_private.actor_id() AS uid)) OR app_private.is_account_active(pp.user_id)))))));


--
-- Name: services services_restrict_suspended_select_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_restrict_suspended_select_anon ON public.services AS RESTRICTIVE FOR SELECT TO dalilak_guest USING ((EXISTS ( SELECT 1
   FROM (public.provider_profiles pp
     JOIN public.public_profiles pub ON ((pub.id = pp.user_id)))
  WHERE (pp.id = services.provider_id))));


--
-- Name: services services_restrict_suspended_update; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_restrict_suspended_update ON public.services AS RESTRICTIVE FOR UPDATE TO dalilak_member USING ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin())) WITH CHECK ((public.is_account_active(( SELECT app_private.actor_id() AS uid)) OR public.is_active_admin()));


--
-- Name: services services_select_active_published_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_select_active_published_anon ON public.services FOR SELECT TO dalilak_guest USING (((status = 'published'::public.service_publication_status) AND (is_active = true) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.is_published = true) AND (pp.service_publication_restricted = false) AND app_private.is_account_active(pp.user_id))))));


--
-- Name: services services_select_active_published_or_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_select_active_published_or_owner_or_staff ON public.services FOR SELECT TO dalilak_member USING ((((status = 'published'::public.service_publication_status) AND (is_active = true) AND (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.is_published = true) AND (pp.service_publication_restricted = false))))) OR (EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR app_private.has_customer_request_for_service(id, ( SELECT app_private.actor_id() AS uid)) OR public.can_read_admin_services()));


--
-- Name: services services_update_provider_owner_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY services_update_provider_owner_or_staff ON public.services FOR UPDATE TO dalilak_member USING (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.has_admin_permission('services:manage'::text))) WITH CHECK (((EXISTS ( SELECT 1
   FROM public.provider_profiles pp
  WHERE ((pp.id = services.provider_id) AND (pp.user_id = ( SELECT app_private.actor_id() AS uid))))) OR public.has_admin_permission('services:manage'::text)));


--
-- Name: subcategories; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.subcategories ENABLE ROW LEVEL SECURITY;

--
-- Name: subcategories subcategories_delete_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subcategories_delete_admin_only ON public.subcategories FOR DELETE TO dalilak_member USING (public.has_admin_permission('categories:manage'::text));


--
-- Name: subcategories subcategories_insert_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subcategories_insert_admin_only ON public.subcategories FOR INSERT TO dalilak_member WITH CHECK (public.has_admin_permission('categories:manage'::text));


--
-- Name: subcategories subcategories_select_public_active_anon; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subcategories_select_public_active_anon ON public.subcategories FOR SELECT TO dalilak_guest USING (((is_active = true) AND (EXISTS ( SELECT 1
   FROM public.categories c
  WHERE ((c.id = subcategories.category_id) AND (c.is_active = true))))));


--
-- Name: subcategories subcategories_select_public_active_or_staff; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subcategories_select_public_active_or_staff ON public.subcategories FOR SELECT TO dalilak_member USING ((((is_active = true) AND (EXISTS ( SELECT 1
   FROM public.categories c
  WHERE ((c.id = subcategories.category_id) AND (c.is_active = true))))) OR public.is_moderator_or_admin()));


--
-- Name: subcategories subcategories_update_admin_only; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY subcategories_update_admin_only ON public.subcategories FOR UPDATE TO dalilak_member USING (public.has_admin_permission('categories:manage'::text)) WITH CHECK (public.has_admin_permission('categories:manage'::text));


--
-- Name: system_announcements; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.system_announcements ENABLE ROW LEVEL SECURITY;

--
-- Name: system_announcements system_announcements_select_admin; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY system_announcements_select_admin ON public.system_announcements FOR SELECT TO dalilak_member USING ((public.has_admin_permission('settings:read'::text) OR public.has_admin_permission('settings:manage'::text)));


--
-- Name: trust_violation_ledger; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.trust_violation_ledger ENABLE ROW LEVEL SECURITY;

--
-- Name: trust_violation_ledger trust_violation_ledger_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY trust_violation_ledger_select_authorized ON public.trust_violation_ledger FOR SELECT TO dalilak_member USING (public.has_admin_permission('trust:read'::text));


--
-- Name: user_trust_restrictions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_trust_restrictions ENABLE ROW LEVEL SECURITY;

--
-- Name: user_trust_restrictions user_trust_restrictions_select_authorized; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY user_trust_restrictions_select_authorized ON public.user_trust_restrictions FOR SELECT TO dalilak_member USING (public.has_admin_permission('trust:read'::text));
REVOKE ALL ON ALL TABLES IN SCHEMA public, app_private FROM PUBLIC;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public, app_private FROM PUBLIC;
REVOKE EXECUTE ON ALL FUNCTIONS IN SCHEMA public, app_private FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO dalilak_guest;
GRANT SELECT ON public.categories, public.subcategories, public.locations TO dalilak_guest;
SET LOCAL check_function_bodies = true;
