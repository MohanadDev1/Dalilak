-- Read-only structural smoke test of the initial Laravel port, run as its owner.
BEGIN READ ONLY;
DO $check$
BEGIN
 IF current_database() NOT IN ('dalilak_local', 'dalilak_test') THEN
   RAISE EXCEPTION 'Use a disposable local fixture database';
 END IF;
 IF (SELECT count(*) FROM pg_class WHERE relnamespace='public'::regnamespace AND relkind='r' AND relrowsecurity) <> 41
 OR (SELECT count(*) FROM pg_policies WHERE schemaname='public') <> 113
 OR (SELECT count(*) FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE c.relnamespace='public'::regnamespace AND NOT t.tgisinternal) <> 74
 OR (SELECT count(*) FROM pg_views WHERE schemaname='public') <> 2
 OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname='trg_z_prevent_duplicate_pending_payment_receipt' AND tgenabled='O')
 OR NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgfoid='public.prevent_duplicate_active_service_request()'::regprocedure AND tgenabled='O')
 THEN RAISE EXCEPTION 'Schema mismatch'; END IF;
 IF (SELECT count(*) FROM public.categories) <> 11
 OR (SELECT count(*) FROM public.locations) <> 26
 OR (SELECT count(*) FROM public.subcategories) <> 21
 OR (SELECT count(*) FROM public.platform_settings) <> 10
 OR EXISTS (SELECT 1 FROM public.users)
 THEN RAISE EXCEPTION 'Expected freshly seeded reference data only'; END IF;
 IF (public.search_marketplace() #>> '{services,total}')::int IS DISTINCT FROM 0
 OR EXISTS (SELECT FROM public.public_profiles)
 OR EXISTS (SELECT FROM public.public_qualifications)
 THEN RAISE EXCEPTION 'Unexpected search or view result on reference-only seed'; END IF;
END
$check$;
COMMIT;
