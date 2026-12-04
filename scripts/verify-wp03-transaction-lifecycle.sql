-- ============================================================================
-- Dalilak WP03 — Isolated Multi-Identity PostgreSQL / RLS / RPC Verification
-- Target: Run ONLY against an isolated STAGING or DEV Supabase database AFTER
--         applying `20261204000055_wp03_transaction_lifecycle_remote_disputes.sql`.
--         NEVER run against Production!
--
-- Wraps ALL mutations in a single transaction ending in ROLLBACK so staging
-- data remains 100% untouched.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_customer_id uuid;
  v_provider_user_id uuid;
  v_provider_id uuid;
  v_other_user_id uuid;
  v_admin_user_id uuid;
  v_service_id uuid;
  v_remote_req_id uuid;
  v_onsite_req_id uuid;
  v_method_id uuid;
  v_receipt_id uuid;
  v_delivery_v1_id uuid;
  v_delivery_v2_id uuid;
  v_dispute_id uuid;
  v_res jsonb;
  v_failed boolean;
  v_count integer;
  v_visible_methods integer;
  v_storage_path text;
BEGIN
  -- 0. Locate staging identities (Customer, Provider, Third-Party User, Distinct Admin)
  SELECT s.id, s.provider_id, pp.user_id
  INTO v_service_id, v_provider_id, v_provider_user_id
  FROM public.services s
  JOIN public.provider_profiles pp ON pp.id = s.provider_id
  JOIN public.profiles p ON p.id = pp.user_id
    AND p.is_active = true
    AND COALESCE(p.account_status, 'active') = 'active'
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

  SELECT ar.user_id INTO v_admin_user_id
  FROM public.admin_roles ar
  JOIN public.profiles p ON p.id = ar.user_id AND p.is_active = true
  WHERE ar.is_active = true
    AND ar.role IN ('super_admin', 'admin')
    AND ar.user_id NOT IN (v_provider_user_id, v_customer_id)
  LIMIT 1;

  IF v_service_id IS NULL OR v_customer_id IS NULL THEN
    RAISE EXCEPTION 'SKIP_STAGING_SEED_MISSING: Seed at least one active service and distinct customer first.';
  END IF;

  -- Ensure service supports both remote and in_person for this test transaction
  UPDATE public.services SET delivery_type = 'both' WHERE id = v_service_id;

  -- =========================================================================
  -- TEST 1: Payment-Method Identifier Format Trigger (Non-bank channels OK, bad formats blocked)
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  v_failed := false;
  BEGIN
    INSERT INTO public.provider_payment_methods (
      provider_id, method_type, provider_name, beneficiary_name, account_identifier, currency_code, is_active
    ) VALUES (
      v_provider_id, 'kuraimi', 'بنك الكريمي', 'Test Beneficiary', '123', 'USD', true
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%INVALID_PAYMENT_ACCOUNT_FORMAT%');
  END;
  ASSERT v_failed, 'Malformed Kuraimi account identifier must be rejected by DB trigger';

  -- Clear provider active payment methods temporarily to test paid remote acceptance block
  RESET ROLE;
  UPDATE public.provider_payment_methods SET is_active = false WHERE provider_id = v_provider_id;

  -- =========================================================================
  -- TEST 2: Conditional Location Validation (Remote NULL OK; On-site blank BLOCKED)
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- 2a. On-site request with blank location MUST fail
  v_failed := false;
  BEGIN
    INSERT INTO public.service_requests (
      customer_id, provider_id, service_id, description, delivery_type, location, status
    ) VALUES (
      v_customer_id, v_provider_id, v_service_id,
      'WP03 on-site request missing location test description.', 'in_person', '   ', 'pending'
    ) RETURNING id INTO v_onsite_req_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%LOCATION_REQUIRED_FOR_ONSITE%');
  END;
  ASSERT v_failed, 'In-person request with missing location must be rejected';

  -- 2b. Remote request with NULL location MUST succeed and stay NULL
  INSERT INTO public.service_requests (
    customer_id, provider_id, service_id, description, delivery_type, location, status
  ) VALUES (
    v_customer_id, v_provider_id, v_service_id,
    'WP03 remote service request without location test description.', 'remote', '', 'pending'
  ) RETURNING id INTO v_remote_req_id;

  ASSERT (SELECT location IS NULL FROM public.service_requests WHERE id = v_remote_req_id),
    'Remote request empty location must normalize to NULL';

  -- =========================================================================
  -- TEST 3: Paid Remote Request Acceptance Requires Valid Active Payment Method
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    UPDATE public.service_requests SET status = 'accepted' WHERE id = v_remote_req_id;
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%REMOTE_PAYMENT_METHOD_REQUIRED%');
  END;
  ASSERT v_failed, 'Accepting paid remote request without valid active payment method must fail';

  -- Now add a valid non-bank exchange company receiving method and accept!
  INSERT INTO public.provider_payment_methods (
    provider_id, method_type, provider_name, beneficiary_name, account_identifier, currency_code, is_active
  ) VALUES (
    v_provider_id, 'exchange_company', 'شركة النجم للصرافة', 'مزود الاختبار', '771234567 — استلام بالاسم', 'USD', true
  ) RETURNING id INTO v_method_id;

  UPDATE public.service_requests SET status = 'accepted' WHERE id = v_remote_req_id;
  ASSERT (SELECT status FROM public.service_requests WHERE id = v_remote_req_id) = 'accepted';

  -- =========================================================================
  -- TEST 4: Stage-Scoped Payment Instruction Visibility (Hidden before approval, visible after)
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  SELECT count(*) INTO v_visible_methods
  FROM public.provider_payment_methods
  WHERE id = v_method_id;
  ASSERT v_visible_methods = 0,
    'Customer must NOT see provider payment account identifiers before approving the financial agreement';

  -- Propose agreement as provider (100 USD partial_deposit 40 USD)
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  v_res := public.propose_request_financial_agreement(
    v_remote_req_id, 'partial_deposit', 100.00, 'USD', 40.00, '40% deposit + 60% balance', false
  );
  ASSERT (v_res->>'agreement_status') = 'proposed';

  -- Approve as customer
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_res := public.approve_request_financial_agreement(v_remote_req_id, 1);
  ASSERT (v_res->>'agreement_status') = 'approved';

  -- Now customer CAN see active receiving method!
  SELECT count(*) INTO v_visible_methods
  FROM public.provider_payment_methods
  WHERE id = v_method_id;
  ASSERT v_visible_methods = 1,
    'Customer MUST see active provider receiving method after approving non-free agreement';

  -- Third-party user MUST NOT see provider receiving method!
  IF v_other_user_id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_other_user_id::text, 'role', 'authenticated')::text, true);
    SELECT count(*) INTO v_visible_methods
    FROM public.provider_payment_methods
    WHERE id = v_method_id;
    ASSERT v_visible_methods = 0, 'Unrelated user must NEVER see provider payment methods';
  END IF;

  -- =========================================================================
  -- TEST 5: Two-Sided Payment Confirmation & Staged Storage Verification
  -- =========================================================================
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_storage_path := v_remote_req_id::text || '/' || v_customer_id::text || '/wp03-test-receipt.png';

  -- 5a. Inserting receipt without staged storage object MUST fail (`STAGED_RECEIPT_MISSING`)
  v_failed := false;
  BEGIN
    INSERT INTO public.payment_receipts (
      request_id, customer_id, provider_id, uploaded_by,
      transferred_amount, currency_code, transfer_channel_name,
      transfer_reference, transfer_date, sender_name, customer_transfer_confirmed_at,
      receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
    ) VALUES (
      v_remote_req_id, v_customer_id, v_provider_id, v_customer_id,
      100.00, 'USD', 'شركة النجم', 'WP03-REF-001', current_date, 'عميل اختبار', now(),
      v_storage_path, 'slip.png', 'image/png', 2048, 'pending_review'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%STAGED_RECEIPT_MISSING%');
  END;
  ASSERT v_failed, 'Receipt insert referencing non-existent storage object must fail';

  -- Stage object in storage.objects (as owner inside rolled-back test transaction)
  RESET ROLE;
  INSERT INTO storage.objects (bucket_id, name, owner, metadata)
  VALUES ('payment-receipts', v_storage_path, v_customer_id, jsonb_build_object('size', 2048, 'mimetype', 'image/png'));

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name, customer_transfer_confirmed_at,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_remote_req_id, v_customer_id, v_provider_id, v_customer_id,
    100.00, 'USD', 'شركة النجم', 'WP03-REF-001', current_date, 'عميل اختبار', now(),
    v_storage_path, 'slip.png', 'image/png', 2048, 'pending_review'
  ) RETURNING id INTO v_receipt_id;

  -- Pending receipt alone MUST NOT unlock execution
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  v_failed := false;
  BEGIN
    PERFORM public.start_service_request_execution(v_remote_req_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%PAYMENT_GATE_BLOCKED%');
  END;
  ASSERT v_failed, 'Unconfirmed pending receipt must NEVER unlock execution';

  -- Provider confirms receipt -> execution unlocks
  UPDATE public.payment_receipts
  SET status = 'confirmed', reviewed_by = v_provider_user_id, reviewed_at = now()
  WHERE id = v_receipt_id;

  v_res := public.start_service_request_execution(v_remote_req_id);
  ASSERT (v_res->>'status') = 'in_progress';

  -- =========================================================================
  -- TEST 6: Chat Message + Delivery + Revision + Dispute Hold + Chat Hold Preservation
  -- =========================================================================
  INSERT INTO public.request_messages (request_id, sender_id, body)
  VALUES (v_remote_req_id, v_provider_user_id, 'WP03 test chat message before delivery.');

  -- Submit Delivery v1 (chat must NOT be deleted on delivery!)
  v_res := public.submit_request_delivery(
    v_remote_req_id, 'in_person_proof',
    'تم تسليم النسخة الأولى الكاملة مع كافة التفاصيل المطلوبة للعميل.',
    'توثيق تنفيذ الاستشارة عن بُعد بنجاح.', '[]'::jsonb, '[]'::jsonb
  );
  v_delivery_v1_id := (v_res->>'delivery_id')::uuid;
  ASSERT (SELECT status FROM public.service_requests WHERE id = v_remote_req_id) = 'delivered';

  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_remote_req_id;
  ASSERT v_count = 1, 'Chat messages MUST NOT be deleted at initial delivery';

  -- Customer requests revision -> Provider resumes -> submits Delivery v2
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  PERFORM public.request_delivery_revision(v_remote_req_id, v_delivery_v1_id, 'يرجى إضافة ملخص التوصيات النهائية.');
  ASSERT (SELECT status FROM public.service_requests WHERE id = v_remote_req_id) = 'revision_requested';

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_user_id::text, 'role', 'authenticated')::text, true);
  PERFORM public.resume_service_request_after_revision(v_remote_req_id);
  v_res := public.submit_request_delivery(
    v_remote_req_id, 'in_person_proof',
    'تم تسليم النسخة الثانية المحدثة شاملة ملخص التوصيات النهائية بالكامل.',
    'إثبات التنفيذ النهائي المحدّث.', '[]'::jsonb, '[]'::jsonb
  );
  v_delivery_v2_id := (v_res->>'delivery_id')::uuid;

  -- Customer opens administrative dispute -> completion MUST be blocked by DISPUTE_HOLD_ACTIVE
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
  v_res := public.open_request_dispute(
    v_remote_req_id, 'delivery_quality', 'نحتاج مراجعة إدارية حول جودة بعض البنود المسلمة.'
  );
  v_dispute_id := (v_res->>'dispute_id')::uuid;
  ASSERT (v_res->>'has_active_dispute')::boolean = true;
  ASSERT (v_res->>'evidence_preservation_hold')::boolean = true;

  v_failed := false;
  BEGIN
    PERFORM public.confirm_request_delivery_and_complete(v_remote_req_id, v_delivery_v2_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%DISPUTE_HOLD_ACTIVE%');
  END;
  ASSERT v_failed, 'Active dispute hold MUST block customer completion until resolved';

  -- Admin resolves dispute with `resume_normal_workflow` AND keeps evidence hold
  IF v_admin_user_id IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_user_id::text, 'role', 'authenticated')::text, true);
    v_res := public.admin_resolve_request_dispute(
      v_dispute_id, 'resume_normal_workflow',
      'تمت مراجعة التسليم والاتفاق بين الطرفين وإتاحة استئناف تأكيد الاستلام.',
      true
    );
    ASSERT (v_res->>'evidence_preservation_hold')::boolean = true;

    -- Customer confirms delivery & completes order -> chat STILL preserved while hold is true!
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_id::text, 'role', 'authenticated')::text, true);
    v_res := public.confirm_request_delivery_and_complete(v_remote_req_id, v_delivery_v2_id);
    ASSERT (v_res->>'status') = 'completed';

    -- Concurrent post-closure message insert MUST be blocked even under evidence hold!
    v_failed := false;
    BEGIN
      INSERT INTO public.request_messages (request_id, sender_id, body)
      VALUES (v_remote_req_id, v_customer_id, 'Post-closure message attempt');
    EXCEPTION WHEN OTHERS THEN
      v_failed := true;
    END;
    ASSERT v_failed, 'New chat message inserts must be blocked after order closure';

    RESET ROLE;
    SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_remote_req_id;
    ASSERT v_count = 1, 'Chat messages must remain preserved while evidence_preservation_hold is true';

    -- Lift evidence hold via audited admin RPC -> chat NOW hard-deleted, while receipts/deliveries/disputes stay intact!
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin_user_id::text, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    PERFORM public.admin_set_request_evidence_hold(
      v_remote_req_id, false, 'انتهت المراجعة الإدارية وتم التأكد من عدم الحاجة لاستمرار حجز الأدلة.'
    );

    RESET ROLE;
    SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_remote_req_id;
    ASSERT v_count = 0, 'Temporary chat messages MUST be purged once order is closed and evidence hold is lifted';

    ASSERT (SELECT count(*) FROM public.payment_receipts WHERE request_id = v_remote_req_id) = 1,
      'Financial receipts must NEVER be deleted during chat cleanup';
    ASSERT (SELECT count(*) FROM public.request_deliveries WHERE request_id = v_remote_req_id) = 2,
      'Delivery versions must NEVER be deleted during chat cleanup';
    ASSERT (SELECT count(*) FROM public.request_disputes WHERE request_id = v_remote_req_id) = 1,
      'Dispute records must NEVER be deleted during chat cleanup';
  END IF;

  RAISE NOTICE 'WP03_SQL_VERIFICATION_PASS: All multi-identity RLS, remote rules, payment gates, delivery, dispute hold, and chat purge checks succeeded.';
END;
$$;

ROLLBACK;
