import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Heading, Text } from "@/components/ui/typography";
import { Link } from "@/lib/i18n/navigation";

export default async function LocaleNotFoundPage() {
  const tErrors = await getTranslations("Errors");
  const tCommon = await getTranslations("Common");

  return (
    <Container
      as="main"
      className="flex min-h-[70vh] flex-col items-center justify-center gap-4 py-20 text-center"
    >
      <Badge variant="outline" className="font-mono">
        {tErrors("notFoundCode")}
      </Badge>
      <Heading variant="page">{tErrors("notFoundTitle")}</Heading>
      <Text variant="muted" className="max-w-md">
        {tErrors("notFoundDescription")}
      </Text>
      <Button asChild variant="default" className="mt-2">
        <Link href="/">{tCommon("backToHome")}</Link>
      </Button>
    </Container>
  );
}
