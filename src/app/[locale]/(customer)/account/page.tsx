import type { Metadata } from "next";
import { Briefcase, ShieldCheck, UserCheck } from "lucide-react";
import { getTranslations, setRequestLocale } from "next-intl/server";

import { Container } from "@/components/layout/container";
import {
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Heading,
  Text,
} from "@/components/ui";
import { requireAuthenticatedUser } from "@/features/authentication";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";
import { isValidLocale, routing } from "@/lib/i18n/routing";

interface AccountPageProps {
  params: Promise<{ locale: string }>;
}

export async function generateMetadata({
  params,
}: AccountPageProps): Promise<Metadata> {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;

  const tAuth = await getTranslations({
    locale: resolvedLocale,
    namespace: "Authentication",
  });

  return {
    title: tAuth("accountWorkspace.pageTitle"),
    description: tAuth("accountWorkspace.pageSubtitle"),
  };
}

/**
 * Protected Authenticated Account Page (`/[locale]/account`).
 * Demonstrates server-side authentication enforcement and the architectural
 * separation between core account identity (`profiles`) and professional
 * provider status (`provider_profiles`).
 */
export default async function AccountPage({ params }: AccountPageProps) {
  const { locale } = await params;
  const resolvedLocale = isValidLocale(locale) ? locale : routing.defaultLocale;
  setRequestLocale(resolvedLocale);

  const account = await requireAuthenticatedUser(
    resolvedLocale,
    ROUTES.customer.root,
  );

  const [tAuth, tProfile, tProvider] = await Promise.all([
    getTranslations({
      locale: resolvedLocale,
      namespace: "Authentication",
    }),
    getTranslations({
      locale: resolvedLocale,
      namespace: "UserProfile",
    }),
    getTranslations({
      locale: resolvedLocale,
      namespace: "ProviderProfile",
    }),
  ]);

  const displayName = account.profile?.full_name ?? account.email;
  const role = account.profile?.role ?? "user";

  return (
    <Container as="main" className="py-10 space-y-8">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="default">{tAuth("singleAccountBadge")}</Badge>
          </div>
          <Heading variant="page">
            {tAuth("accountWorkspace.pageTitle")}
          </Heading>
          <Text variant="muted">{tAuth("accountWorkspace.pageSubtitle")}</Text>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={ROUTES.profile.root}>{tProfile("pageTitle")}</Link>
          </Button>
          <Button asChild size="sm">
            <Link href={ROUTES.profile.edit}>
              {tProfile("editProfileButton")}
            </Link>
          </Button>
        </div>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
                <UserCheck className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>
                  {tAuth("accountWorkspace.sharedIdentityCardTitle")}
                </CardTitle>
                <CardDescription>
                  {tAuth("accountWorkspace.sharedIdentityCardDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <div className="flex items-center justify-between border-b border-border pb-2">
              <span className="text-muted-foreground">
                {tAuth("fullNameLabel")}
              </span>
              <span className="font-medium text-foreground">{displayName}</span>
            </div>
            <div className="flex items-center justify-between border-b border-border pb-2">
              <span className="text-muted-foreground">
                {tAuth("accountWorkspace.accountEmailLabel")}
              </span>
              <span className="font-mono text-xs text-foreground" dir="ltr">
                {account.email}
              </span>
            </div>
            <div className="flex items-center justify-between border-b border-border pb-2">
              <span className="text-muted-foreground">
                {tAuth("accountWorkspace.accountRoleLabel")}
              </span>
              <Badge variant="outline">{role}</Badge>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-muted-foreground">
                {tAuth("accountWorkspace.emailStatusLabel")}
              </span>
              <Badge variant={account.emailConfirmedAt ? "success" : "warning"}>
                {account.emailConfirmedAt
                  ? tAuth("accountWorkspace.emailVerified")
                  : tAuth("accountWorkspace.emailPending")}
              </Badge>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex items-center gap-2.5">
              <div className="flex size-9 items-center justify-center rounded-md bg-accent/20 text-accent-foreground">
                <Briefcase className="size-5" aria-hidden="true" />
              </div>
              <div>
                <CardTitle>
                  {tAuth("accountWorkspace.providerStatusCardTitle")}
                </CardTitle>
                <CardDescription>
                  {tAuth("accountWorkspace.providerStatusCardDesc")}
                </CardDescription>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 text-sm">
            <div>
              {account.hasProviderProfile ? (
                <Badge variant="success">
                  {tAuth("accountWorkspace.providerActiveBadge")}
                </Badge>
              ) : (
                <Badge variant="secondary">
                  {tAuth("accountWorkspace.providerNotActivatedBadge")}
                </Badge>
              )}
            </div>

            <div className="rounded-md border border-border bg-surface p-3.5 text-xs text-muted-foreground leading-relaxed flex items-start gap-2.5">
              <ShieldCheck
                className="size-4 shrink-0 text-primary mt-0.5"
                aria-hidden="true"
              />
              <span>{tAuth("accountWorkspace.providerSeparationNote")}</span>
            </div>

            <div className="flex flex-wrap items-center gap-2 pt-1">
              <Button asChild size="sm">
                <Link href={ROUTES.provider.root}>
                  {account.hasProviderProfile
                    ? tProvider("workspaceTitle")
                    : tProvider("becomeProviderCta")}
                </Link>
              </Button>
              {account.providerProfile && (
                <Button asChild variant="outline" size="sm">
                  <Link
                    href={`${ROUTES.providers}/${account.providerProfile.slug}`}
                  >
                    {tProvider("viewPublicProfileButton")}
                  </Link>
                </Button>
              )}
            </div>
          </CardContent>
        </Card>
      </div>
    </Container>
  );
}
