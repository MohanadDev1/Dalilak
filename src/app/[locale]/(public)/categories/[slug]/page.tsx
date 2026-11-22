import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  CategoryDetailView,
  getActiveCategoryDetailBySlug,
  resolveLocalizedCategoryText,
} from "@/features/categories";
import { ROUTES } from "@/lib/constants";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface CategoryDetailPageProps {
  params: Promise<{ locale: string; slug: string }>;
}

export async function generateMetadata({
  params,
}: CategoryDetailPageProps): Promise<Metadata> {
  const { locale, slug } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const [detail, tCat] = await Promise.all([
    getActiveCategoryDetailBySlug(slug),
    getTranslations({
      locale: resolvedLocale,
      namespace: "Categories",
    }),
  ]);

  if (!detail) {
    return {
      title: tCat("pageTitle"),
    };
  }

  const { name, description } = resolveLocalizedCategoryText(
    detail.category,
    resolvedLocale,
  );

  return {
    title: `${name} | ${tCat("title")}`,
    description: description ?? tCat("pageSubtitle"),
    alternates: {
      canonical: `/${resolvedLocale}${ROUTES.categories}/${detail.category.slug}`,
      languages: {
        ar: `/ar${ROUTES.categories}/${detail.category.slug}`,
        en: `/en${ROUTES.categories}/${detail.category.slug}`,
      },
    },
  };
}

/**
 * Public Category Detail & Specializations Page (`/[locale]/categories/[slug]`).
 * Returns 404 (`notFound()`) if the category does not exist or has `is_active = false`.
 */
export default async function CategoryDetailPage({
  params,
}: CategoryDetailPageProps) {
  const { locale, slug } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const detail = await getActiveCategoryDetailBySlug(slug);

  if (!detail) {
    notFound();
  }

  return (
    <Container as="main" className="py-10">
      <CategoryDetailView detail={detail} locale={resolvedLocale} />
    </Container>
  );
}
