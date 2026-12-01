import type { AdminManagedUserListItem } from "@/types";

/**
 * UTF-8 Byte Order Mark so Arabic headers and names render cleanly in
 * Microsoft Excel, LibreOffice Calc, and Google Sheets.
 */
export const CSV_UTF8_BOM = "\uFEFF";

export const MAX_ADMIN_USERS_CSV_ROWS = 500;

export interface AdminUserCsvLabels {
  headers: {
    userId: string;
    fullName: string;
    email: string;
    accountType: string;
    platformRole: string;
    adminRole: string;
    accountStatus: string;
    providerVerification: string;
    city: string;
    joinedAt: string;
    lastSignInAt: string;
  };
  values: {
    customer: string;
    provider: string;
    none: string;
    roles: Record<string, string>;
    adminRoles: Record<string, string>;
    statuses: Record<string, string>;
    verifications: Record<string, string>;
  };
}

const FORMULA_TRIGGER_PATTERN = /^[=+\-@\t\r]/;

/**
 * Escapes a single CSV value per RFC 4180 while neutralizing spreadsheet
 * formula injection (DDE / CSV injection via leading =, +, -, @, tab, CR).
 */
export function escapeCsvCell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value).replace(/\r\n/g, "\n").replace(/\r/g, "\n");
  if (FORMULA_TRIGGER_PATTERN.test(str)) {
    str = `'${str}`;
  }
  if (str.includes('"') || str.includes(",") || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

/**
 * Serializes filtered administrative user records to UTF-8 BOM CSV.
 * Strictly exports safe operational columns ONLY — never exports passwords,
 * auth tokens, phone numbers, internal suspension reasons, or private secrets.
 */
export function serializeAdminUsersToCsv(
  items: readonly AdminManagedUserListItem[],
  labels: AdminUserCsvLabels,
): string {
  const headerRow = [
    labels.headers.userId,
    labels.headers.fullName,
    labels.headers.email,
    labels.headers.accountType,
    labels.headers.platformRole,
    labels.headers.adminRole,
    labels.headers.accountStatus,
    labels.headers.providerVerification,
    labels.headers.city,
    labels.headers.joinedAt,
    labels.headers.lastSignInAt,
  ]
    .map(escapeCsvCell)
    .join(",");

  const dataRows = items.map((item) => {
    const accountTypeLabel = item.hasProviderProfile
      ? labels.values.provider
      : labels.values.customer;
    const platformRoleLabel =
      labels.values.roles[item.role] ?? item.role;
    const adminRoleLabel = item.adminRole
      ? (labels.values.adminRoles[item.adminRole] ?? item.adminRole)
      : labels.values.none;
    const statusLabel =
      labels.values.statuses[item.accountStatus] ?? item.accountStatus;
    const verificationLabel = item.providerSummary
      ? (labels.values.verifications[item.providerSummary.verificationStatus] ??
          item.providerSummary.verificationStatus)
      : labels.values.none;

    return [
      item.id,
      item.fullName,
      item.email ?? "",
      accountTypeLabel,
      platformRoleLabel,
      adminRoleLabel,
      statusLabel,
      verificationLabel,
      item.city ?? "",
      item.createdAt,
      item.lastSignInAt ?? "",
    ]
      .map(escapeCsvCell)
      .join(",");
  });

  return `${CSV_UTF8_BOM}${[headerRow, ...dataRows].join("\r\n")}`;
}
