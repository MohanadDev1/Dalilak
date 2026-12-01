import type {
  AdminManagedUserListItem,
  AdminRole,
  AdminUserAdminAssignment,
  AdminUserAuditLogsMeta,
  AdminUserListResult,
  AdminUserQualificationBrief,
  AdminUserRecentRequestItem,
  AdminUserRecentReviewItem,
  PlatformRole,
  QualificationVerificationStatus,
  UserAccountStatus,
} from "@/types";

export const ADMIN_USER_AUDIT_DEFAULT_LIMIT = 25;
export const ADMIN_USER_AUDIT_PAGE_SIZE = 10;
export const ADMIN_USER_AUDIT_MAX_LIMIT = 100;

export function normalizeAuditPagination(options?: {
  limit?: number;
  offset?: number;
}): { limit: number; offset: number } {
  const rawLimit = options?.limit ?? ADMIN_USER_AUDIT_DEFAULT_LIMIT;
  const rawOffset = options?.offset ?? 0;

  const limit = Number.isFinite(rawLimit)
    ? Math.min(Math.max(Math.floor(rawLimit), 1), ADMIN_USER_AUDIT_MAX_LIMIT)
    : ADMIN_USER_AUDIT_DEFAULT_LIMIT;
  const offset = Number.isFinite(rawOffset)
    ? Math.max(Math.floor(rawOffset), 0)
    : 0;

  return { limit, offset };
}

export function normalizeAccountStatus(
  rawStatus: unknown,
  fallbackIsActive: unknown,
): UserAccountStatus {
  if (rawStatus === "suspended") return "suspended";
  if (rawStatus === "active") return "active";
  return fallbackIsActive === false ? "suspended" : "active";
}

function normalizeOptionalAdminRole(raw: unknown): AdminRole | null {
  if (raw === "super_admin" || raw === "admin" || raw === "support_admin") {
    return raw;
  }
  return null;
}

export function mapRawAdminUserListItem(
  raw: Record<string, unknown>,
): AdminManagedUserListItem {
  const isActive = raw.is_active !== false;
  const accountStatus = normalizeAccountStatus(raw.account_status, isActive);
  const rawProvider =
    raw.provider_summary && typeof raw.provider_summary === "object"
      ? (raw.provider_summary as Record<string, unknown>)
      : null;

  return {
    id: String(raw.id),
    fullName: String(raw.full_name ?? ""),
    email: raw.email ? String(raw.email) : null,
    contactEmail: raw.contact_email ? String(raw.contact_email) : null,
    phone: raw.phone ? String(raw.phone) : null,
    avatarUrl: raw.avatar_url ? String(raw.avatar_url) : null,
    role: (raw.role as PlatformRole) ?? "user",
    adminRole: normalizeOptionalAdminRole(raw.admin_role),
    isLegacyProfileAdmin: Boolean(raw.is_legacy_profile_admin),
    accountStatus,
    isActive,
    city: raw.city ? String(raw.city) : null,
    area: raw.area ? String(raw.area) : null,
    preferredLocale: raw.preferred_locale === "en" ? "en" : "ar",
    lastSignInAt: raw.last_sign_in_at ? String(raw.last_sign_in_at) : null,
    createdAt: String(raw.created_at ?? ""),
    updatedAt: String(raw.updated_at ?? raw.created_at ?? ""),
    suspendedAt: raw.suspended_at ? String(raw.suspended_at) : null,
    suspensionReason: raw.suspension_reason
      ? String(raw.suspension_reason)
      : null,
    hasProviderProfile: Boolean(raw.has_provider_profile ?? rawProvider),
    providerSummary: rawProvider
      ? {
          id: String(rawProvider.id),
          slug: String(rawProvider.slug ?? ""),
          displayName: String(rawProvider.display_name ?? ""),
          verificationStatus:
            (rawProvider.verification_status as NonNullable<
              AdminManagedUserListItem["providerSummary"]
            >["verificationStatus"]) ?? "unverified",
          isPublished: Boolean(rawProvider.is_published),
        }
      : null,
  };
}

export function parseAdminUserListRpcPayload(
  raw: unknown,
  page: number,
  pageSize: number,
): AdminUserListResult | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const payload = raw as Record<string, unknown>;
  const rawItems = Array.isArray(payload.items)
    ? (payload.items as Record<string, unknown>[])
    : [];
  const totalCount = Number(payload.total_count ?? 0);
  const activeCount = Number(payload.active_count ?? 0);
  const suspendedCount = Number(payload.suspended_count ?? 0);
  const providersCount = Number(payload.providers_count ?? 0);

  if (
    !Number.isFinite(totalCount) ||
    !Number.isFinite(activeCount) ||
    !Number.isFinite(suspendedCount) ||
    !Number.isFinite(providersCount)
  ) {
    return null;
  }

  return {
    items: rawItems.map(mapRawAdminUserListItem),
    totalCount: Math.max(0, Math.floor(totalCount)),
    activeCount: Math.max(0, Math.floor(activeCount)),
    suspendedCount: Math.max(0, Math.floor(suspendedCount)),
    providersCount: Math.max(0, Math.floor(providersCount)),
    page,
    pageSize,
    totalPages: Math.max(1, Math.ceil(Math.max(0, totalCount) / pageSize)),
  };
}

