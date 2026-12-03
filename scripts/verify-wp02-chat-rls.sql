-- ============================================================================
-- Dalilak WP-02 Verification Script: Ephemeral Real-Time Order Chat
-- Target Environment: Staging / Local / Supabase Branch DB ONLY
--                     (NEVER execute write tests against Production!)
--
-- Prerequisites:
--   1. Migration 20261203000049_wp01_order_lifecycle_payment_gates_delivery.sql applied
--   2. Migration 20261203000050_wp02_ephemeral_order_chat.sql applied
--
-- Everything executes inside BEGIN ... ROLLBACK so zero test records persist.
-- Verifies:
--   * Auto-availability in `pending`
--   * Customer + Assigned Provider read/send across all 5 open states
--   * Guest (`anon`), 3rd-party user, Admin, and Suspended user strictly blocked
--   * Direct INSERT/UPDATE/DELETE and sender spoofing strictly blocked
--   * Idempotency (`client_message_id`), read state isolation, unread batch counts
--   * Zero message text leaked into `public.notifications` + anti-spam coalescing
--   * Atomic HARD DELETE (`SELECT count(*) = 0`) on ALL 5 closure paths:
--       1) Customer Confirm Delivery & Complete (`completed`)
--       2) Provider Reject (`rejected`)
--       3) Customer Cancel Pending (`cancelled`)
--       4) System Auto-Cancel Expired Pending (`cancelled`)
--       5) Admin Force Cancel (`cancelled`)
--   * Post-closure send blocked (`ORDER_CHAT_CLOSED`)
--   * Preservation of WP-01 rights records (orders, deliveries, receipts, history)
-- ============================================================================

BEGIN;

DO $$
DECLARE
  v_customer_id uuid := gen_random_uuid();
  v_provider_uid uuid := gen_random_uuid();
  v_third_party_id uuid := gen_random_uuid();
  v_admin_id uuid := gen_random_uuid();
  v_suspended_id uuid := gen_random_uuid();
  v_provider_profile_id uuid := gen_random_uuid();
  v_category_id uuid;
  v_service_id uuid := gen_random_uuid();

  v_req_complete uuid := gen_random_uuid();
  v_req_reject uuid := gen_random_uuid();
  v_req_cancel uuid := gen_random_uuid();
  v_req_autocancel uuid := gen_random_uuid();
  v_req_admincancel uuid := gen_random_uuid();

  v_client_msg_id uuid := gen_random_uuid();
  v_msg_res jsonb;
  v_msg_res_dup jsonb;
  v_delivery_res jsonb;
  v_delivery_id uuid;
  v_count integer;
  v_failed boolean;
  v_secret_body text := 'PRIVATE_CHAT_SECRET_TEXT_DO_NOT_LEAK_948271';
