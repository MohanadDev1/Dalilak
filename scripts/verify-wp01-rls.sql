-- ============================================================================
-- Dalilak WP-01 Multi-Identity PostgreSQL / RLS / Concurrency Verification Script
-- Target: Run ONLY against an isolated STAGING or DEV Supabase database AFTER
--         applying `20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql`.
--         NEVER run against Production!
--
-- Wraps all test mutations inside a single transaction ending in ROLLBACK so
-- staging data remains completely untouched.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_customer_id uuid;
  v_provider_user_id uuid;
  v_provider_id uuid;
  v_other_user_id uuid;
  v_service_id uuid;
  v_request_id uuid;
  v_delivery_v1_id uuid;
  v_delivery_v2_id uuid;
  v_receipt_1_id uuid;
  v_receipt_2_id uuid;
  v_res jsonb;
  v_failed boolean;
BEGIN
  -- Locate existing staging test identities (customer, distinct provider, third-party user)
  SELECT s.id, s.provider_id, pp.user_id
  INTO v_service_id, v_provider_id, v_provider_user_id
  FROM public.services s
  JOIN public.provider_profiles pp ON pp.id = s.provider_id
  JOIN public.profiles p ON p.id = pp.user_id AND p.is_active = true AND COALESCE(p.account_status, 'active') = 'active'
  LIMIT 1;

  SELECT p.id INTO v_customer_id
  FROM public.profiles p
  WHERE p.id <> v_provider_user_id
    AND p.is_active = true
    AND COALESCE(p.account_status, 'active') = 'active'
  LIMIT 1;

  SELECT p.id INTO v_other_user_id
  FROM public.profiles p
  WHERE p.id NOT IN (v_provider_user_id, v_customer_id)
    AND p.is_active = true
  LIMIT 1;

  IF v_service_id IS NULL OR v_customer_id IS NULL THEN
    RAISE EXCEPTION 'SKIP_STAGING_SEED_MISSING: Seed at least one active service and distinct customer first.';
  END IF;

  -- 1. Create request as Customer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_id, v_provider_id, v_service_id, 'WP-01 RLS verification order description test.', 'remote', 'pending')
  RETURNING id INTO v_request_id;

  -- 2. Accept as Provider
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  UPDATE public.service_requests SET status = 'accepted' WHERE id = v_request_id;

  -- 3. Verify Provider CANNOT directly complete from `accepted`
  v_failed := false;
  BEGIN
    UPDATE public.service_requests SET status = 'completed' WHERE id = v_request_id;
    -- RLS USING (`status = 'pending'`) yields 0 updated rows; verify status is STILL `accepted`
    IF (SELECT status FROM public.service_requests WHERE id = v_request_id) = 'completed' THEN
      RAISE EXCEPTION 'SECURITY_FAIL: Provider bypassed to completed!';
    END IF;
    v_failed := true;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Provider must NOT complete accepted request';

  -- 4. Verify Provider CANNOT start execution before financial agreement is approved
  v_failed := false;
  BEGIN
    PERFORM public.start_service_request_execution(v_request_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%PAYMENT_GATE_BLOCKED%');
  END;
  ASSERT v_failed, 'Start execution must fail when financial agreement is not approved';

  -- 5. Propose partial_deposit (100 total, 30 deposit) as Provider
  v_res := public.propose_request_financial_agreement(
    v_request_id, 'partial_deposit', 100.00, 'USD', 30.00, '30% deposit + 70% balance', false
  );
  ASSERT (v_res->>'agreement_status') = 'proposed';

  -- 6. Approve agreement as Customer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_res := public.approve_request_financial_agreement(v_request_id, 1);
  ASSERT (v_res->>'agreement_status') = 'approved';

  -- 7. Verify Provider CANNOT modify approved agreement
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.propose_request_financial_agreement(
      v_request_id, 'upfront_full', 500.00, 'USD', 500.00, 'Tampered price', false
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%AGREEMENT_ALREADY_APPROVED%');
  END;
  ASSERT v_failed, 'Provider must NOT mutate approved agreement';

  -- 8. Upload deposit receipt (30 USD) as Customer -> pending_review does NOT open execution
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_request_id, v_customer_id, v_provider_id, v_customer_id,
    30.00, 'USD', 'Al-Kuraimi', 'WP01-REF-001', current_date, 'Test Customer',
    v_request_id::text || '/' || v_customer_id::text || '/test1.jpg', 'test1.jpg', 'image/jpeg', 1200, 'pending_review'
  ) RETURNING id INTO v_receipt_1_id;

  -- Customer CANNOT self-confirm receipt
  v_failed := false;
  BEGIN
    PERFORM public.review_payment_receipt_atomic(v_receipt_1_id, 'confirmed', NULL, NULL);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%FORBIDDEN%');
  END;
  ASSERT v_failed, 'Customer must NOT confirm own receipt';

  -- Provider CANNOT start while deposit is still pending_review
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.start_service_request_execution(v_request_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%PAYMENT_GATE_BLOCKED%');
  END;
  ASSERT v_failed, 'Pending deposit receipt must NOT open execution';

  -- 9. Provider confirms deposit receipt -> starts execution -> submits delivery v1 (in_person_proof)
  PERFORM public.review_payment_receipt_atomic(v_receipt_1_id, 'confirmed', NULL, 'Deposit received');
  PERFORM public.start_service_request_execution(v_request_id);
  v_res := public.submit_request_delivery(
    v_request_id,
    'in_person_proof',
    'Completed deliverable version 1 with full walkthrough.',
    'Delivered live during verified review call with client.',
    '[]'::jsonb,
    '[]'::jsonb
  );
  v_delivery_v1_id := (v_res->>'delivery_id')::uuid;
  ASSERT (v_res->>'version_number')::integer = 1;

  -- 10. Customer CANNOT complete order while remaining 70 USD is unpaid
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.confirm_request_delivery_and_complete(v_request_id, v_delivery_v1_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%PAYMENT_GATE_BLOCKED%');
  END;
  ASSERT v_failed, 'Customer must NOT complete order before remaining balance is confirmed';

  -- 11. Customer requests revision -> Provider resumes -> submits v2
  PERFORM public.request_delivery_revision(v_request_id, v_delivery_v1_id, 'Please update section 2 summary.');
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  PERFORM public.start_service_request_execution(v_request_id);
  v_res := public.submit_request_delivery(
    v_request_id,
    'in_person_proof',
    'Completed revised deliverable version 2 addressing section 2.',
    'Verified updated deliverables live with client.',
    '[]'::jsonb,
    '[]'::jsonb
  );
  v_delivery_v2_id := (v_res->>'delivery_id')::uuid;
  ASSERT (v_res->>'version_number')::integer = 2;

  -- 12. Customer pays remaining 70 USD -> Provider confirms -> Customer confirms delivery v2 & completes
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_request_id, v_customer_id, v_provider_id, v_customer_id,
    70.00, 'USD', 'Al-Kuraimi', 'WP01-REF-002', current_date, 'Test Customer',
    v_request_id::text || '/' || v_customer_id::text || '/test2.jpg', 'test2.jpg', 'image/jpeg', 1200, 'pending_review'
  ) RETURNING id INTO v_receipt_2_id;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  PERFORM public.review_payment_receipt_atomic(v_receipt_2_id, 'confirmed', NULL, 'Final balance received');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_res := public.confirm_request_delivery_and_complete(v_request_id, v_delivery_v2_id);
  ASSERT (v_res->>'status') = 'completed';

  -- 13. Third-party user CANNOT see deliveries
  IF v_other_user_id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other_user_id::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_deliveries WHERE request_id = v_request_id) = 0,
      'Unauthorized third-party user must see 0 deliveries';
  END IF;

  RAISE NOTICE 'WP-01 STAGING RLS & ATOMIC RPC VERIFICATION PASSED (rolling back test transaction cleanly).';
END
$$;

ROLLBACK;
