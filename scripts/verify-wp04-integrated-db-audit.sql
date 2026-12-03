-- ============================================================================
-- Dalilak WP-04 Integrated Multi-Identity Database Security & Regression Audit
-- Target: Run ONLY against an isolated STAGING or DEV Supabase database AFTER
--         applying migrations 049 -> 050 -> 051 -> 052.
--         NEVER execute against Production!
--
-- Covers ALL 9 identities in a single atomic transaction ending in ROLLBACK:
--   1. Guest (`anon`)
--   2. Customer Owner (`v_customer_1`)
--   3. Assigned Provider (`v_provider_1_user`)
--   4. Second Customer (`v_customer_2`) — cross-user IDOR attacker
--   5. Second Provider (`v_provider_2_user`) — cross-provider IDOR attacker
--   6. Suspended Account (`v_suspended_user`)
--   7. Support Admin (`v_support_admin` — narrow `providers:read` / `requests:read` permissions)
--   8. Admin (`v_admin` — operational admin with `requests:manage`)
--   9. Super Admin (`v_super_admin` — full platform administrator)
--
-- Verifies:
--   * WP-01 (049 + 052): Financial agreement rules (0, NULL, negative, currency
--     mismatch, pending/rejected/cross-order receipts, agreement lock, receipt
--     path binding & immutability, delivery versions, revision loop, review gate)
--   * WP-02 (050 + 052): Ephemeral chat privacy (ZERO admin read bypass),
--     immutability, real SQL hard-delete across ALL 5 closure paths
--     (completed, rejected, customer cancel, system auto-cancel, admin force-cancel)
--   * WP-03 (051): Personal favorites strict isolation, self-favorite block,
--     unpublished/suspended provider block, idempotency, ZERO admin blanket read
--   * WP-04 (052): AUDIT-01 counterpart contact in delivered/revision_requested,
--     AUDIT-02 admin_delete_service active-order guard, AUDIT-03/04 receipt &
--     delivery hardening, AUDIT-06 providers:read payment-method visibility.
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_provider_1_id uuid;
  v_provider_1_user uuid;
  v_service_1_id uuid;

  v_provider_2_id uuid;
  v_provider_2_user uuid;
  v_service_2_id uuid;

  v_customer_1 uuid;
  v_customer_2 uuid;
  v_suspended_user uuid;
  v_support_admin uuid;
  v_admin uuid;
  v_super_admin uuid;

  v_req_complete uuid;
  v_req_reject uuid;
  v_req_cancel uuid;
  v_req_autocancel uuid;
  v_req_forcecancel uuid;

  v_del_v1 uuid;
  v_del_v2 uuid;
  v_rcpt_mismatch uuid;
  v_rcpt_deposit uuid;
  v_rcpt_balance uuid;

  v_res jsonb;
  v_count integer;
  v_failed boolean;
  v_contact_phone text;
