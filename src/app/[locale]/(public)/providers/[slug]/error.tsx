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

export interface ProviderProfileErrorBoundaryProps {
  error: Error & { digest?: string };
  reset: () => void;
}

/**
 * Route-level error boundary for `/[locale]/providers/[slug]`.
 */
export default function ProviderProfileErrorBoundary({
  reset,
}: ProviderProfileErrorBoundaryProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tCommon = useTranslations("Common");

  return (
    <Container as="div" className="py-16">
      <Card className="max-w-xl mx-auto border-destructive/40">
        <CardContent className="p-8 space-y-5">
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertTitle>{tProvider("publicProfile.error.title")}</AlertTitle>
            <AlertDescription>
              {tProvider("publicProfile.error.desc")}
            </AlertDescription>
          </Alert>

          <div className="space-y-1">
            <Heading variant="subsection" as="h1">
              {tProvider("publicProfile.error.title")}
            </Heading>
            <Text variant="muted" className="text-sm">
              {tProvider("publicProfile.error.desc")}
            </Text>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <Button type="button" size="sm" onClick={reset}>
              <RotateCcw className="size-4 me-1.5" aria-hidden="true" />
              <span>{tProvider("publicProfile.error.retry")}</span>
            </Button>
            <Button asChild variant="outline" size="sm">
              <Link href={ROUTES.providers}>
                {tProvider("publicProfile.backToDirectory")}
              </Link>
            </Button>
            <Button asChild variant="ghost" size="sm">
              <Link href={ROUTES.home}>{tCommon("backToHome")}</Link>
            </Button>
          </div>
        </CardContent>
      </Card>
    </Container>
  );
}

