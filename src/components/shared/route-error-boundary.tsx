"use client";

import * as React from "react";
import { AlertCircle, RotateCcw } from "lucide-react";
import { useTranslations } from "next-intl";

import { Container } from "@/components/layout/container";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { ROUTES } from "@/lib/constants";
import { Link } from "@/lib/i18n/navigation";

export interface RouteErrorBoundaryProps {
  reset: () => void;
  fallbackHref?: string;
  fallbackLabel?: string;
  contained?: boolean;
}

/**
 * Reusable localized route-level error boundary UI.
 * Uses `<Container as="div">` so it never creates a nested `<main>` landmark.
 */
export function RouteErrorBoundary({
  reset,
  fallbackHref = ROUTES.home,
  fallbackLabel,
  contained = true,
}: RouteErrorBoundaryProps) {
  const tErrors = useTranslations("Errors");
  const tCommon = useTranslations("Common");

  const card = (
    <Card className="mx-auto max-w-xl border-destructive/40">
      <CardContent className="space-y-5 p-6 sm:p-8">
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>{tErrors("genericTitle")}</AlertTitle>
          <AlertDescription>{tErrors("genericDescription")}</AlertDescription>
        </Alert>

        <div className="space-y-1">
          <Heading variant="subsection" as="h1">
            {tErrors("genericTitle")}
          </Heading>
          <Text variant="muted" className="text-sm">
            {tErrors("genericDescription")}
          </Text>
        </div>

        <div className="flex flex-wrap items-center gap-3 pt-1">
          <Button type="button" size="sm" onClick={reset}>
            <RotateCcw className="me-1.5 size-4" aria-hidden="true" />
            <span>{tCommon("retry")}</span>
          </Button>
          <Button asChild variant="outline" size="sm">
            <Link href={fallbackHref}>
              {fallbackLabel ?? tCommon("backToHome")}
            </Link>
          </Button>
        </div>
      </CardContent>
    </Card>
  );

  if (!contained) {
    return <div className="py-12">{card}</div>;
  }

  return (
    <Container as="div" className="py-16">
      {card}
    </Container>
  );
}
