"use server";

import { revalidatePath } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import { getTranslations } from "next-intl/server";

import {
  getAuthenticatedAccountContext,
  getCurrentAuthUser,
  resolveActiveMutationUser,
} from "@/features/authentication/queries";
import { DEFAULT_LOCALE } from "@/lib/constants";
import {
  isLaravelProviderAdapterEnabled,
  isSupabaseConfigured,
} from "@/lib/env";
import { getLaravelSessionToken } from "@/lib/laravel/auth-session";
import { laravelFetch } from "@/lib/laravel/client";
import { isValidLocale } from "@/lib/i18n/routing";
import { createSupabaseServerClient } from "@/lib/supabase";
import type { ActionResult, Database, Locale, ProviderProfileRow } from "@/types";
import {
  MAX_PROVIDER_PAYMENT_METHODS,
  PAYMENT_ERROR_CODES,
} from "../constants";
import { providerPaymentMethodSchema } from "../schemas";
import type {
  PaymentCurrencyCode,
  ProviderPaymentMethodItem,
  ProviderPaymentMethodType,
  UpsertProviderPaymentMethodInput,
} from "../types";

interface RawProviderPaymentMethodRow {
  id: string;
  provider_id: string;
  method_type: ProviderPaymentMethodType;
  provider_name: string;
  beneficiary_name: string;
  account_identifier: string;
  account_label: string | null;
  currency_code: PaymentCurrencyCode;
  instructions: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

function getPaymentMethodsTable(supabase: SupabaseClient<Database>) {
  return supabase.from("provider_payment_methods");
}

function resolveSafeLocale(locale?: string): Locale {
  return locale && isValidLocale(locale) ? (locale as Locale) : DEFAULT_LOCALE;
}

function mapPaymentMethodRow(
  row: RawProviderPaymentMethodRow,
): ProviderPaymentMethodItem {
  return {
    id: row.id,
    providerId: row.provider_id,
    methodType: row.method_type,
    providerName: row.provider_name,
    beneficiaryName: row.beneficiary_name,
    accountIdentifier: row.account_identifier,
    accountLabel: row.account_label,
    currencyCode: row.currency_code,
    instructions: row.instructions,
    isActive: Boolean(row.is_active),
    sortOrder: row.sort_order ?? 0,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function revalidateProviderPaymentPaths(): void {
  revalidatePath("/ar/provider/dashboard");
  revalidatePath("/en/provider/dashboard");
  revalidatePath("/ar/workspace");
  revalidatePath("/en/workspace");
  revalidatePath("/ar/provider/payment-methods");
  revalidatePath("/en/provider/payment-methods");
  revalidatePath("/ar/provider/requests");
  revalidatePath("/en/provider/requests");
  revalidatePath("/ar/customer/requests");
  revalidatePath("/en/customer/requests");
}

/**
 * Fetches all receiving payment methods configured by the currently authenticated provider.
 * Strictly owner-scoped (`provider_profiles.user_id === user.id`).
 */
export async function getProviderOwnPaymentMethods(): Promise<
  ProviderPaymentMethodItem[]
> {
  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return [];
    }
    const res = await laravelFetch<{ methods?: ProviderPaymentMethodItem[] }>(
      "/api/v1/provider/payment-methods",
      { method: "GET", bearerToken: token },
    );
    return res.ok && Array.isArray(res.data.methods) ? res.data.methods : [];
  }

  if (!isSupabaseConfigured()) {
    return [];
  }

  try {
    const authContext = await getAuthenticatedAccountContext();
    let providerId = authContext?.providerProfile?.id ?? null;

    if (!authContext) {
      const user = await getCurrentAuthUser();
      if (!user) {
        return [];
      }
      const supabaseFallback = await createSupabaseServerClient();
      const { data: providerFallback } = await supabaseFallback
        .from("provider_profiles")
        .select("id")
        .eq("user_id", user.id)
        .maybeSingle<Pick<ProviderProfileRow, "id">>();
      providerId = providerFallback?.id ?? null;
    }

    if (!providerId) {
      return [];
    }

    const supabase = await createSupabaseServerClient();
    const { data, error } = await getPaymentMethodsTable(supabase)
      .select("*")
      .eq("provider_id", providerId)
      .order("sort_order", { ascending: true })
      .order("created_at", { ascending: true });

    if (error || !Array.isArray(data)) {
      return [];
    }

    return (data as RawProviderPaymentMethodRow[]).map(mapPaymentMethodRow);
  } catch {
    return [];
  }
}

/**
 * Server Action: Add or update a provider's local transfer receiving method.
 */
export async function upsertProviderPaymentMethodAction(
  rawInput: UpsertProviderPaymentMethodInput,
  localeInput?: Locale,
): Promise<ActionResult<ProviderPaymentMethodItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ method: ProviderPaymentMethodItem }>(
      "/api/v1/provider/payment-methods",
      {
        method: "PUT",
        bearerToken: token,
        locale,
        body: {
          ...rawInput,
          isActive: rawInput.isActive ?? true,
        },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPay("feedback.methodSaveError"),
        },
      };
    }

    revalidateProviderPaymentPaths();
    return { success: true, data: res.data.method };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }
  const user = auth.user;

  const parsed = providerPaymentMethodSchema.safeParse({
    ...rawInput,
    isActive: rawInput.isActive ?? true,
  });

  if (!parsed.success) {
    const fieldErrors: Record<string, string[]> = {};
    let isAccountFormatError = false;
    let accountFormatMessage: string | null = null;
    for (const issue of parsed.error.issues) {
      const key = String(issue.path[0] ?? "root");
      if (!fieldErrors[key]) fieldErrors[key] = [];
      if (
        key === "accountIdentifier" &&
        (issue.message.startsWith("INVALID_PAYMENT_ACCOUNT_FORMAT:") ||
          rawInput.methodType)
      ) {
        isAccountFormatError = true;
        const formatMsg = tPay(
          `feedback.invalidAccountFormat.${rawInput.methodType}`,
        );
        accountFormatMessage = formatMsg;
        fieldErrors[key].push(formatMsg);
      } else {
        fieldErrors[key].push(tPay("feedback.validationError"));
      }
    }
    return {
      success: false,
      error: {
        code: isAccountFormatError
          ? PAYMENT_ERROR_CODES.INVALID_ACCOUNT_FORMAT
          : PAYMENT_ERROR_CODES.VALIDATION_ERROR,
        message: accountFormatMessage ?? tPay("feedback.validationError"),
        fieldErrors,
      },
    };
  }

  const supabase = await createSupabaseServerClient();
  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("id")
    .eq("user_id", user.id)
    .maybeSingle<Pick<ProviderProfileRow, "id">>();

  if (!provider) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.providerRequiredError"),
      },
    };
  }

  const values = parsed.data;

  // Update existing payment method owned by this provider
  if (values.id) {
    const { data: updated, error: updateError } = await getPaymentMethodsTable(
      supabase,
    )
      .update({
        method_type: values.methodType,
        provider_name: values.providerName,
        beneficiary_name: values.beneficiaryName,
        account_identifier: values.accountIdentifier,
        account_label: values.accountLabel,
        currency_code: values.currencyCode,
        instructions: values.instructions,
        is_active: values.isActive,
      })
      .eq("id", values.id)
      .eq("provider_id", provider.id)
      .select("*")
      .maybeSingle();

    if (updateError || !updated) {
      const isFormatErr = Boolean(
        updateError?.message?.includes("INVALID_PAYMENT_ACCOUNT_FORMAT"),
      );
      return {
        success: false,
        error: {
          code: isFormatErr
            ? PAYMENT_ERROR_CODES.INVALID_ACCOUNT_FORMAT
            : PAYMENT_ERROR_CODES.SAVE_FAILED,
          message: isFormatErr
            ? tPay(`feedback.invalidAccountFormat.${values.methodType}`)
            : tPay("feedback.methodSaveError"),
          ...(isFormatErr
            ? {
                fieldErrors: {
                  accountIdentifier: [
                    tPay(`feedback.invalidAccountFormat.${values.methodType}`),
                  ],
                },
              }
            : {}),
        },
      };
    }

    revalidateProviderPaymentPaths();
    return {
      success: true,
      data: mapPaymentMethodRow(updated as RawProviderPaymentMethodRow),
    };
  }

  // Enforce reasonable count cap when adding new method
  const { count } = await getPaymentMethodsTable(supabase)
    .select("id", { count: "exact", head: true })
    .eq("provider_id", provider.id);

  if (typeof count === "number" && count >= MAX_PROVIDER_PAYMENT_METHODS) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.LIMIT_REACHED,
        message: tPay("feedback.methodLimitReached", {
          max: MAX_PROVIDER_PAYMENT_METHODS,
        }),
      },
    };
  }

  const { data: inserted, error: insertError } = await getPaymentMethodsTable(
    supabase,
  )
    .insert({
      provider_id: provider.id,
      method_type: values.methodType,
      provider_name: values.providerName,
      beneficiary_name: values.beneficiaryName,
      account_identifier: values.accountIdentifier,
      account_label: values.accountLabel,
      currency_code: values.currencyCode,
      instructions: values.instructions,
      is_active: values.isActive,
      sort_order: typeof count === "number" ? count : 0,
    })
    .select("*")
    .single();

  if (insertError || !inserted) {
    const isFormatErr = Boolean(
      insertError?.message?.includes("INVALID_PAYMENT_ACCOUNT_FORMAT"),
    );
    return {
      success: false,
      error: {
        code: isFormatErr
          ? PAYMENT_ERROR_CODES.INVALID_ACCOUNT_FORMAT
          : PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: isFormatErr
          ? tPay(`feedback.invalidAccountFormat.${values.methodType}`)
          : tPay("feedback.methodSaveError"),
        ...(isFormatErr
          ? {
              fieldErrors: {
                accountIdentifier: [
                  tPay(`feedback.invalidAccountFormat.${values.methodType}`),
                ],
              },
            }
          : {}),
      },
    };
  }

  revalidateProviderPaymentPaths();
  return {
    success: true,
    data: mapPaymentMethodRow(inserted as RawProviderPaymentMethodRow),
  };
}

