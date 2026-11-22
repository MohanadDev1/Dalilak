"use client";

import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { LanguageSwitcher } from "@/components/shared/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge, Button } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { Link, usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

/**
 * Direction-aware public navigation bar supporting RTL (Arabic) and LTR (English).
 * Uses locale-aware `<Link>` so `/ar` and `/en` prefixes are automatically preserved.
 */
export function PublicHeader() {
  const pathname = usePathname();
  const tCommon = useTranslations("Common");
  const tNav = useTranslations("Navigation");

  const navItems = [
    { href: "/", label: tNav("home") },
    { href: ROUTES.search, label: tNav("search") },
    { href: ROUTES.categories, label: tNav("categories") },
    { href: ROUTES.services, label: tNav("services") },
    { href: ROUTES.providers, label: tNav("providers") },
  ] as const;

  return (
    <header className="sticky top-0 z-40 border-b border-border bg-background/90 backdrop-blur-md">
      <Container className="flex h-16 items-center justify-between gap-4">
        <div className="flex items-center gap-6">
          <Link
            href="/"
            className="flex items-center gap-2.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded-sm"
          >
            <span className="flex size-9 items-center justify-center rounded-md bg-primary font-bold text-primary-foreground shadow-xs">
              {tCommon("brandMonogram")}
            </span>
            <span className="text-lg font-bold tracking-tight text-foreground">
              {tCommon("appName")}
            </span>
          </Link>

          <nav
            aria-label={tNav("mainNavigationLabel")}
            className="flex items-center gap-1"
          >
            {navItems.map((item) => {
              const isActive = pathname === item.href;
              return (
                <Link
                  key={item.href}
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  className={cn(
                    "rounded-md px-3 py-1.5 text-sm font-medium transition-colors",
                    isActive
                      ? "bg-surface text-foreground font-semibold"
                      : "text-muted-foreground hover:bg-surface/60 hover:text-foreground",
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Badge variant="outline" className="hidden lg:inline-flex font-mono">
            {tCommon("locale.currentDirection")}
          </Badge>
          <LanguageSwitcher />
          <ThemeToggle />
          <div className="hidden sm:flex items-center gap-2 ms-1">
            <Button asChild variant="ghost" size="sm">
              <Link href={ROUTES.auth.login}>{tNav("signIn")}</Link>
            </Button>
            <Button asChild size="sm">
              <Link href={ROUTES.auth.register}>{tNav("signUp")}</Link>
            </Button>
          </div>
        </div>
      </Container>
    </header>
  );
}
