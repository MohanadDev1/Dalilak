import {
  createSeedAdminClient,
  DEMO_SEED_TAG,
  listDemoAuthUsers,
} from "./demo-seed-env.mjs";
import {
  DEMO_PORTFOLIO_ITEMS,
  DEMO_PROVIDER_PROFILES,
  DEMO_QUALIFICATIONS,
  DEMO_REVIEWS,
  DEMO_SERVICE_REQUESTS,
  DEMO_SERVICES,
  DEMO_USERS,
} from "./demo-seed-data.mjs";

const DEFAULT_DEMO_PASSWORD =
  process.env.DEMO_SEED_PASSWORD?.trim() || "MasarikDemo!2026";

function assertNoError(error, context) {
  if (error) {
    throw new Error(`[seed:demo] ${context}: ${error.message}`);
  }
}

async function resolveExistingCatalogs(supabase) {
  const [catsRes, subsRes, locsRes] = await Promise.all([
    supabase
      .from("categories")
      .select("id, slug, name_ar, name_en, is_active")
      .eq("is_active", true),
    supabase
      .from("subcategories")
      .select("id, category_id, slug, name_ar, name_en, is_active")
      .eq("is_active", true),
    supabase.from("locations").select("id, slug, level, name_ar, name_en"),
  ]);

  assertNoError(catsRes.error, "Failed to read active categories");
  assertNoError(subsRes.error, "Failed to read active subcategories");
  assertNoError(locsRes.error, "Failed to read locations");

  const categoryBySlug = new Map();
  for (const row of catsRes.data ?? []) {
    categoryBySlug.set(row.slug, row);
  }

  const subcategoryByKey = new Map();
  for (const row of subsRes.data ?? []) {
    subcategoryByKey.set(`${row.category_id}:${row.slug}`, row);
  }

  const locationBySlug = new Map();
  for (const row of locsRes.data ?? []) {
    locationBySlug.set(row.slug, row);
  }

  return { categoryBySlug, subcategoryByKey, locationBySlug };
}

async function ensureDemoAuthUsers(supabase) {
  const existingDemoUsers = await listDemoAuthUsers(supabase);
  const byEmail = new Map(
    existingDemoUsers.map((u) => [u.email.trim().toLowerCase(), u]),
  );

  const userIdByKey = new Map();
  let createdCount = 0;
  let reusedCount = 0;

  for (const spec of DEMO_USERS) {
    const emailLower = spec.email.trim().toLowerCase();
    const existing = byEmail.get(emailLower);

    if (existing) {
      userIdByKey.set(spec.key, existing.id);
      reusedCount += 1;
      continue;
    }

    const { data, error } = await supabase.auth.admin.createUser({
      email: emailLower,
      password: DEFAULT_DEMO_PASSWORD,
      email_confirm: true,
      user_metadata: {
        full_name: spec.full_name,
        is_demo_seed: true,
        demo_seed_tag: DEMO_SEED_TAG,
        demo_kind: spec.kind,
      },
    });
    assertNoError(error, `Failed to create demo auth user ${emailLower}`);

    userIdByKey.set(spec.key, data.user.id);
    createdCount += 1;
  }

  return { userIdByKey, createdCount, reusedCount };
}

