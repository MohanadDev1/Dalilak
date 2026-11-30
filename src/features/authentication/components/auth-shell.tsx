import type { ReactNode } from "react";
import { Compass, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { BrandLogo } from "@/components/shared/brand-logo";
import { SkipToContentLink } from "@/components/shared/skip-to-content";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";

interface AuthShellProps {
  children: ReactNode;
}

/**
 * Localized shell for authentication routes (`/[locale]/login`, `/[locale]/register`,
 * `/[locale]/forgot-password`, `/[locale]/reset-password`).
 */
export function AuthShell({ children }: AuthShellProps) {
  const tCommon = useTranslations("Common");
  const tAuth = useTranslations("Authentication");

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SkipToContentLink />
      <header className="border-b border-border bg-background/90 backdrop-blur-md">
        <Container className="flex h-16 items-center justify-between gap-2 sm:gap-4">
          <Link
            href="/"
            aria-label={tCommon("appName")}
            className="flex shrink-0 items-center rounded-lg py-0.5 transition-opacity hover:opacity-90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <BrandLogo size="md" alt={tCommon("appName")} />
          </Link>

          <div className="flex min-w-0 items-center gap-1.5 sm:gap-2">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="gap-1.5 px-2.5 text-xs text-muted-foreground hover:text-foreground sm:px-3"
            >
              <Link
                href={ROUTES.home}
                aria-label={tAuth("guestBrowsing.backToBrowsing")}
              >
                <Compass className="size-3.5 shrink-0 text-primary" aria-hidden="true" />
                <span className="sr-only min-[400px]:not-sr-only">
                  {tAuth("guestBrowsing.backToBrowsing")}
                </span>
              </Link>
            </Button>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </Container>
      </header>

      <Container
        as="main"
        id="main-content"
        tabIndex={-1}
        className="flex flex-1 flex-col items-center justify-center py-10 focus:outline-none md:py-14"
      >
        <div className="w-full max-w-md space-y-6">
          <div className="flex justify-center">
            <Link
              href="/"
              aria-label={tCommon("appName")}
              className="inline-flex rounded-xl p-1 transition-transform duration-150 hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <BrandLogo size="lg" alt={tCommon("appName")} />
            </Link>
          </div>

          {children}

          <div className="rounded-lg border border-border bg-surface p-4 shadow-xs">
            <div className="flex items-start gap-3">
              <div className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md bg-primary/10 text-primary">
                <ShieldCheck className="size-4" aria-hidden="true" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-foreground">
                    {tAuth("singleAccountTitle")}
                  </span>
                  <Badge variant="outline" className="text-[11px]">
                    {tAuth("singleAccountBadge")}
                  </Badge>
                </div>
                <Text variant="muted" className="text-xs leading-relaxed">
                  {tAuth("singleAccountNotice")}
                </Text>
              </div>
            </div>
          </div>
        </div>
      </Container>
    </div>
  );
}
