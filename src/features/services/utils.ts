import type {
  Locale,
  ProviderDeliveryPreference,
  ServiceDeliveryMode,
  ServicePricingModel,
} from "@/types";
import { SERVICE_IMAGES_BUCKET } from "./constants";

/**
 * Generates a unique, URL-safe kebab-case slug for a service row (`^[a-z0-9]+(-[a-z0-9]+)*$`).
 */
export function generateServiceSlug(title: string, seedId?: string): string {
  const asciiBase = title
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .slice(0, 48);

  const suffixSource =
    seedId?.replace(/[^a-z0-9]/gi, "").toLowerCase().slice(0, 8) ||
    Math.random().toString(36).slice(2, 10);

  if (asciiBase.length >= 2) {
    return `${asciiBase}-${suffixSource}`;
  }

  return `service-${suffixSource}`;
}

/**
 * Maps `delivery_type` ('in_person' | 'remote' | 'both') to the foundation
 * `delivery_mode` ENUM ('onsite' | 'remote' | 'hybrid').
 */
export function mapDeliveryTypeToLegacyMode(
  deliveryType: ProviderDeliveryPreference,
): ServiceDeliveryMode {
  if (deliveryType === "in_person") {
    return "onsite";
  }
  if (deliveryType === "remote") {
    return "remote";
  }
  return "hybrid";
}

export function resolveLocalizedServiceText(
  service: {
    titleAr: string;
    titleEn: string | null;
    descriptionAr: string;
    descriptionEn: string | null;
  },
  locale: Locale,
): { title: string; description: string } {
  const title =
    locale === "ar"
      ? service.titleAr || service.titleEn || ""
      : service.titleEn || service.titleAr || "";

  const description =
    locale === "ar"
      ? service.descriptionAr || service.descriptionEn || ""
      : service.descriptionEn || service.descriptionAr || "";

  return { title, description };
}

export function formatServicePrice(
  priceAmount: number | null,
  currencyCode: string,
  pricingUnit: string | null,
  locale: Locale,
  pricingModel?: ServicePricingModel,
): string {
  if (
    pricingModel === "custom_quote" &&
    (priceAmount === null || Number.isNaN(priceAmount) || priceAmount === 0)
  ) {
    return locale === "ar" ? "عرض سعر مخصص" : "Custom quote";
  }

  if (priceAmount === null || Number.isNaN(priceAmount)) {
    return currencyCode;
  }

  const formattedNumber = new Intl.NumberFormat(
    locale === "ar" ? "ar-YE" : "en-US",
    {
      maximumFractionDigits: 2,
    },
  ).format(priceAmount);

  const unitSuffix = pricingUnit?.trim() ? ` / ${pricingUnit.trim()}` : "";

  if (pricingModel === "starting_at") {
    const prefix = locale === "ar" ? "يبدأ من " : "Starting at ";
    return `${prefix}${formattedNumber} ${currencyCode}${unitSuffix}`;
  }

  if (pricingModel === "hourly" && !pricingUnit) {
    const defaultHourlyUnit = locale === "ar" ? " / ساعة" : " / hr";
    return `${formattedNumber} ${currencyCode}${defaultHourlyUnit}`;
  }

  if (pricingModel === "custom_quote") {
    const prefix = locale === "ar" ? "يبدأ من " : "From ";
    const suffix = locale === "ar" ? " (تسعير مخصص)" : " (Custom quote)";
    return `${prefix}${formattedNumber} ${currencyCode}${suffix}`;
  }

  return `${formattedNumber} ${currencyCode}${unitSuffix}`;
}

export interface ServicePricingPresentation {
  model: ServicePricingModel;
  modelBadgeLabel: string;
  displayPrice: string;
  unitSuffix: string | null;
  isCustomQuote: boolean;
  isStartingAt: boolean;
}

export function getServicePricingPresentation(
  service: {
    pricingModel: ServicePricingModel;
    priceAmount: number | null;
    currencyCode: string;
    pricingUnit: string | null;
  },
  locale: Locale,
): ServicePricingPresentation {
  const model = service.pricingModel || "fixed";
  const isCustomQuote = model === "custom_quote";
  const isStartingAt = model === "starting_at";

  const modelBadgeLabel =
    model === "hourly"
      ? (locale === "ar" ? "سعر بالساعة" : "Hourly rate")
      : model === "starting_at"
        ? (locale === "ar" ? "يبدأ من" : "Starting at")
        : model === "custom_quote"
          ? (locale === "ar" ? "تسعير مخصص" : "Custom quote")
          : (locale === "ar" ? "سعر ثابت" : "Fixed price");

  const displayPrice = formatServicePrice(
    service.priceAmount,
    service.currencyCode,
    service.pricingUnit,
    locale,
    model,
  );

  const unitSuffix = service.pricingUnit?.trim()
    ? ` / ${service.pricingUnit.trim()}`
    : model === "hourly"
      ? (locale === "ar" ? " / ساعة" : " / hr")
      : null;

  return {
    model,
    modelBadgeLabel,
    displayPrice,
    unitSuffix,
    isCustomQuote,
    isStartingAt,
  };
}

export function extractServiceImageStoragePath(
  publicUrl: string | null | undefined,
): string | null {
  if (!publicUrl) {
    return null;
  }

  const marker = `/storage/v1/object/public/${SERVICE_IMAGES_BUCKET}/`;
  const index = publicUrl.indexOf(marker);
  if (index === -1) {
    return null;
  }

  const rawPath = publicUrl.slice(index + marker.length).split("?")[0];
  return rawPath ? decodeURIComponent(rawPath) : null;
}