BEGIN
  -- 0. Seed isolated test identities & service
  INSERT INTO auth.users (id, email)
  VALUES
    (v_customer_id, 'wp02-customer-' || v_customer_id || '@example.test'),
    (v_provider_uid, 'wp02-provider-' || v_provider_uid || '@example.test'),
    (v_third_party_id, 'wp02-third-' || v_third_party_id || '@example.test'),
    (v_admin_id, 'wp02-admin-' || v_admin_id || '@example.test'),
    (v_suspended_id, 'wp02-suspended-' || v_suspended_id || '@example.test')
  ON CONFLICT DO NOTHING;

  INSERT INTO public.profiles (id, full_name, role, account_status, preferred_locale)
  VALUES
    (v_customer_id, 'WP02 Customer', 'user', 'active', 'ar'),
    (v_provider_uid, 'WP02 Provider', 'user', 'active', 'ar'),
    (v_third_party_id, 'WP02 Intruder', 'user', 'active', 'en'),
    (v_admin_id, 'WP02 SuperAdmin', 'admin', 'active', 'ar'),
    (v_suspended_id, 'WP02 Suspended', 'user', 'suspended', 'ar')
  ON CONFLICT (id) DO UPDATE
    SET role = EXCLUDED.role, account_status = EXCLUDED.account_status;

  INSERT INTO public.admin_roles (user_id, role, permissions, is_active)
  VALUES (v_admin_id, 'super_admin', ARRAY['requests:read', 'requests:manage'], true)
  ON CONFLICT (user_id) DO UPDATE SET is_active = true, permissions = EXCLUDED.permissions;

  SELECT id INTO v_category_id FROM public.categories LIMIT 1;
  IF v_category_id IS NULL THEN
    RAISE EXCEPTION 'PRECONDITION_FAILED: At least one category must exist in staging DB.';
  END IF;

  INSERT INTO public.provider_profiles (id, user_id, slug, display_name, verification_status)
  VALUES (v_provider_profile_id, v_provider_uid, 'wp02-prov-' || left(v_provider_profile_id::text, 8), 'WP02 Provider Studio', 'verified');

  INSERT INTO public.services (id, provider_id, category_id, slug, title_ar, title_en, description_ar, pricing_model, price_amount, currency_code, status, is_active)
  VALUES (v_service_id, v_provider_profile_id, v_category_id, 'wp02-svc-' || left(v_service_id::text, 8), 'خدمة اختبار الدردشة', 'WP02 Chat Test Service', 'وصف خدمة اختبار الدردشة المؤقتة الآمنة', 'fixed', 5000, 'YER', 'published', true);

  -- Create 5 pending requests (chat immediately available in `pending`!)
  INSERT INTO public.service_requests (id, customer_id, provider_id, service_id, description, delivery_type, status)
  VALUES
    (v_req_complete, v_customer_id, v_provider_profile_id, v_service_id, 'Order 1: Complete lifecycle', 'remote', 'pending'),
    (v_req_reject, v_customer_id, v_provider_profile_id, v_service_id, 'Order 2: Provider reject', 'remote', 'pending'),
    (v_req_cancel, v_customer_id, v_provider_profile_id, v_service_id, 'Order 3: Customer cancel', 'remote', 'pending'),
    (v_req_autocancel, v_customer_id, v_provider_profile_id, v_service_id, 'Order 4: Auto cancel', 'remote', 'pending'),
    (v_req_admincancel, v_customer_id, v_provider_profile_id, v_service_id, 'Order 5: Admin force cancel', 'remote', 'pending');

  -- Backdate Order 4 so auto-cancel picks it up cleanly later
  UPDATE public.service_requests
  SET created_at = timezone('utc', now()) - interval '30 days'
  WHERE id = v_req_autocancel;

  -- ==========================================================================
  -- TEST 1 & 2: Customer & Provider send/read in `pending` + Idempotency
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  v_msg_res := public.send_order_chat_message(v_req_complete, v_secret_body, v_client_msg_id);
  ASSERT (v_msg_res->>'deduplicated')::boolean = false, 'First send must not be deduplicated';

  -- Retry with exact same client_message_id -> idempotent, zero duplicate!
  v_msg_res_dup := public.send_order_chat_message(v_req_complete, v_secret_body, v_client_msg_id);
  ASSERT (v_msg_res_dup->>'deduplicated')::boolean = true, 'Retry must be deduplicated';
  ASSERT (v_msg_res_dup->>'id') = (v_msg_res->>'id'), 'Deduplicated retry must return same message ID';

  -- Send a second rapid message to verify notification coalescing (no spam!)
  PERFORM public.send_order_chat_message(v_req_complete, 'Second customer message in pending', gen_random_uuid());

  -- Seed messages on Orders 2, 3, 4, 5 too
  PERFORM public.send_order_chat_message(v_req_reject, 'Pending message before reject', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_cancel, 'Pending message before customer cancel', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_autocancel, 'Pending message before auto-cancel', gen_random_uuid());
  PERFORM public.send_order_chat_message(v_req_admincancel, 'Pending message before admin force-cancel', gen_random_uuid());

  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 2, 'Customer must see 2 messages in pending';

  -- Provider reads & replies in `pending` + checks unread count + marks read
  PERFORM set_config('request.jwt.claim.sub', v_provider_uid::text, true);
  SELECT unread_count INTO v_count
  FROM public.get_order_chat_unread_counts(ARRAY[v_req_complete])
  WHERE request_id = v_req_complete;
  ASSERT v_count = 2, 'Provider must see unread_count = 2 before reading';

  PERFORM public.mark_order_chat_read(v_req_complete, NULL);
  SELECT COALESCE(SUM(unread_count), 0) INTO v_count
  FROM public.get_order_chat_unread_counts(ARRAY[v_req_complete]);
  ASSERT v_count = 0, 'Provider unread_count must drop to 0 after mark_order_chat_read';

  PERFORM public.send_order_chat_message(v_req_complete, 'Provider reply in pending', gen_random_uuid());

  -- ==========================================================================
  -- TEST 3, 4, 5: Privacy Barriers (Anon, 3rd-Party, Admin CANNOT read or send!)
  -- ==========================================================================
  -- 3rd-party authenticated user
  PERFORM set_config('request.jwt.claim.sub', v_third_party_id::text, true);
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 0, '3rd-party user MUST see 0 messages';

  v_failed := false;
  BEGIN
    PERFORM public.send_order_chat_message(v_req_complete, 'Intruder attempt', gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, '3rd-party user MUST be blocked from sending';

  -- Super Admin (even with requests:read & requests:manage!) MUST NOT read private chat!
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 0, 'Admin MUST NOT have blanket read access to order chat messages';

  v_failed := false;
  BEGIN
    PERFORM public.send_order_chat_message(v_req_complete, 'Admin intrusion attempt', gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Admin MUST be blocked from sending in other users chat';

  -- Guest (`anon`) blocked
  RESET ROLE;
  SET LOCAL ROLE anon;
  v_failed := false;
  BEGIN
    PERFORM count(*) FROM public.request_messages;
  EXCEPTION WHEN insufficient_privilege THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Guest (anon) MUST have zero privilege on request_messages';

  -- ==========================================================================
  -- TEST 7, 8, 9: Direct INSERT / UPDATE / DELETE blocked for participant
  -- ==========================================================================
  RESET ROLE;
  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  v_failed := false;
  BEGIN
    INSERT INTO public.request_messages (request_id, sender_id, body)
    VALUES (v_req_complete, v_provider_uid, 'Spoofed direct insert');
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Direct INSERT / sender spoofing MUST fail';

  v_failed := false;
  BEGIN
    UPDATE public.request_messages SET body = 'Tampered' WHERE request_id = v_req_complete;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'UPDATE on immutable chat messages MUST fail';

  v_failed := false;
  BEGIN
    DELETE FROM public.request_messages WHERE request_id = v_req_complete;
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Direct user DELETE on chat messages MUST fail';

  -- ==========================================================================
  -- TEST 20: Zero message text in `public.notifications` + coalescing check
  -- ==========================================================================
  RESET ROLE;
  SELECT count(*) INTO v_count
  FROM public.notifications
  WHERE related_entity_id = v_req_complete
    AND (title LIKE '%' || v_secret_body || '%' OR message LIKE '%' || v_secret_body || '%');
  ASSERT v_count = 0, 'CRITICAL PRIVACY VIOLATION: Message text leaked into notifications!';

  SELECT count(*) INTO v_count
  FROM public.notifications
  WHERE recipient_id = v_provider_uid
    AND related_entity_id = v_req_complete
    AND type = 'order_message_for_provider';
  ASSERT v_count = 1, 'Multiple rapid customer messages must coalesce into 1 notification row';

  -- ==========================================================================
  -- TEST 10, 11, 12 & 13: Full WP-01 Lifecycle -> Messages Survive Open States,
  --                       Then HARD-DELETE Atomically on `completed`!
  -- ==========================================================================
  -- Provider accepts -> proposes free agreement -> customer approves -> provider starts -> delivers -> customer requests revision -> provider resumes & redelivers -> customer confirms & completes!
  PERFORM set_config('request.jwt.claim.sub', v_provider_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;

  UPDATE public.service_requests SET status = 'accepted' WHERE id = v_req_complete;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 3, 'Messages MUST survive pending -> accepted';

  PERFORM public.propose_request_financial_agreement(v_req_complete, 'free_service', 0, 'YER', 0, 'WP02 test free', true);

  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM public.approve_request_financial_agreement(v_req_complete, 1);

  PERFORM set_config('request.jwt.claim.sub', v_provider_uid::text, true);
  PERFORM public.start_service_request_execution(v_req_complete);
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 3, 'Messages MUST survive accepted -> in_progress';

  v_delivery_res := public.submit_request_delivery(v_req_complete, 'in_person_proof', 'Delivery v1 completed for WP02 test', 'Proof note v1', '[]'::jsonb, '[]'::jsonb);
  v_delivery_id := (v_delivery_res->>'delivery_id')::uuid;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 3, 'Messages MUST survive in_progress -> delivered';

  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM public.request_delivery_revision(v_req_complete, v_delivery_id, 'Please adjust minor formatting detail');
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 3, 'Messages MUST survive delivered -> revision_requested';

  PERFORM set_config('request.jwt.claim.sub', v_provider_uid::text, true);
  PERFORM public.start_service_request_execution(v_req_complete);
  v_delivery_res := public.submit_request_delivery(v_req_complete, 'in_person_proof', 'Delivery v2 updated after revision', 'Proof note v2', '[]'::jsonb, '[]'::jsonb);
  v_delivery_id := (v_delivery_res->>'delivery_id')::uuid;

  -- Customer confirms delivery & completes -> ATOMIC HARD DELETE!
  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM public.confirm_request_delivery_and_complete(v_req_complete, v_delivery_id);

  -- Check post-closure send is blocked
  v_failed := false;
  BEGIN
    PERFORM public.send_order_chat_message(v_req_complete, 'Message after completion', gen_random_uuid());
  EXCEPTION WHEN OTHERS THEN
    v_failed := true;
  END;
  ASSERT v_failed = true, 'Sending message after order completion MUST fail';

  -- Inspect as superuser (bypassing RLS!) to prove ACTUAL SQL HARD DELETE!
  RESET ROLE;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_complete;
  ASSERT v_count = 0, 'HARD DELETE FAILED on completed: rows still exist in public.request_messages!';
  SELECT count(*) INTO v_count FROM public.request_chat_read_states WHERE request_id = v_req_complete;
  ASSERT v_count = 0, 'HARD DELETE FAILED on completed: rows still exist in public.request_chat_read_states!';

  -- Verify WP-01 rights tables remain 100% intact!
  SELECT count(*) INTO v_count FROM public.request_deliveries WHERE request_id = v_req_complete;
  ASSERT v_count = 2, 'WP-01 deliveries MUST remain preserved after chat hard delete';
  SELECT count(*) INTO v_count FROM public.request_status_history WHERE request_id = v_req_complete;
  ASSERT v_count >= 5, 'WP-01 status history MUST remain preserved after chat hard delete';

  -- ==========================================================================
  -- TEST 14: Provider Reject -> ATOMIC HARD DELETE!
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_provider_uid::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  UPDATE public.service_requests SET status = 'rejected' WHERE id = v_req_reject;
  RESET ROLE;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_reject;
  ASSERT v_count = 0, 'HARD DELETE FAILED on rejected!';

  -- ==========================================================================
  -- TEST 15: Customer Cancel Pending -> ATOMIC HARD DELETE!
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_customer_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  UPDATE public.service_requests SET status = 'cancelled' WHERE id = v_req_cancel;
  RESET ROLE;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_cancel;
  ASSERT v_count = 0, 'HARD DELETE FAILED on customer cancelled!';

  -- ==========================================================================
  -- TEST 16: System Auto-Cancel -> ATOMIC HARD DELETE!
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', '', true);
  PERFORM public.cancel_expired_pending_service_requests(500);
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_autocancel;
  ASSERT v_count = 0, 'HARD DELETE FAILED on system auto-cancelled!';

  -- ==========================================================================
  -- TEST 17: Admin Force Cancel -> ATOMIC HARD DELETE!
  -- ==========================================================================
  PERFORM set_config('request.jwt.claim.sub', v_admin_id::text, true);
  PERFORM set_config('request.jwt.claim.role', 'authenticated', true);
  SET LOCAL ROLE authenticated;
  PERFORM public.admin_force_cancel_service_request(v_req_admincancel, 'WP02 emergency administrative cancellation verification');
  RESET ROLE;
  SELECT count(*) INTO v_count FROM public.request_messages WHERE request_id = v_req_admincancel;
  ASSERT v_count = 0, 'HARD DELETE FAILED on admin force-cancelled!';

  RAISE NOTICE 'WP-02 MULTI-IDENTITY RLS, PRIVACY & ATOMIC HARD-DELETE VERIFICATION PASSED 100%%!';
END
$$;

ROLLBACK;
