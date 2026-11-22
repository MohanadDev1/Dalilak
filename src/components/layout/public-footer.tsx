import { getTranslations } from "next-intl/server";

import { Container } from "@/components/layout/container";

export async function PublicFooter() {
  const tCommon = await getTranslations("Common");

  return (
    <footer className="border-t border-border bg-surface/40 py-8 text-sm text-muted-foreground">
      <Container className="flex flex-col items-center justify-between gap-3 sm:flex-row">
        <p className="font-medium text-foreground">
          {tCommon("appName")} — {tCommon("footer.rights")}
        </p>
        <p className="text-xs text-muted-foreground">
          {tCommon("footer.builtWith")}
        </p>
      </Container>
    </footer>
  );
}