async function main() {
  const supabase = createSeedAdminClient();

  console.log("Seeding MASARIK demo dataset (T-046)...");

  // 1. Verify existing live catalog tables (never duplicate or alter them)
  const { categoryBySlug, subcategoryByKey, locationBySlug } =
    await resolveExistingCatalogs(supabase);

  const requiredCategorySlugs = Array.from(
    new Set([
      ...DEMO_PROVIDER_PROFILES.map((p) => p.primaryCategorySlug),
      ...DEMO_SERVICES.map((s) => s.categorySlug),
    ]),
  );
  for (const slug of requiredCategorySlugs) {
    if (!categoryBySlug.has(slug)) {
      throw new Error(
        `Required active category "${slug}" was not found in public.categories.`,
      );
    }
  }

  // 2. Ensure demo auth users exist (strictly isolated `@demo.masarik.local` accounts)
  const { userIdByKey, createdCount, reusedCount } =
    await ensureDemoAuthUsers(supabase);

  // 3. Upsert demo profiles (all demo accounts strictly have standard `role: "user"`)
  const profileRows = DEMO_USERS.map((spec) => {
    const userId = userIdByKey.get(spec.key);
    const location = locationBySlug.get(spec.locationSlug) ?? null;
    return {
      id: userId,
      full_name: spec.full_name,
      avatar_url: spec.avatar_url,
      bio: spec.bio,
      city: spec.city,
      area: spec.area,
      location_id: location?.id ?? null,
      phone: spec.phone,
      contact_email: spec.contact_email,
      is_phone_visible: spec.is_phone_visible,
      is_email_visible: spec.is_email_visible,
      role: "user",
      preferred_locale: spec.preferred_locale,
      is_active: true,
    };
  });

  const { error: profilesErr } = await supabase
    .from("profiles")
    .upsert(profileRows, { onConflict: "id" });
  assertNoError(profilesErr, "Failed to upsert demo profiles");

  // 4. Upsert demo provider profiles
  const providerRows = DEMO_PROVIDER_PROFILES.map((p) => {
    const userId = userIdByKey.get(p.userKey);
    const category = categoryBySlug.get(p.primaryCategorySlug);
    const location = locationBySlug.get(p.locationSlug) ?? null;
    return {
      id: p.id,
      user_id: userId,
      slug: p.slug,
      display_name: p.display_name,
      headline_ar: p.headline_ar,
      headline_en: p.headline_en,
      bio_ar: p.bio_ar,
      bio_en: p.bio_en,
      primary_category_id: category.id,
      primary_specialization: p.primary_specialization,
      skills: p.skills,
      experience_summary: p.experience_summary,
      city: p.city,
      area: p.area,
      location_id: location?.id ?? null,
      delivery_preference: p.delivery_preference,
      years_of_experience: p.years_of_experience,
      verification_status: p.verification_status,
      verified_at: p.verified_at,
      is_available: p.is_available,
      is_published: p.is_published,
    };
  });

  const { error: providersErr } = await supabase
    .from("provider_profiles")
    .upsert(providerRows, { onConflict: "id" });
  assertNoError(providersErr, "Failed to upsert demo provider_profiles");

  // 5. Upsert demo qualifications (zero Storage uploads — document_storage_path = null)
  const qualificationRows = DEMO_QUALIFICATIONS.map((q) => ({
    id: q.id,
    provider_id: q.providerId,
    title: q.title,
    institution_name: q.institution_name,
    credential_type: q.credential_type,
    issue_year: q.issue_year,
    document_storage_path: null,
    document_file_name: null,
    verification_status: q.verification_status,
    verified_at: q.verified_at,
  }));

  const { error: qualsErr } = await supabase
    .from("qualifications")
    .upsert(qualificationRows, { onConflict: "id" });
  assertNoError(qualsErr, "Failed to upsert demo qualifications");

  // 6. Upsert demo services across all 5 active categories
  const serviceRows = DEMO_SERVICES.map((s) => {
    const category = categoryBySlug.get(s.categorySlug);
    const subcategory = subcategoryByKey.get(
      `${category.id}:${s.subcategorySlug}`,
    );
    if (!subcategory) {
      throw new Error(
        `Subcategory "${s.subcategorySlug}" under "${s.categorySlug}" was not found.`,
      );
    }
    const location = locationBySlug.get(s.locationSlug) ?? null;

    return {
      id: s.id,
      provider_id: s.providerId,
      category_id: category.id,
      subcategory_id: subcategory.id,
      location_id: location?.id ?? null,
      slug: s.slug,
      title_ar: s.title_ar,
      title_en: s.title_en,
      description_ar: s.description_ar,
      description_en: s.description_en,
      pricing_model: s.pricing_model,
      price_amount: s.price_amount,
      currency_code: s.currency_code,
      pricing_unit: s.pricing_unit,
      delivery_mode: s.delivery_mode,
      delivery_type: s.delivery_type,
      city: s.city,
      area: s.area,
      cover_image_url: s.cover_image_url,
      status: s.status,
      is_active: s.status === "published",
    };
  });

  const { error: servicesErr } = await supabase
    .from("services")
    .upsert(serviceRows, { onConflict: "id" });
  assertNoError(servicesErr, "Failed to upsert demo services");

  // 7. Upsert demo portfolio items (lightweight external HTTPS image URLs only)
  const portfolioRows = DEMO_PORTFOLIO_ITEMS.map((item) => ({
    id: item.id,
    provider_id: item.providerId,
    title: item.title,
    description: item.description,
    image_url: item.image_url,
    is_published: item.is_published,
  }));

  const { error: portfolioErr } = await supabase
    .from("portfolio_items")
    .upsert(portfolioRows, { onConflict: "id" });
  assertNoError(portfolioErr, "Failed to upsert demo portfolio_items");

  // 8. Seed demo service requests idempotently, respecting DB status transition triggers
  const demoRequestIds = DEMO_SERVICE_REQUESTS.map((r) => r.id);
  const { data: existingRequests, error: existingReqErr } = await supabase
    .from("service_requests")
    .select("id, status")
    .in("id", demoRequestIds);
  assertNoError(existingReqErr, "Failed to check existing demo service_requests");

  const existingReqStatusById = new Map(
    (existingRequests ?? []).map((r) => [r.id, r.status]),
  );

  let requestsInserted = 0;
  let requestsReused = 0;

  for (const req of DEMO_SERVICE_REQUESTS) {
    const customerId = userIdByKey.get(req.customerKey);
    const currentStatus = existingReqStatusById.get(req.id);

    if (!currentStatus) {
      const { error: insertErr } = await supabase
        .from("service_requests")
        .insert({
          id: req.id,
          customer_id: customerId,
          provider_id: req.providerId,
          service_id: req.serviceId,
          description: req.description,
          location: req.location,
          delivery_type: req.delivery_type,
          status: "pending",
        });
      assertNoError(insertErr, `Failed to insert demo request ${req.id}`);
      requestsInserted += 1;

      for (const nextStatus of req.transitions) {
        const { error: stepErr } = await supabase
          .from("service_requests")
          .update({ status: nextStatus })
          .eq("id", req.id);
        assertNoError(
          stepErr,
          `Failed to transition demo request ${req.id} to ${nextStatus}`,
        );
      }
    } else {
      requestsReused += 1;
      // Only update non-status descriptive metadata if already at target status
      if (currentStatus !== req.targetStatus) {
        const remainingIdx = req.transitions.indexOf(currentStatus);
        const pendingSteps =
          currentStatus === "pending"
            ? req.transitions
            : remainingIdx >= 0
              ? req.transitions.slice(remainingIdx + 1)
              : [];
        for (const nextStatus of pendingSteps) {
          const { error: stepErr } = await supabase
            .from("service_requests")
            .update({ status: nextStatus })
            .eq("id", req.id);
          assertNoError(
            stepErr,
            `Failed to advance demo request ${req.id} to ${nextStatus}`,
          );
        }
      }
    }
  }

  // 9. Upsert verified demo reviews tied strictly to completed demo requests
  const reviewRows = DEMO_REVIEWS.map((rev) => ({
    id: rev.id,
    customer_id: userIdByKey.get(rev.customerKey),
    provider_id: rev.providerId,
    service_request_id: rev.serviceRequestId,
    rating: rev.rating,
    comment: rev.comment,
    is_visible: rev.is_visible,
  }));

  const { error: reviewsErr } = await supabase
    .from("reviews")
    .upsert(reviewRows, { onConflict: "id" });
  assertNoError(reviewsErr, "Failed to upsert demo reviews");

  // 10. Collect verified post-seed counts for demo records
  const [historyRes, notificationsRes] = await Promise.all([
    supabase
      .from("request_status_history")
      .select("id", { count: "exact", head: true })
      .in("request_id", demoRequestIds),
    supabase
      .from("notifications")
      .select("id", { count: "exact", head: true })
      .in("related_entity_id", demoRequestIds),
  ]);

  const statusBreakdown = {};
  for (const r of DEMO_SERVICE_REQUESTS) {
    statusBreakdown[r.targetStatus] = (statusBreakdown[r.targetStatus] ?? 0) + 1;
  }

  console.log(
    JSON.stringify(
      {
        status: "ok",
        tag: DEMO_SEED_TAG,
        demoAuthUsers: {
          total: DEMO_USERS.length,
          created: createdCount,
          reused: reusedCount,
        },
        seededDemoRecords: {
          categoriesCovered: requiredCategorySlugs.length,
          profiles: profileRows.length,
          provider_profiles: providerRows.length,
          qualifications: qualificationRows.length,
          services: serviceRows.length,
          portfolio_items: portfolioRows.length,
          service_requests: DEMO_SERVICE_REQUESTS.length,
          serviceRequestsAction: {
            inserted: requestsInserted,
            reused: requestsReused,
          },
          serviceRequestStates: statusBreakdown,
          request_status_history: historyRes.count ?? 0,
          notifications: notificationsRes.count ?? 0,
          reviews: reviewRows.length,
        },
      },
      null,
      2,
    ),
  );
}

main().catch((error) => {
  console.error(error.message || error);
  process.exit(1);
});
