import type { ReactNode } from "react";
import { Compass, ShieldCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge, Button, Text } from "@/components/ui";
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
      <header className="border-b border-border bg-background/90 backdrop-blur-md">
        <Container className="flex h-16 items-center justify-between gap-4">
          <Link
            href="/"
            className="flex items-center gap-2.5 rounded-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="flex size-9 items-center justify-center rounded-md bg-brand font-bold text-brand-foreground shadow-xs">
              {tCommon("brandMonogram")}
            </span>
            <span className="text-lg font-bold tracking-tight text-foreground">
              {tCommon("appName")}
            </span>
          </Link>

          <div className="flex items-center gap-2">
            <Button
              asChild
              variant="ghost"
              size="sm"
              className="gap-1.5 text-xs text-muted-foreground hover:text-foreground"
            >
              <Link href={ROUTES.home}>
                <Compass className="size-3.5 text-primary" aria-hidden="true" />
                <span>{tAuth("guestBrowsing.backToBrowsing")}</span>
              </Link>
            </Button>
            <LanguageSwitcher />
            <ThemeToggle />
          </div>
        </Container>
      </header>

      <Container
        as="main"
        className="flex flex-1 flex-col items-center justify-center py-10 md:py-16"
      >
        <div className="w-full max-w-md space-y-6">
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
