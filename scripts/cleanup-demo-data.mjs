import {
  createSeedAdminClient,
  DEMO_EMAIL_DOMAIN,
  DEMO_SEED_TAG,
  isDemoAuthUser,
  listDemoAuthUsers,
} from "./demo-seed-env.mjs";
import {
  DEMO_PORTFOLIO_ITEMS,
  DEMO_PROVIDER_PROFILES,
  DEMO_QUALIFICATIONS,
  DEMO_REVIEWS,
  DEMO_SERVICE_REQUESTS,
  DEMO_SERVICES,
} from "./demo-seed-data.mjs";

function assertNoError(error, context) {
  if (error) {
    throw new Error(`[seed:demo:clean] ${context}: ${error.message}`);
  }
}

async function deleteByIds(supabase, table, column, ids) {
  if (!ids || ids.length === 0) {
    return 0;
  }
  const { data, error } = await supabase
    .from(table)
    .delete()
    .in(column, ids)
    .select("id");
  assertNoError(error, `Failed to delete demo rows from ${table}`);
  return data?.length ?? 0;
}

async function main() {
  const supabase = createSeedAdminClient();

  console.log(`Cleaning ONLY MASARIK demo dataset (${DEMO_SEED_TAG})...`);

  // Identify demo auth users strictly matching `@demo.masarik.local` + tag
  const demoAuthUsers = await listDemoAuthUsers(supabase);
  const demoUserIds = demoAuthUsers.map((u) => u.id);

  const demoProviderIds = DEMO_PROVIDER_PROFILES.map((p) => p.id);
  const demoQualificationIds = DEMO_QUALIFICATIONS.map((q) => q.id);
  const demoServiceIds = DEMO_SERVICES.map((s) => s.id);
  const demoPortfolioIds = DEMO_PORTFOLIO_ITEMS.map((item) => item.id);
  const demoRequestIds = DEMO_SERVICE_REQUESTS.map((r) => r.id);
  const demoReviewIds = DEMO_REVIEWS.map((r) => r.id);

  // Strict reverse FK deletion order (respecting ON DELETE RESTRICT on requests & reviews)
  const deletedReviewsById = await deleteByIds(
    supabase,
    "reviews",
    "id",
    demoReviewIds,
  );
  const deletedReviewsByReq = await deleteByIds(
    supabase,
    "reviews",
    "service_request_id",
    demoRequestIds,
  );

  const deletedNotifsByReq = await deleteByIds(
    supabase,
    "notifications",
    "related_entity_id",
    demoRequestIds,
  );
  const deletedNotifsByUser = await deleteByIds(
    supabase,
    "notifications",
    "recipient_id",
    demoUserIds,
  );

  const deletedHistory = await deleteByIds(
    supabase,
    "request_status_history",
    "request_id",
    demoRequestIds,
  );

  const deletedRequests = await deleteByIds(
    supabase,
    "service_requests",
    "id",
    demoRequestIds,
  );

  const deletedPortfolio = await deleteByIds(
    supabase,
    "portfolio_items",
    "id",
    demoPortfolioIds,
  );

  const deletedQualifications = await deleteByIds(
    supabase,
    "qualifications",
    "id",
    demoQualificationIds,
  );

  const deletedServices = await deleteByIds(
    supabase,
    "services",
    "id",
    demoServiceIds,
  );

  const deletedProviders = await deleteByIds(
    supabase,
    "provider_profiles",
    "id",
    demoProviderIds,
  );

  // Finally delete ONLY verified demo auth accounts (cascades their public.profiles rows)
  let deletedAuthUsers = 0;
  for (const user of demoAuthUsers) {
    if (!isDemoAuthUser(user)) {
      throw new Error(
        `Safety guard tripped: refused to delete non-demo user (${user.id}) outside ${DEMO_EMAIL_DOMAIN}.`,
      );
    }
    const { error } = await supabase.auth.admin.deleteUser(user.id);
    assertNoError(error, `Failed to delete demo auth user ${user.email}`);
    deletedAuthUsers += 1;
  }

  console.log(
    JSON.stringify(
      {
        status: "ok",
        tag: DEMO_SEED_TAG,
        deletedDemoRecords: {
          reviews: deletedReviewsById + deletedReviewsByReq,
          notifications: deletedNotifsByReq + deletedNotifsByUser,
          request_status_history: deletedHistory,
          service_requests: deletedRequests,
          portfolio_items: deletedPortfolio,
          qualifications: deletedQualifications,
          services: deletedServices,
          provider_profiles: deletedProviders,
          demo_auth_users_and_profiles: deletedAuthUsers,
        },
        preservedNote:
          "Existing real user accounts, active categories, subcategories, and locations were NOT modified or deleted.",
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