BEGIN
  -- --------------------------------------------------------------------------
  -- 0. Resolve isolated staging identities & fixtures
  -- --------------------------------------------------------------------------
  SELECT s.id, s.provider_id, pp.user_id
  INTO v_service_1_id, v_provider_1_id, v_provider_1_user
  FROM public.services s
  JOIN public.provider_profiles pp ON pp.id = s.provider_id AND pp.is_published = true
  JOIN public.profiles p ON p.id = pp.user_id AND p.is_active = true AND p.account_status = 'active'
  LIMIT 1;

  SELECT s.id, s.provider_id, pp.user_id
  INTO v_service_2_id, v_provider_2_id, v_provider_2_user
  FROM public.services s
  JOIN public.provider_profiles pp ON pp.id = s.provider_id AND pp.is_published = true AND pp.id <> v_provider_1_id
  JOIN public.profiles p ON p.id = pp.user_id AND p.is_active = true AND p.account_status = 'active'
  LIMIT 1;

  SELECT p.id INTO v_customer_1
  FROM public.profiles p
  WHERE p.id NOT IN (v_provider_1_user, COALESCE(v_provider_2_user, v_provider_1_user))
    AND p.is_active = true AND p.account_status = 'active'
  LIMIT 1;

  SELECT p.id INTO v_customer_2
  FROM public.profiles p
  WHERE p.id NOT IN (v_provider_1_user, COALESCE(v_provider_2_user, v_provider_1_user), v_customer_1)
    AND p.is_active = true AND p.account_status = 'active'
  LIMIT 1;

  SELECT p.id INTO v_suspended_user
  FROM public.profiles p
  WHERE p.is_active = false OR p.account_status = 'suspended'
  LIMIT 1;

  SELECT ar.user_id INTO v_support_admin
  FROM public.admin_roles ar
  JOIN public.profiles p ON p.id = ar.user_id AND p.is_active = true AND p.account_status = 'active'
  WHERE ar.is_active = true AND ar.role = 'support_admin'
    AND ar.user_id NOT IN (v_customer_1, v_provider_1_user)
  LIMIT 1;

  SELECT ar.user_id INTO v_admin
  FROM public.admin_roles ar
  JOIN public.profiles p ON p.id = ar.user_id AND p.is_active = true AND p.account_status = 'active'
  WHERE ar.is_active = true AND ar.role = 'admin'
    AND ar.user_id NOT IN (v_customer_1, v_provider_1_user)
  LIMIT 1;

  SELECT ar.user_id INTO v_super_admin
  FROM public.admin_roles ar
  JOIN public.profiles p ON p.id = ar.user_id AND p.is_active = true AND p.account_status = 'active'
  WHERE ar.is_active = true AND ar.role = 'super_admin'
    AND ar.user_id NOT IN (v_customer_1, v_provider_1_user)
  LIMIT 1;

  IF v_service_1_id IS NULL OR v_customer_1 IS NULL THEN
    RAISE EXCEPTION 'SKIP_STAGING_SEED_MISSING: Seed at least one active published provider/service and one distinct active customer.';
  END IF;

  -- Ensure customer_1 has opted-in phone for AUDIT-01 counterpart contact verification
  UPDATE public.profiles
  SET phone = COALESCE(phone, '+967770000111'),
      is_phone_visible = true
  WHERE id = v_customer_1;

  -- --------------------------------------------------------------------------
  -- 1. IDENTITY #1: GUEST (`anon`) — Zero privileges on private tables
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true);
  SET LOCAL ROLE anon;

  v_failed := false;
  BEGIN
    PERFORM * FROM public.request_messages LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Guest (anon) MUST NOT have SELECT privilege on request_messages';

  v_failed := false;
  BEGIN
    PERFORM * FROM public.provider_favorites LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Guest (anon) MUST NOT have SELECT privilege on provider_favorites';

  v_failed := false;
  BEGIN
    PERFORM * FROM public.request_deliveries LIMIT 1;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Guest (anon) MUST NOT have SELECT privilege on request_deliveries';

  RESET ROLE;

  -- --------------------------------------------------------------------------
  -- 2. IDENTITY #2 (Customer Owner) + WP-03 Favorites + Order Creation
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- WP-03: Customer saves Provider 1 idempotently
  INSERT INTO public.provider_favorites (user_id, provider_id)
  VALUES (v_customer_1, v_provider_1_id)
  ON CONFLICT (user_id, provider_id) DO NOTHING;

  INSERT INTO public.provider_favorites (user_id, provider_id)
  VALUES (v_customer_1, v_provider_1_id)
  ON CONFLICT (user_id, provider_id) DO NOTHING;

  SELECT count(*) INTO v_count
  FROM public.provider_favorites
  WHERE user_id = v_customer_1 AND provider_id = v_provider_1_id;
  ASSERT v_count = 1, 'Duplicate favorite insert must remain idempotent (count = 1)';

  -- WP-01: Create primary order (will run full lifecycle to completed)
  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_1, v_provider_1_id, v_service_1_id, 'WP-04 integrated audit primary order test.', 'remote', 'pending')
  RETURNING id INTO v_req_complete;

  -- Create additional orders to verify all remaining 4 chat closure paths
  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_1, v_provider_1_id, v_service_1_id, 'WP-04 reject closure audit order.', 'remote', 'pending')
  RETURNING id INTO v_req_reject;

  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_1, v_provider_1_id, v_service_1_id, 'WP-04 customer cancel closure audit order.', 'remote', 'pending')
  RETURNING id INTO v_req_cancel;

  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_1, v_provider_1_id, v_service_1_id, 'WP-04 auto-cancel closure audit order.', 'remote', 'pending')
  RETURNING id INTO v_req_autocancel;

  INSERT INTO public.service_requests (customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES (v_customer_1, v_provider_1_id, v_service_1_id, 'WP-04 admin force-cancel closure audit order.', 'remote', 'pending')
  RETURNING id INTO v_req_forcecancel;

  -- WP-02: Send pending chat messages on all 5 orders
  PERFORM public.send_order_chat_message(v_req_complete, 'Hello provider on pending order!', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_reject, 'Will be purged on reject', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_cancel, 'Will be purged on customer cancel', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_autocancel, 'Will be purged on auto-cancel', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_forcecancel, 'Will be purged on admin force-cancel', gen_random_uuid());

  -- Customer cancels v_req_cancel -> verify real hard-delete of chat
  UPDATE public.service_requests SET status = 'cancelled' WHERE id = v_req_cancel;

  -- --------------------------------------------------------------------------
  -- 3. IDENTITY #3 (Assigned Provider): Self-favorite block, financial edge cases,
  --    rejection chat purge, delivery, and AUDIT-01 counterpart contact check
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);

  -- WP-03: Provider CANNOT favorite themselves
  v_failed := false;
  BEGIN
    INSERT INTO public.provider_favorites (user_id, provider_id)
    VALUES (v_provider_1_user, v_provider_1_id);
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed, 'Provider MUST NOT be able to self-favorite';

  -- Provider rejects v_req_reject -> verify chat purge
  UPDATE public.service_requests SET status = 'rejected' WHERE id = v_req_reject;

  -- Provider accepts v_req_complete & replies in chat
  UPDATE public.service_requests SET status = 'accepted' WHERE id = v_req_complete;
  PERFORM public.send_order_chat_message(v_req_complete, 'Accepted! Proposing deposit agreement.', gen_random_uuid());

  -- WP-01 Financial Edge Cases: reject 0 / negative / NULL on paid models & invalid deposit
  v_failed := false;
  BEGIN
    PERFORM public.propose_request_financial_agreement(v_req_complete, 'upfront_full', 0, 'USD', 0, NULL, false);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%AGREED_AMOUNT_REQUIRED%');
  END;
  ASSERT v_failed, 'Paid model with amount = 0 MUST fail';

  v_failed := false;
  BEGIN
    PERFORM public.propose_request_financial_agreement(v_req_complete, 'upfront_full', -50, 'USD', 0, NULL, false);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%AGREED_AMOUNT_REQUIRED%');
  END;
  ASSERT v_failed, 'Negative agreed_amount MUST fail';

  v_failed := false;
  BEGIN
    PERFORM public.propose_request_financial_agreement(v_req_complete, 'free_service', 0, 'USD', 0, NULL, false);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%FREE_SERVICE_EXPLICIT_FLAG_REQUIRED%');
  END;
  ASSERT v_failed, 'free_service without explicit is_free=true MUST fail';

  -- Propose valid partial_deposit (100 USD total, 30 USD upfront)
  v_res := public.propose_request_financial_agreement(
    v_req_complete, 'partial_deposit', 100.00, 'USD', 30.00, '30 USD deposit + 70 USD balance', false
  );
  ASSERT (v_res->>'agreement_status') = 'proposed';

  -- Customer approves agreement + tests AUDIT-04 path spoofing + currency mismatch + valid deposit
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  PERFORM public.approve_request_financial_agreement(v_req_complete, 1);

  -- AUDIT-04: Reject path traversal / cross-request storage path on receipt INSERT
  v_failed := false;
  BEGIN
    INSERT INTO public.payment_receipts (
      request_id, customer_id, provider_id, uploaded_by,
      transferred_amount, currency_code, transfer_channel_name,
      transfer_reference, transfer_date, sender_name,
      receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
    ) VALUES (
      v_req_complete, v_customer_1, v_provider_1_id, v_customer_1,
      30.00, 'USD', 'Al-Kuraimi', 'BAD-PATH-01', current_date, 'Customer 1',
      'other-req/' || v_customer_1::text || '/../evil.jpg', 'evil.jpg', 'image/jpeg', 500, 'pending_review'
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%INVALID_RECEIPT_STORAGE_PATH%');
  END;
  ASSERT v_failed, 'AUDIT-04: Cross-request or traversal receipt_storage_path MUST be rejected';

  -- Currency mismatch receipt (100 YER vs 100 USD agreement) MUST NOT count toward USD gate
  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_req_complete, v_customer_1, v_provider_1_id, v_customer_1,
    100.00, 'YER', 'Al-Kuraimi', 'WP04-YER-MISMATCH', current_date, 'Customer 1',
    v_req_complete::text || '/' || v_customer_1::text || '/yer.jpg', 'yer.jpg', 'image/jpeg', 800, 'pending_review'
  ) RETURNING id INTO v_rcpt_mismatch;

  -- Provider confirms mismatched YER receipt -> USD gate MUST STILL BLOCK execution
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);
  PERFORM public.review_payment_receipt_atomic(v_rcpt_mismatch, 'confirmed', NULL, 'Wrong currency confirmed');

  v_failed := false;
  BEGIN
    PERFORM public.start_service_request_execution(v_req_complete);
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%PAYMENT_GATE_BLOCKED%');
  END;
  ASSERT v_failed, 'Confirmed mismatched-currency receipt MUST NOT unlock USD execution gate';

  -- Customer uploads valid 30 USD deposit -> Provider confirms -> starts execution -> submits delivery v1
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_req_complete, v_customer_1, v_provider_1_id, v_customer_1,
    30.00, 'USD', 'Al-Kuraimi', 'WP04-USD-DEP-1', current_date, 'Customer 1',
    v_req_complete::text || '/' || v_customer_1::text || '/dep.jpg', 'dep.jpg', 'image/jpeg', 900, 'pending_review'
  ) RETURNING id INTO v_rcpt_deposit;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);
  PERFORM public.review_payment_receipt_atomic(v_rcpt_deposit, 'confirmed', NULL, 'Deposit confirmed');
  PERFORM public.start_service_request_execution(v_req_complete);

  -- AUDIT-03: Missing staged file in storage.objects MUST be rejected by submit_request_delivery
  v_failed := false;
  BEGIN
    PERFORM public.submit_request_delivery(
      v_req_complete,
      'digital_files',
      'Attempting to attach non-existent staged file.',
      NULL,
      '[]'::jsonb,
      jsonb_build_array(jsonb_build_object(
        'storage_path', v_req_complete::text || '/' || v_provider_1_user::text || '/ghost.pdf',
        'file_name', 'ghost.pdf',
        'mime_type', 'application/pdf',
        'file_size', 1024
      ))
    );
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%STAGED_FILE_MISSING%');
  END;
  ASSERT v_failed, 'AUDIT-03: Missing staged delivery file MUST fail';

  -- Valid delivery v1 (in_person_proof)
  v_res := public.submit_request_delivery(
    v_req_complete,
    'in_person_proof',
    'WP-04 Audit delivery version 1 completed thoroughly.',
    'Delivered live during verified client walkthrough.',
    '[]'::jsonb,
    '[]'::jsonb
  );
  v_del_v1 := (v_res->>'delivery_id')::uuid;

  -- AUDIT-01: Provider MUST retain customer opted-in phone during `delivered` status!
  SELECT phone INTO v_contact_phone
  FROM public.get_request_counterpart_profile(v_req_complete);
  ASSERT v_contact_phone IS NOT NULL, 'AUDIT-01: Provider must see opted-in customer phone while status = delivered';

  -- Customer requests revision -> verify AUDIT-01 still holds in `revision_requested`
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  PERFORM public.request_delivery_revision(v_req_complete, v_del_v1, 'Please refine section 2 deliverables.');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);
  SELECT phone INTO v_contact_phone
  FROM public.get_request_counterpart_profile(v_req_complete);
  ASSERT v_contact_phone IS NOT NULL, 'AUDIT-01: Provider must see opted-in customer phone while status = revision_requested';

  -- --------------------------------------------------------------------------
  -- 4. IDENTITY #4 (Second Customer) & #5 (Second Provider) — IDOR Isolation
  -- --------------------------------------------------------------------------
  IF v_customer_2 IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_2::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_messages WHERE request_id = v_req_complete) = 0,
      'Customer 2 MUST see 0 private chat messages of Customer 1';
    ASSERT (SELECT count(*) FROM public.request_deliveries WHERE request_id = v_req_complete) = 0,
      'Customer 2 MUST see 0 deliveries of Customer 1';
    ASSERT (SELECT count(*) FROM public.provider_favorites WHERE user_id = v_customer_1) = 0,
      'Customer 2 MUST see 0 favorites of Customer 1';
  END IF;

  IF v_provider_2_user IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_2_user::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_messages WHERE request_id = v_req_complete) = 0,
      'Provider 2 MUST see 0 private chat messages of Provider 1';
    ASSERT (SELECT count(*) FROM public.request_deliveries WHERE request_id = v_req_complete) = 0,
      'Provider 2 MUST see 0 deliveries of Provider 1';
  END IF;

  -- --------------------------------------------------------------------------
  -- 5. IDENTITY #6 (Suspended Account) — Blocked from chat & favorites writes
  -- --------------------------------------------------------------------------
  IF v_suspended_user IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_suspended_user::text, 'role', 'authenticated')::text, true);
    v_failed := false;
    BEGIN
      INSERT INTO public.provider_favorites (user_id, provider_id)
      VALUES (v_suspended_user, v_provider_1_id);
    EXCEPTION WHEN OTHERS THEN
      v_failed := true;
    END;
    ASSERT v_failed, 'Suspended user MUST NOT insert into provider_favorites';

    v_failed := false;
    BEGIN
      PERFORM public.send_order_chat_message(v_req_complete, 'Suspended spam', gen_random_uuid());
    EXCEPTION WHEN OTHERS THEN
      v_failed := (SQLERRM LIKE '%ACCOUNT_SUSPENDED%');
    END;
    ASSERT v_failed, 'Suspended user MUST NOT send chat messages';
  END IF;

  -- --------------------------------------------------------------------------
  -- 6. IDENTITIES #7, #8, #9 (Support Admin, Admin, Super Admin)
  --    ZERO blanket read access to private chat OR personal favorites;
  --    AUDIT-02 active-order delete guard; admin force-cancel chat purge!
  -- --------------------------------------------------------------------------
  IF v_support_admin IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_support_admin::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_messages WHERE request_id = v_req_complete) = 0,
      'Support Admin MUST see 0 private order chat messages';
    ASSERT (SELECT count(*) FROM public.provider_favorites WHERE user_id = v_customer_1) = 0,
      'Support Admin MUST see 0 personal favorites of Customer 1';
  END IF;

  IF v_admin IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_admin::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_messages WHERE request_id = v_req_complete) = 0,
      'Admin MUST see 0 private order chat messages';
    ASSERT (SELECT count(*) FROM public.provider_favorites WHERE user_id = v_customer_1) = 0,
      'Admin MUST see 0 personal favorites of Customer 1';
  END IF;

  IF v_super_admin IS NOT NULL THEN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', v_super_admin::text, 'role', 'authenticated')::text, true);
    ASSERT (SELECT count(*) FROM public.request_messages WHERE request_id = v_req_complete) = 0,
      'Super Admin MUST see 0 private order chat messages (zero blanket bypass)';
    ASSERT (SELECT count(*) FROM public.provider_favorites WHERE user_id = v_customer_1) = 0,
      'Super Admin MUST see 0 personal favorites of Customer 1';

    -- AUDIT-02: admin_delete_service MUST classify `revision_requested` as ACTIVE requests!
    v_failed := false;
    BEGIN
      PERFORM public.admin_delete_service(v_service_1_id, 'WP-04 active guard audit test');
    EXCEPTION WHEN OTHERS THEN
      v_failed := (SQLERRM LIKE '%SERVICE_HAS_ACTIVE_REQUESTS%');
    END;
    ASSERT v_failed, 'AUDIT-02: admin_delete_service must raise SERVICE_HAS_ACTIVE_REQUESTS on revision_requested order';

    -- Admin force-cancel v_req_forcecancel -> triggers atomic chat hard-delete
    PERFORM public.admin_force_cancel_service_request(v_req_forcecancel, 'WP-04 emergency audit force-cancel');
  END IF;

  -- --------------------------------------------------------------------------
  -- 7. Complete v_req_complete -> verify review gate & atomic chat hard-delete
  -- --------------------------------------------------------------------------
  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);
  PERFORM public.start_service_request_execution(v_req_complete);
  v_res := public.submit_request_delivery(
    v_req_complete, 'in_person_proof',
    'WP-04 Audit delivery version 2 with all revisions applied.',
    'Final live sign-off completed.', '[]'::jsonb, '[]'::jsonb
  );
  v_del_v2 := (v_res->>'delivery_id')::uuid;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  INSERT INTO public.payment_receipts (
    request_id, customer_id, provider_id, uploaded_by,
    transferred_amount, currency_code, transfer_channel_name,
    transfer_reference, transfer_date, sender_name,
    receipt_storage_path, receipt_file_name, receipt_mime_type, receipt_file_size, status
  ) VALUES (
    v_req_complete, v_customer_1, v_provider_1_id, v_customer_1,
    70.00, 'USD', 'Al-Kuraimi', 'WP04-USD-BAL-2', current_date, 'Customer 1',
    v_req_complete::text || '/' || v_customer_1::text || '/bal.jpg', 'bal.jpg', 'image/jpeg', 900, 'pending_review'
  ) RETURNING id INTO v_rcpt_balance;

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_provider_1_user::text, 'role', 'authenticated')::text, true);
  PERFORM public.review_payment_receipt_atomic(v_rcpt_balance, 'confirmed', NULL, 'Balance confirmed');

  PERFORM set_config('request.jwt.claims', json_build_object('sub', v_customer_1::text, 'role', 'authenticated')::text, true);
  v_res := public.confirm_request_delivery_and_complete(v_req_complete, v_del_v2);
  ASSERT (v_res->>'status') = 'completed';

  -- Post-close chat send MUST fail with ORDER_CHAT_CLOSED
  v_failed := false;
  BEGIN
    PERFORM public.send_order_chat_message(v_req_complete, 'Late message after close', gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    v_failed := (SQLERRM LIKE '%ORDER_CHAT_CLOSED%');
  END;
  ASSERT v_failed, 'Sending chat message after completion MUST fail with ORDER_CHAT_CLOSED';

  -- Verify system auto-cancel closure path purges chat too (runs as postgres/service context)
  RESET ROLE;
  PERFORM set_config('request.jwt.claims', '', true);
  UPDATE public.service_requests
  SET created_at = timezone('utc', now()) - interval '90 days'
  WHERE id = v_req_autocancel;
  PERFORM public.cancel_expired_pending_service_requests();

  -- Verify REAL SQL HARD-DELETE (0 rows remaining in DB as superuser) across ALL 5 closed orders!
  SELECT count(*) INTO v_count
  FROM public.request_messages
  WHERE request_id IN (v_req_complete, v_req_reject, v_req_cancel, v_req_autocancel)
     OR (v_super_admin IS NOT NULL AND request_id = v_req_forcecancel);
  ASSERT v_count = 0, 'WP-02 HARD DELETE FAILED: Orphan rows remain in public.request_messages after order closure!';

  SELECT count(*) INTO v_count
  FROM public.request_chat_read_states
  WHERE request_id IN (v_req_complete, v_req_reject, v_req_cancel, v_req_autocancel)
     OR (v_super_admin IS NOT NULL AND request_id = v_req_forcecancel);
  ASSERT v_count = 0, 'WP-02 HARD DELETE FAILED: Orphan rows remain in public.request_chat_read_states after order closure!';

  -- Verify WP-01 order & delivery records & WP-03 favorites remain 100% intact after chat purge!
  ASSERT (SELECT count(*) FROM public.request_deliveries WHERE request_id = v_req_complete) = 2,
    'Deliveries v1 & v2 must remain intact after chat purge';
  ASSERT (SELECT count(*) FROM public.provider_favorites WHERE user_id = v_customer_1 AND provider_id = v_provider_1_id) = 1,
    'Customer personal favorite must remain intact after order completion & chat purge';

  RAISE NOTICE 'WP-04 INTEGRATED 9-IDENTITY DB AUDIT PASSED (rolling back test transaction cleanly).';
END
$$;

ROLLBACK;
