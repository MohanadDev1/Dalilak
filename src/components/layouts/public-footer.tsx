import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { BrandLogo } from "@/components/shared/brand-logo";
import { OFFICIAL_SUPPORT_EMAIL, ROUTES } from "@/lib/constants";
import { resolveProviderEnrollmentTarget } from "@/lib/constants/provider-cta";
import { Link } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";

export interface PublicFooterProps {
  locale?: Locale;
  isAuthenticated?: boolean;
  hasProviderProfile?: boolean;
  isProviderPublished?: boolean;
}

/**
 * Public Footer (`src/components/layouts/public-footer.tsx`).
 * Server component rendering structured footer columns:
 * 1) Platform Information
 * 2) Marketplace Discovery
 * 3) Provider Resources (with unified account-aware CTA)
 * 4) Support & Legal
 */
export async function PublicFooter({
  locale = "ar",
  isAuthenticated = false,
  hasProviderProfile = false,
  isProviderPublished = false,
}: PublicFooterProps) {
  const [tCommon, tNav] = await Promise.all([
    getTranslations({ locale, namespace: "Common" }),
    getTranslations({ locale, namespace: "Navigation" }),
  ]);

  const providerCta = resolveProviderEnrollmentTarget({
    isAuthenticated,
    hasProviderProfile,
    isProviderPublished,
  });

  const providerCtaLabel =
    providerCta.variant === "manage_workspace"
      ? tNav("footer.providerDashboardLink")
      : providerCta.variant === "continue_setup"
        ? tNav("footer.continueProviderSetupLink")
        : tNav("footer.joinAsProviderLink");

  return (
    <footer className="relative z-10 border-t border-border bg-surface/95 text-sm text-muted-foreground backdrop-blur-md">
      <Container className="py-12 space-y-10">
        <div className="grid gap-8 sm:grid-cols-2 lg:grid-cols-12">
          {/* Column 1: Brand & Platform Information */}
          <div className="space-y-4 sm:col-span-2 lg:col-span-4">
            <Link
              href={ROUTES.home}
              aria-label={tCommon("appName")}
              className="inline-flex items-center rounded-lg py-0.5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrandLogo size="lg" alt={tCommon("appName")} />
            </Link>

            <p className="text-xs leading-relaxed max-w-sm text-muted-foreground">
              {tNav("footer.tagline")}
            </p>

            <div className="space-y-2 pt-1">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
                {tNav("footer.platformHeading")}
              </h3>
              <ul className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
                <li>
                  <Link
                    href={ROUTES.about}
                    className="hover:text-foreground transition-colors"
                  >
                    {tNav("footer.aboutLink")}
                  </Link>
                </li>
                <li>
                  <Link
                    href={ROUTES.faq}
                    className="hover:text-foreground transition-colors"
                  >
                    {tNav("footer.faqLink")}
                  </Link>
                </li>
                <li>
                  <Link
                    href={ROUTES.contact}
                    className="hover:text-foreground transition-colors"
                  >
                    {tNav("footer.contactLink")}
                  </Link>
                </li>
              </ul>
            </div>

            <div className="pt-1 flex items-center gap-2">
              <LanguageSwitcher size="sm" />
            </div>
          </div>

          {/* Column 2: Marketplace Discovery */}
          <div className="space-y-3 lg:col-span-3">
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
              <li>
                <Link
                  href={ROUTES.assistant}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.assistantLink")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 3: Provider Resources */}
          <div className="space-y-3 lg:col-span-2">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
              {tNav("footer.providerHeading")}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <Link
                  href={providerCta.href}
                  prefetch={false}
                  className="hover:text-foreground transition-colors font-medium text-foreground/90"
                >
                  {providerCtaLabel}
                </Link>
              </li>
              {providerCta.variant !== "manage_workspace" && (
                <li>
                  <Link
                    href={ROUTES.provider.dashboard}
                    prefetch={false}
                    className="hover:text-foreground transition-colors"
                  >
                    {tNav("footer.providerDashboardLink")}
                  </Link>
                </li>
              )}
              <li>
                <Link
                  href={ROUTES.provider.portfolio}
                  prefetch={false}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.portfolioLink")}
                </Link>
              </li>
              <li>
                <Link
                  href="/#how-it-works"
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.guidelinesLink")}
                </Link>
              </li>
            </ul>
          </div>

          {/* Column 4: Support & Legal */}
          <div className="space-y-3 lg:col-span-3">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-foreground">
              {tNav("footer.supportLegalHeading")}
            </h3>
            <ul className="space-y-2 text-xs">
              <li>
                <Link
                  href={ROUTES.terms}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.termsLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.privacy}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.privacyLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.servicePolicy}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.servicePolicyLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.paymentCancellationPolicy}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.paymentCancellationLink")}
                </Link>
              </li>
              <li>
                <Link
                  href={ROUTES.contact}
                  className="hover:text-foreground transition-colors"
                >
                  {tNav("footer.contactLink")}
                </Link>
              </li>
              <li className="pt-1">
                <a
                  href={`mailto:${OFFICIAL_SUPPORT_EMAIL}`}
                  dir="ltr"
                  className="inline-block font-mono text-[11px] text-foreground/85 hover:text-brand-text transition-colors"
                >
                  {OFFICIAL_SUPPORT_EMAIL}
                </a>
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
            <span>{tCommon("footer.builtWith")}</span>
          </div>
        </div>
      </Container>
    </footer>
  );
}
