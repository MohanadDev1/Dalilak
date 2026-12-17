-- T-DB-02: Live PostgreSQL 17 immutability & composite FK constraint verification.
-- Executed as dalilak_owner inside a rolled-back transaction so ZERO synthetic rows persist.
\set ON_ERROR_STOP on
BEGIN;

DO $t_db_02$
DECLARE
    v_cat_a uuid;
    v_cat_b uuid;
    v_sub_a uuid;
    v_user_id uuid := gen_random_uuid();
    v_provider_id uuid := gen_random_uuid();
    v_audit_id uuid;
    v_activity_id uuid;
    v_setting_key text;
    v_setting_audit_id uuid;
    v_expected_triggers text[] := ARRAY[
        'trg_prevent_admin_activity_log_mutation',
        'trg_prevent_admin_audit_log_mutation',
        'trg_prevent_platform_setting_audit_mutation',
        'trg_prevent_payment_audit_mutation',
        'trg_prevent_request_status_history_mutation',
        'trg_guard_identity_audit_immutable',
        'trg_guard_dispute_case_entries_immutable',
        'trg_guard_dispute_case_evidence_immutable',
        'trg_guard_safety_report_events_immutable',
        'trg_guard_trust_violation_ledger_immutable'
    ];
    v_trg text;
    v_failed boolean;
BEGIN
    IF current_database() NOT IN ('dalilak_local', 'dalilak_test') THEN
        RAISE EXCEPTION 'T-DB-02 must only run on disposable local databases (dalilak_local/dalilak_test).';
    END IF;

    -- 1. Verify all 3 business sequences exist
    IF (SELECT count(*) FROM pg_sequences WHERE schemaname = 'public'
        AND sequencename IN ('dispute_case_number_seq', 'safety_report_number_seq', 'trust_violation_code_seq')) <> 3 THEN
        RAISE EXCEPTION 'T-DB-01/02: Missing required PostgreSQL sequences.';
    END IF;

    -- 2. Verify all 9 native enums exist
    IF (SELECT count(*) FROM pg_type t JOIN pg_namespace n ON n.oid = t.typnamespace
        WHERE n.nspname = 'public' AND t.typtype = 'e') <> 9 THEN
        RAISE EXCEPTION 'T-DB-01/02: Expected 9 native enum types in public schema.';
    END IF;

    -- 3. Verify all 10 immutability triggers exist and are enabled
    FOREACH v_trg IN ARRAY v_expected_triggers LOOP
        IF NOT EXISTS (
            SELECT 1 FROM pg_trigger t
            JOIN pg_class c ON c.oid = t.tgrelid
            WHERE c.relnamespace = 'public'::regnamespace
              AND t.tgname = v_trg
              AND t.tgenabled = 'O'
        ) THEN
            RAISE EXCEPTION 'T-DB-02: Missing or disabled immutability trigger: %', v_trg;
        END IF;
    END LOOP;

    -- 4. Verify composite FK fk_services_subcategory_category rejects mismatched (subcategory_id, category_id)
    SELECT c.id, s.id INTO v_cat_a, v_sub_a
    FROM public.categories c
    JOIN public.subcategories s ON s.category_id = c.id
    WHERE c.is_active = true
    LIMIT 1;

    SELECT c.id INTO v_cat_b
    FROM public.categories c
    WHERE c.is_active = true AND c.id <> v_cat_a
    LIMIT 1;

    IF v_cat_a IS NULL OR v_sub_a IS NULL OR v_cat_b IS NULL THEN
        RAISE EXCEPTION 'T-DB-02: Seeded categories/subcategories required for composite FK verification.';
    END IF;

    INSERT INTO public.users (id, email, created_at, updated_at)
    VALUES (v_user_id, 't-db-02-synthetic@example.invalid', now(), now());

    INSERT INTO public.profiles (id, full_name, role, account_status, is_active)
    VALUES (v_user_id, 'Synthetic Constraint Test', 'user', 'active', true);

    INSERT INTO public.provider_profiles (id, user_id, display_name, slug, primary_category_id, is_published)
    VALUES (v_provider_id, v_user_id, 'Synthetic Provider', 'synthetic-t-db-02-provider', v_cat_a, false);

    v_failed := false;
    BEGIN
        INSERT INTO public.services (
            provider_id, category_id, subcategory_id, slug,
            title_ar, title_en, description_ar, pricing_model, price_amount
        )
        VALUES (
            v_provider_id, v_cat_b, v_sub_a, 'synthetic-composite-fk-check',
            'خدمة اختبار قيود', 'Synthetic Constraint Service', 'وصف اختباري للتحقق من المفتاح الأجنبي المركب',
            'fixed', 100.00
        );
    EXCEPTION WHEN foreign_key_violation THEN
        v_failed := true;
    END;

    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: Composite FK fk_services_subcategory_category allowed mismatched subcategory/category.';
    END IF;

    -- 5. Verify immutability triggers block UPDATE and DELETE on append-only audit tables
    INSERT INTO public.admin_activity_logs (admin_id, entity_type, entity_id, action_type, reason)
    VALUES (v_user_id, 'platform_setting', 't-db-02', 'synthetic_check', 'T-DB-02 immutability check')
    RETURNING id INTO v_activity_id;

    v_failed := false;
    BEGIN
        UPDATE public.admin_activity_logs SET reason = 'tampered' WHERE id = v_activity_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: admin_activity_logs allowed UPDATE.';
    END IF;

    v_failed := false;
    BEGIN
        DELETE FROM public.admin_activity_logs WHERE id = v_activity_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: admin_activity_logs allowed DELETE.';
    END IF;

    INSERT INTO public.admin_audit_logs (admin_id, target_user_id, action_type, previous_status, new_status, reason)
    VALUES (v_user_id, v_user_id, 'suspend_user', 'active', 'suspended', 'T-DB-02 immutability check')
    RETURNING id INTO v_audit_id;

    v_failed := false;
    BEGIN
        UPDATE public.admin_audit_logs SET reason = 'tampered' WHERE id = v_audit_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: admin_audit_logs allowed UPDATE.';
    END IF;

    v_failed := false;
    BEGIN
        DELETE FROM public.admin_audit_logs WHERE id = v_audit_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: admin_audit_logs allowed DELETE.';
    END IF;

    SELECT key INTO v_setting_key FROM public.platform_settings LIMIT 1;
    INSERT INTO public.platform_setting_audit_logs (setting_key, changed_by, previous_value, new_value)
    VALUES (v_setting_key, v_user_id, '{}'::jsonb, '{"ok":true}'::jsonb)
    RETURNING id INTO v_setting_audit_id;

    v_failed := false;
    BEGIN
        UPDATE public.platform_setting_audit_logs SET new_value = '{"tampered":true}'::jsonb WHERE id = v_setting_audit_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: platform_setting_audit_logs allowed UPDATE.';
    END IF;

    -- Under an authenticated actor context, DELETE on platform_setting_audit_logs MUST be blocked
    PERFORM set_config('dalilak.actor_id', v_user_id::text, true);
    v_failed := false;
    BEGIN
        DELETE FROM public.platform_setting_audit_logs WHERE id = v_setting_audit_id;
    EXCEPTION WHEN OTHERS THEN
        v_failed := true;
    END;
    PERFORM set_config('dalilak.actor_id', '', true);
    IF NOT v_failed THEN
        RAISE EXCEPTION 'T-DB-02 FAILED: platform_setting_audit_logs allowed DELETE under actor context.';
    END IF;

    RAISE NOTICE 'T-DB-02 PASSED: composite FK and append-only immutability triggers verified.';
END
$t_db_02$;

ROLLBACK;
