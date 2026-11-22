import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { Badge } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface PublicFooterProps {
  locale?: Locale;
}

/**
 * Public Footer (`src/components/layouts/public-footer.tsx`).
 * Server component rendering structured footer links, marketplace categories,
 * language switcher, and legal notices.
 */
export async function PublicFooter({ locale = "ar" }: PublicFooterProps) {
  const [tCommon, tNav] = await Promise.all([
    getTranslations({ locale, namespace: "Common" }),
    getTranslations({ locale, namespace: "Navigation" }),
  ]);

  return (
    <footer className="relative z-10 border-t border-border bg-surface/95 text-sm text-muted-foreground backdrop-blur-md">
      <Container className="py-12 space-y-10">
        <div className="grid gap-8 sm:grid-cols-2 md:grid-cols-4">
          {/* Brand Column */}
          <div className="space-y-3 sm:col-span-2">
            <Link
              href={ROUTES.home}
              className="flex items-center gap-2.5 font-bold text-foreground"
            >
              <span className="flex size-8 items-center justify-center rounded-lg bg-brand text-xs font-bold text-brand-foreground shadow-[var(--glow-turquoise-sm)]">
                {tCommon("brandMonogram")}
              </span>
              <span className="text-base tracking-tight">
                {tCommon("appName")}
              </span>
            </Link>

            <p className="text-xs leading-relaxed max-w-sm text-muted-foreground">
              {tNav("footer.tagline")}
            </p>

            <div className="pt-2 flex items-center gap-2">
              <LanguageSwitcher size="sm" />
            </div>
          </div>

          {/* Column 1: Marketplace Discovery */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
              {tNav("footer.discoveryHeading")}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <Link
                  href={ROUTES.services}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.servicesLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.providers}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.providersLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.categories}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.categoriesLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.search}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.searchLink")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 2: For Providers */}
          <div className="space-y-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
              {tNav("footer.providerHeading")}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <Link
                  href={ROUTES.provider.profile}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.joinAsProviderLink")}
                </Link>
              </li>
              <li>
                <Link
                  href="/provider/dashboard"
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.providerDashboardLink")}
                </Link>
              </li>
              <li>
                <Link
                  href="/provider/portfolio"
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.portfolioLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.provider.services}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.guidelinesLink")}
                </Link>
              </li>
            </ul>
          </div>
        </div>

        {/* Bottom Bar: Copyright & SoftDevs Team Attribution */}
        <div className="flex flex-col sm:flex-row items-center justify-between gap-3 border-t border-border/80 pt-6 text-xs text-muted-foreground">
          <p>
            © {new Date().getFullYear()} {tCommon("appName")}. {tCommon("footer.rights")}
          </p>

          <div className="flex items-center gap-3">
            <Badge variant="outline" className="font-mono text-[10px]">
              {tCommon("locale.currentDirection")}
            </Badge>
            <span>{tCommon("footer.builtWith")}</span>
          </div>
        </div>
      </Container>
    </footer>
  );
}
