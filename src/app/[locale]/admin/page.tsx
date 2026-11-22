import { redirect } from "@/lib/i18n/navigation";
import { isValidLocale } from "@/lib/i18n/routing";
import type { Locale } from "@/types";

interface AdminIndexPageProps {
  params: Promise<{ locale: string }>;
}

export default async function AdminIndexPage({
  params,
}: AdminIndexPageProps) {
  const { locale } = await params;
  const resolvedLocale: Locale = isValidLocale(locale) ? (locale as Locale) : "ar";

  return redirect({
    href: "/admin/dashboard",
    locale: resolvedLocale,
  });
}