/**
 * Server Action: Toggle visibility (`is_active`) of a provider's payment method
 * without deleting historical records.
 */
export async function toggleProviderPaymentMethodActiveAction(
  methodId: string,
  isActive: boolean,
  localeInput?: Locale,
): Promise<ActionResult<ProviderPaymentMethodItem>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ method: ProviderPaymentMethodItem }>(
      `/api/v1/provider/payment-methods/${encodeURIComponent(methodId.trim())}/active`,
      {
        method: "PATCH",
        bearerToken: token,
        locale,
        body: { isActive: Boolean(isActive) },
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPay("feedback.methodSaveError"),
        },
      };
    }

    revalidateProviderPaymentPaths();
    return { success: true, data: res.data.method };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const supabase = await createSupabaseServerClient();
  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("id")
    .eq("user_id", auth.user.id)
    .maybeSingle<Pick<ProviderProfileRow, "id">>();

  if (!provider) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.providerRequiredError"),
      },
    };
  }

  const { data: updated, error } = await getPaymentMethodsTable(supabase)
    .update({ is_active: Boolean(isActive) })
    .eq("id", methodId.trim())
    .eq("provider_id", provider.id)
    .select("*")
    .maybeSingle();

  if (error || !updated) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.methodSaveError"),
      },
    };
  }

  revalidateProviderPaymentPaths();
  return {
    success: true,
    data: mapPaymentMethodRow(updated as RawProviderPaymentMethodRow),
  };
}

