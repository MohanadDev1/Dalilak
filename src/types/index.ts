/**
 * Core shared TypeScript types used across architectural boundaries.
 * Domain-specific types belong inside their respective `src/features/<feature>/types.ts`.
 */

/**
 * Supported application locales and text directions.
 */
export type Locale = "ar" | "en";
export type Direction = "rtl" | "ltr";

/**
 * Platform-level access roles.
 *
 * Business Rule: A single standard `"user"` account acts as a Service Seeker
 * (customer) by default and can activate a Provider Profile without creating
 * a separate account.
 */
export type PlatformRole = "user" | "moderator" | "admin";

/**
 * Workspace mode for an authenticated user account.
 */
export type AccountMode = "customer" | "provider";

/**
 * Standardized error structure for Server Actions and service operations.
 */
export interface AppError {
  code: string;
  message: string;
  fieldErrors?: Record<string, string[]>;
  metadata?: Record<string, string | number | boolean | null>;
}

/**
 * Discriminated union return type for all Server Actions.
 * Ensures predictable, type-safe error handling across features without throwing
 * unhandled exceptions across the network boundary.
 */
export type ActionResult<T = void> =
  | { success: true; data: T }
  | { success: false; error: AppError };

/**
 * Standard pagination query parameters.
 */
export interface PaginationParams {
  page?: number;
  pageSize?: number;
}

/**
 * Standard paginated response envelope.
 */
export interface PaginatedResult<T> {
  items: readonly T[];
  totalCount: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

export type {
  Json,
  Tables,
  TablesInsert,
  TablesUpdate,
  Enums,
  CompositeTypes,
  LocationLevel,
  ProviderVerificationStatus,
  ProviderDeliveryPreference,
  ServicePricingModel,
  ServiceDeliveryMode,
  ServicePublicationStatus,
  SkillProficiencyLevel,
  QualificationType,
  QualificationVerificationStatus,
  ServiceRequestStatus,
  ReportTargetType,
  ReportReasonCategory,
  ReportStatus,
  NotificationType,
  LocationRow,
  ProfileRow,
  PublicProfileViewRow,
  CategoryRow,
  SubcategoryRow,
  ProviderProfileRow,
  ProviderFavoriteRow,
  QualificationRow,
  PublicQualificationViewRow,
  ServiceRow,
  PortfolioItemRow,
  ReviewRow,
  ServiceRequestRow,
  RequestDeliveryRow,
  RequestDeliveryFileRow,
  RequestDeadlineExtensionRow,
  RequestDeadlineReminderRow,
  RequestDisputeRow,
  RequestMessageRow,
  RequestChatReadStateRow,
  RequestStatusHistoryRow,
  NotificationRow,
  ProviderPaymentMethodRow,
  PaymentReceiptRow,
  PaymentReceiptAuditLogRow,
  EmailOtpChallengeRow,
  AiUsageLogRow,
  Database,
} from "./database";

export { Constants } from "./database";

export type {
  AdminRole,
  AdminRoleTranslationKey,
  AdminNavTitleKey,
  AdminModuleDescKey,
  AdminModuleTitleKey,
  AdminRoleRow,
  AdminUserContext,
  AdminOverviewStats,
  AdminOperationalQueueCounts,
  AdminShellTaskCounters,
  AdminRecentAuditItem,
  AdminNavItem,
} from "./admin";

export type {
  UserAccountStatus,
  AccountStatusFilter,
  AdminUserRoleFilter,
  AdminUserAccountTypeFilter,
  AdminUserVerificationFilter,
  AdminUserAdminRoleFilter,
  AdminUserSortOption,
  AdminUserPageSize,
  AdminAuditActionType,
  AdminAuditLogRow,
  AdminUserProviderBrief,
  AdminManagedUserListItem,
  AdminUserQualificationBrief,
  AdminUserRecentRequestItem,
  AdminUserRecentReviewItem,
  AdminManagedProviderDetail,
  AdminAuditLogEntry,
  AdminUserActivitySummary,
  AdminUserAdminAssignment,
  AdminUserAuditLogsMeta,
  AdminManagedUserDetail,
  AdminUserListFilters,
  AdminUserListResult,
  ExportAdminUsersCsvResult,
  LoadMoreUserAuditLogsResult,
  UpdateUserStatusInput,
  UpdateUserStatusResult,
} from "./admin-user";

export type {
  CategoryStatusFilter,
  CategoryManagementErrorCode,
  AdminSubcategoryRecord,
  AdminCategoryRecord,
  AdminCategoryStats,
  AdminCategoriesOverviewData,
  AdminCategoryMutationInput,
  UpdateAdminCategoryInput,
  AdminSubcategoryMutationInput,
  UpdateAdminSubcategoryInput,
  ToggleCategoryStatusInput,
  ToggleSubcategoryStatusInput,
  ReassignCategoryServicesInput,
  ReassignCategoryServicesResult,
  DeleteAdminCategoryInput,
  DeleteAdminCategoryResult,
  DeleteAdminSubcategoryInput,
  DeleteAdminSubcategoryResult,
  SwapAdminCategoryOrderInput,
  SwapAdminCategoryOrderResult,
  CategoryValidationMessages,
} from "./category";

export type {
  ContactMethodKind,
  ContactValidationFailureReason,
  ContactVisibilityInput,
  FormattedPhoneContact,
  FormattedEmailContact,
  PhoneValidationResult,
  EmailValidationResult,
  WhatsAppContactChannel,
  ResolvedProviderContactInfo,
  ProviderContactIdentity,
} from "./provider-contact";

export type {
  DeliveryMode,
  DeliveryReviewStatus,
  AllowedDeliveryMimeType,
  DeliveryExternalLink,
  RequestDeliveryFileItem,
  RequestDeliveryItem,
  RequestDeliveriesData,
  RequestRevisionInput,
  ConfirmDeliveryInput,
} from "./delivery";

export type {
  OrderChatConnectionStatus,
  OrderChatDeliveryState,
  OrderChatMessage,
  OrderChatReadState,
  OrderChatCursor,
  OrderChatInitialData,
  OrderChatPageResult,
  SendOrderChatMessageInput,
  SendOrderChatMessageResult,
} from "./chat";

export type {
  DisputeReasonCategory,
  DisputeStatus,
  DisputeResolutionOutcome,
  RequestDisputeItem,
  RequestDisputesData,
  OpenRequestDisputeInput,
  AdminResolveDisputeInput,
  AdminSetEvidenceHoldInput,
} from "./dispute";

export type {
  TransactionDeadlineStageType,
  ExtendableDeadlineStageType,
  DeadlineExtensionStatus,
  DeadlineUrgencyState,
  TransactionDeadlinePolicySettings,
  RequestDeadlineExtensionItem,
  RequestDeadlineSnapshot,
  RequestStageDeadlineExtensionInput,
  RespondStageDeadlineExtensionInput,
} from "./deadline";

export type {
  TrustViolationCategory,
  TrustViolationSeverity,
  TrustRoleContext,
  TrustLedgerEntryKind,
  TrustApprovalStatus,
  TrustAppealStatus,
  TrustStandingTier,
  TrustRestrictionType,
  TrustCapability,
  PublicProviderTrustMetrics,
  TrustEnforcementThresholds,
  TrustViolationPolicyEntry,
  TrustEnforcementPolicy,
  UserTrustViolationItem,
  UserTrustRestrictionItem,
  UserTrustCenterData,
  TrustCapabilityEvaluation,
  AdminTrustLedgerItem,
} from "./trust";

