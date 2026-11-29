import Link from "next/link";

import arMessages from "../../messages/ar.json";
import { Container } from "@/components/layout/container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { DEFAULT_LOCALE, LOCALE_DIRECTIONS } from "@/lib/constants";
import { fontVariables } from "@/lib/fonts";

export default function RootNotFound() {
  const locale = DEFAULT_LOCALE;
  const dir = LOCALE_DIRECTIONS[locale];

  return (
    <html lang={locale} dir={dir} className={fontVariables}>
      <body className="min-h-screen bg-background font-sans text-foreground antialiased">
        <Container
          as="main"
          className="flex min-h-screen flex-col items-center justify-center gap-4 py-20 text-center"
        >
          <Badge variant="outline" className="font-mono">
            {arMessages.Errors.notFoundCode}
          </Badge>
          <Heading variant="page">{arMessages.Errors.notFoundTitle}</Heading>
          <Text variant="muted" className="max-w-md">
            {arMessages.Errors.notFoundDescription}
          </Text>
          <Button asChild variant="default">
            <Link href={`/${DEFAULT_LOCALE}`}>
              {arMessages.Common.backToHome}
            </Link>
          </Button>
        </Container>
      </body>
    </html>
  );
}