/**
 * Server Action: Permanently delete one of the authenticated provider's payment methods.
 */
export async function deleteProviderPaymentMethodAction(
  methodId: string,
  localeInput?: Locale,
): Promise<ActionResult<void>> {
  const locale = resolveSafeLocale(localeInput);
  const tPay = await getTranslations({ locale, namespace: "Payments" });

  if (isLaravelProviderAdapterEnabled()) {
    const token = await getLaravelSessionToken();
    if (!token) {
      return {
        success: false,
        error: {
          code: PAYMENT_ERROR_CODES.UNAUTHORIZED,
          message: tPay("feedback.unauthorizedError"),
        },
      };
    }

    const res = await laravelFetch<{ deletedId: string }>(
      `/api/v1/provider/payment-methods/${encodeURIComponent(methodId.trim())}`,
      {
        method: "DELETE",
        bearerToken: token,
        locale,
      },
    );

    if (!res.ok) {
      return {
        success: false,
        error: {
          code: res.error.code,
          message: res.error.message || tPay("feedback.methodDeleteError"),
        },
      };
    }

    revalidateProviderPaymentPaths();
    return { success: true, data: undefined };
  }

  if (!isSupabaseConfigured()) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SUPABASE_NOT_CONFIGURED,
        message: tPay("feedback.genericError"),
      },
    };
  }

  const auth = await resolveActiveMutationUser(
    locale,
    PAYMENT_ERROR_CODES.UNAUTHORIZED,
    tPay("feedback.unauthorizedError"),
  );
  if (!auth.ok) {
    return auth.result;
  }

  const supabase = await createSupabaseServerClient();
  const { data: provider } = await supabase
    .from("provider_profiles")
    .select("id")
    .eq("user_id", auth.user.id)
    .maybeSingle<Pick<ProviderProfileRow, "id">>();

  if (!provider) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.FORBIDDEN,
        message: tPay("feedback.providerRequiredError"),
      },
    };
  }

  const { error } = await getPaymentMethodsTable(supabase)
    .delete()
    .eq("id", methodId.trim())
    .eq("provider_id", provider.id);

  if (error) {
    return {
      success: false,
      error: {
        code: PAYMENT_ERROR_CODES.SAVE_FAILED,
        message: tPay("feedback.methodDeleteError"),
      },
    };
  }

  revalidateProviderPaymentPaths();
  return {
    success: true,
    data: undefined,
  };
}
