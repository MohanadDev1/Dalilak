import type * as React from "react";
import { AlertTriangle, FileText } from "lucide-react";

import { Container } from "@/components/layout/container";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";

export interface PublicInfoSection {
  id: string;
  title: string;
  body: string;
  bullets?: readonly string[];
}

export interface PublicInfoPageProps {
  badge: string;
  versionBadge?: string;
  title: string;
  subtitle: string;
  draftNotice?: {
    badge: string;
    title: string;
    description: string;
    versionLabel?: string;
  } | null;
  sections: readonly PublicInfoSection[];
  relatedLinksHeading?: string;
  relatedLinks?: readonly { href: string; label: string }[];
  homeLabel: string;
  children?: React.ReactNode;
}

/**
 * Reusable structured shell for Dalilak's public informational and policy pages.
 * Clearly highlights owner-approval draft status on legal/policy drafts so
 * unapproved policies are never presented as binding legal terms.
 */
export function PublicInfoPage({
  badge,
  versionBadge,
  title,
  subtitle,
  draftNotice = null,
  sections,
  relatedLinksHeading,
  relatedLinks = [],
  homeLabel,
  children,
}: PublicInfoPageProps) {
  return (
    <div className="py-8 sm:py-12 lg:py-14">
      <Container className="max-w-4xl space-y-6 sm:space-y-8">
        {/* Compact breadcrumb */}
        <nav aria-label="Breadcrumb" className="flex items-center gap-2 text-xs text-muted-foreground">
          <Link href={ROUTES.home} className="hover:text-foreground transition-colors">
            {homeLabel}
          </Link>
          <span aria-hidden="true">/</span>
          <span className="font-medium text-foreground">{title}</span>
        </nav>

        {/* Page Header */}
        <header className="space-y-3 border-b border-border/75 pb-6">
          <div className="flex flex-wrap items-center gap-2">
            <Badge
              variant="brand"
              className="gap-1.5 border border-brand/25 bg-brand-subtle text-brand-text"
            >
              <FileText className="size-3" aria-hidden="true" />
              <span>{badge}</span>
            </Badge>
            {versionBadge && !draftNotice && (
              <Badge
                variant="outline"
                className="font-mono text-[11px] text-muted-foreground"
              >
                {versionBadge}
              </Badge>
            )}
            {draftNotice && (
              <Badge
                variant="outline"
                className="border-warning/50 bg-warning-subtle text-warning-subtle-foreground"
              >
                {draftNotice.badge}
              </Badge>
            )}
          </div>

          <Heading
            variant="page"
            as="h1"
            className="text-2xl font-bold tracking-tight text-foreground sm:text-3xl"
          >
            {title}
          </Heading>
          <Text className="text-sm leading-relaxed text-muted-foreground sm:text-base">
            {subtitle}
          </Text>
        </header>

        {/* Explicit Draft-for-Owner-Approval Notice */}
        {draftNotice && (
          <div
            data-policy-draft-banner="true"
            role="note"
            className="flex items-start gap-3 rounded-xl border border-warning/50 bg-warning-subtle/75 p-4 text-xs leading-relaxed text-foreground sm:p-5"
          >
            <AlertTriangle
              className="mt-0.5 size-5 shrink-0 text-warning-subtle-foreground"
              aria-hidden="true"
            />
            <div className="space-y-1">
              <p className="font-bold text-warning-subtle-foreground">
                {draftNotice.title}
              </p>
              <p className="text-foreground/90">{draftNotice.description}</p>
              {draftNotice.versionLabel && (
                <p className="font-mono text-[11px] text-muted-foreground pt-0.5">
                  {draftNotice.versionLabel}
                </p>
              )}
            </div>
          </div>
        )}

        {/* Structured Content Sections */}
        {sections.length > 0 && (
          <div className="space-y-4">
            {sections.map((section, idx) => (
              <Card
                key={section.id}
                id={section.id}
                className="border-border/80 bg-surface/85 shadow-2xs"
              >
                <CardHeader className="pb-2.5">
                  <CardTitle className="flex items-center gap-2.5 text-base font-bold text-foreground sm:text-lg">
                    <span className="inline-flex size-6 shrink-0 items-center justify-center rounded-md bg-brand-subtle font-mono text-xs font-bold text-brand-text">
                      {idx + 1}
                    </span>
                    <span>{section.title}</span>
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2.5 text-xs leading-relaxed text-muted-foreground sm:text-sm">
                  <p>{section.body}</p>
                  {section.bullets && section.bullets.length > 0 && (
                    <ul className="list-disc space-y-1.5 ps-5 text-foreground/90">
                      {section.bullets.map((bullet, bIdx) => (
                        <li key={bIdx}>{bullet}</li>
                      ))}
                    </ul>
                  )}
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {children}

        {/* Related Policy / Navigation Links */}
        {relatedLinks.length > 0 && (
          <section className="rounded-xl border border-border/75 bg-card/75 p-4 sm:p-5 space-y-3">
            {relatedLinksHeading && (
              <h2 className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                {relatedLinksHeading}
              </h2>
            )}
            <div className="flex flex-wrap gap-2">
              {relatedLinks.map((link) => (
                <Link
                  key={link.href}
                  href={link.href}
                  className="inline-flex items-center rounded-lg border border-border/80 bg-surface px-3 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-brand/40 hover:text-brand-text"
                >
                  {link.label}
                </Link>
              ))}
            </div>
          </section>
        )}
      </Container>
    </div>
  );
}