export function mapRawAdminAssignment(
  raw: unknown,
): AdminUserAdminAssignment | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    return null;
  }

  const record = raw as Record<string, unknown>;
  if (typeof record.role !== "string" || record.role.trim().length === 0) {
    return null;
  }

  return {
    role: record.role,
    permissions: Array.isArray(record.permissions)
      ? record.permissions.map(String)
      : [],
    isActive: record.is_active !== false,
    isSuperAdmin: Boolean(record.is_super_admin),
    isLegacyProfileAdmin: Boolean(record.is_legacy_profile_admin),
    notes: record.notes ? String(record.notes) : null,
    assignedBy: record.assigned_by ? String(record.assigned_by) : null,
    assignedByName: record.assigned_by_name
      ? String(record.assigned_by_name)
      : null,
    createdAt: String(record.created_at ?? ""),
    updatedAt: String(record.updated_at ?? ""),
  };
}

export function mapRawAuditLogsMeta(
  raw: unknown,
  fallbackCount: number,
  fallbackLimit: number,
  fallbackOffset: number,
): AdminUserAuditLogsMeta {
  if (raw && typeof raw === "object" && !Array.isArray(raw)) {
    const record = raw as Record<string, unknown>;
    const totalCount = Number(record.total_count ?? fallbackCount);
    const limit = Number(record.limit ?? fallbackLimit);
    const offset = Number(record.offset ?? fallbackOffset);
    return {
      totalCount: Number.isFinite(totalCount)
        ? Math.max(0, Math.floor(totalCount))
        : fallbackCount,
      limit: Number.isFinite(limit) ? Math.max(1, Math.floor(limit)) : fallbackLimit,
      offset: Number.isFinite(offset)
        ? Math.max(0, Math.floor(offset))
        : fallbackOffset,
      hasMore: Boolean(record.has_more),
    };
  }

  return {
    totalCount: fallbackCount,
    limit: fallbackLimit,
    offset: fallbackOffset,
    hasMore: false,
  };
}

export function mapRawProviderQualifications(
  raw: unknown,
): AdminUserQualificationBrief[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === "object" && !Array.isArray(item)),
    )
    .map((q) => {
      const rawStatus = String(q.verification_status ?? "pending");
      const verificationStatus: QualificationVerificationStatus =
        rawStatus === "verified" ||
        rawStatus === "rejected" ||
        rawStatus === "pending"
          ? rawStatus
          : "pending";
      return {
        id: String(q.id ?? ""),
        title: String(q.title ?? ""),
        institutionName: String(q.institution_name ?? ""),
        credentialType: String(q.credential_type ?? "certificate"),
        issueYear:
          q.issue_year !== null && q.issue_year !== undefined
            ? Number(q.issue_year)
            : null,
        verificationStatus,
        verifiedAt: q.verified_at ? String(q.verified_at) : null,
        rejectionReason: q.rejection_reason ? String(q.rejection_reason) : null,
        hasSupportingDocument: Boolean(q.has_supporting_document),
        createdAt: String(q.created_at ?? ""),
      };
    });
}

export function mapRawRecentRequests(raw: unknown): AdminUserRecentRequestItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === "object" && !Array.isArray(item)),
    )
    .map((req) => ({
      id: String(req.id ?? ""),
      status: String(req.status ?? "pending"),
      roleInRequest: req.role_in_request === "provider" ? "provider" : "customer",
      serviceId: req.service_id ? String(req.service_id) : null,
      serviceTitleAr: req.service_title_ar ? String(req.service_title_ar) : null,
      serviceTitleEn: req.service_title_en ? String(req.service_title_en) : null,
      counterpartName: req.counterpart_name
        ? String(req.counterpart_name)
        : null,
      agreedAmount:
        req.agreed_amount !== null && req.agreed_amount !== undefined
          ? Number(req.agreed_amount)
          : null,
      agreedCurrency: req.agreed_currency ? String(req.agreed_currency) : null,
      createdAt: String(req.created_at ?? ""),
    }));
}

export function mapRawRecentReviews(raw: unknown): AdminUserRecentReviewItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((item): item is Record<string, unknown> =>
      Boolean(item && typeof item === "object" && !Array.isArray(item)),
    )
    .map((rev) => ({
      id: String(rev.id ?? ""),
      rating: Number(rev.rating ?? 0) || 0,
      comment: String(rev.comment ?? ""),
      isVisible: rev.is_visible !== false,
      roleInReview: rev.role_in_review === "recipient" ? "recipient" : "author",
      serviceRequestId: rev.service_request_id
        ? String(rev.service_request_id)
        : null,
      counterpartName: rev.counterpart_name
        ? String(rev.counterpart_name)
        : null,
      createdAt: String(rev.created_at ?? ""),
    }));
}
