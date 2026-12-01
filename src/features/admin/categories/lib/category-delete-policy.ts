import type { CategoryManagementErrorCode } from "@/types";

export interface CategoryDependencyCounts {
  servicesCount: number;
  providersCount: number;
  subcategoriesCount: number;
}

/**
 * Determines whether deleting a category requires reassigning dependent records
 * to another active category first.
 *
 * Includes `providersCount > 0` so primary provider category references are never
 * silently orphaned to NULL during a direct delete.
 */
export function doesCategoryRequireReassignment(
  counts: CategoryDependencyCounts,
): boolean {
  return (
    counts.servicesCount > 0 ||
    counts.providersCount > 0 ||
    counts.subcategoriesCount > 0
  );
}

export type ReassignFeedbackSummary =
  | { kind: "both"; servicesCount: number; providersCount: number }
  | { kind: "services"; servicesCount: number }
  | { kind: "providers"; providersCount: number }
  | { kind: "none" };

function toNonNegativeCount(value: number): number {
  if (!Number.isFinite(value) || value <= 0) {
    return 0;
  }
  return Math.floor(value);
}

/**
 * Classifies reassignment outcome counts so UI notifications accurately report
 * services-only, providers-only (`servicesCount === 0 && providersCount > 0`),
 * both, or zero-impact reassignments.
 */
export function resolveReassignFeedback(counts: {
  reassignedServicesCount: number;
  reassignedProvidersCount: number;
}): ReassignFeedbackSummary {
  const servicesCount = toNonNegativeCount(counts.reassignedServicesCount);
  const providersCount = toNonNegativeCount(counts.reassignedProvidersCount);

  if (servicesCount > 0 && providersCount > 0) {
    return { kind: "both", servicesCount, providersCount };
  }
  if (servicesCount > 0) {
    return { kind: "services", servicesCount };
  }
  if (providersCount > 0) {
    return { kind: "providers", providersCount };
  }
  return { kind: "none" };
}

export interface ParsedCategoryRpcError {
  code: CategoryManagementErrorCode;
  count?: number;
  isSubcategoryTarget?: boolean;
  isReassignCategoryRequired?: boolean;
}

function parseTrailingCount(message: string, prefix: string): number | undefined {
  const idx = message.indexOf(prefix);
  if (idx === -1) return undefined;
  const rawCount = message.slice(idx + prefix.length).trim().split(/\s+/)[0];
  if (!rawCount) return undefined;
  const parsed = Number.parseInt(rawCount, 10);
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : undefined;
}

/**
 * Maps deterministic error prefixes raised by atomic category/subcategory RPCs
 * into safe typed application error codes without ever exposing raw SQL details.
 */
export function parseCategoryRpcErrorCode(
  message?: string | null,
  dbCode?: string | null,
): ParsedCategoryRpcError {
  const msg = (message ?? "").trim();

  if (msg.includes("FORBIDDEN:")) {
    return { code: "FORBIDDEN" };
  }
  if (msg.includes("NOT_FOUND:")) {
    return { code: "NOT_FOUND" };
  }
  if (msg.includes("SAME_REASSIGN_TARGET:")) {
    return { code: "SAME_REASSIGN_TARGET" };
  }
  if (msg.includes("REASSIGN_CATEGORY_REQUIRED:")) {
    return {
      code: "VALIDATION_ERROR",
      isReassignCategoryRequired: true,
    };
  }
  if (msg.includes("INVALID_REASSIGN_SUBCATEGORY_TARGET:")) {
    return {
      code: "INVALID_REASSIGN_TARGET",
      isSubcategoryTarget: true,
    };
  }
  if (msg.includes("INVALID_REASSIGN_TARGET:")) {
    return {
      code: "INVALID_REASSIGN_TARGET",
      isSubcategoryTarget: false,
    };
  }
  if (msg.includes("SUBCATEGORY_HAS_SERVICES:")) {
    return {
      code: "SUBCATEGORY_HAS_SERVICES",
      count: parseTrailingCount(msg, "SUBCATEGORY_HAS_SERVICES:"),
    };
  }
  if (msg.includes("CATEGORY_HAS_SERVICES:")) {
    return {
      code: "CATEGORY_HAS_SERVICES",
      count: parseTrailingCount(msg, "CATEGORY_HAS_SERVICES:"),
    };
  }
  if (msg.includes("CATEGORY_HAS_PROVIDERS:")) {
    return {
      code: "CATEGORY_HAS_PROVIDERS",
      count: parseTrailingCount(msg, "CATEGORY_HAS_PROVIDERS:"),
    };
  }
  if (msg.includes("CATEGORY_HAS_SUBCATEGORIES:")) {
    return {
      code: "CATEGORY_HAS_SUBCATEGORIES",
      count: parseTrailingCount(msg, "CATEGORY_HAS_SUBCATEGORIES:"),
    };
  }
  if (msg.includes("VALIDATION_ERROR:")) {
    return { code: "VALIDATION_ERROR" };
  }

  const lower = msg.toLowerCase();
  if (
    dbCode === "42501" ||
    lower.includes("row-level security") ||
    lower.includes("permission denied")
  ) {
    return { code: "FORBIDDEN" };
  }

  return { code: "SERVER_ERROR" };
}
