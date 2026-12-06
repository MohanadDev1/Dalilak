import { Compass, LayoutDashboard, Users } from "lucide-react";
import { getTranslations } from "next-intl/server";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import {
  ADMIN_PERMISSIONS,
  getAuthorizedAdminContext,
  hasAdminPermission,
} from "@/features/admin/lib/admin-permissions";
import { Link } from "@/lib/i18n/navigation";

/**
 * Branded Admin Console 404 page rendered inside `AdminLayout` whenever
 * an admin route calls `notFound()` or an unknown `/admin/*` URL is requested.
 * Filters secondary navigation strictly by caller permissions.
 */
export default async function AdminNotFoundPage() {
  const [tAdmin, auth] = await Promise.all([
    getTranslations("Admin"),
    getAuthorizedAdminContext(),
  ]);

  const canBrowseUsers =
    auth.ok && hasAdminPermission(auth.admin, ADMIN_PERMISSIONS.USERS_READ);

  return (
    <div
      className="flex min-h-[60vh] items-center justify-center py-10"
      data-testid="admin-not-found"
    >
      <Card className="w-full max-w-lg border border-border/80 bg-card shadow-sm">
        <CardContent className="flex flex-col items-center gap-4 p-8 text-center">
          <div className="flex size-14 items-center justify-center rounded-2xl bg-brand-subtle text-brand-text shadow-xs">
            <Compass className="size-7" aria-hidden="true" />
          </div>

          <Badge
            variant="outline"
            className="border-brand/30 bg-brand-subtle/60 font-mono text-xs font-semibold text-brand-text"
          >
            {tAdmin("notFound.code")}
          </Badge>

          <div className="space-y-1.5">
            <Heading variant="page" as="h2" className="text-xl sm:text-2xl">
              {tAdmin("notFound.title")}
            </Heading>
            <Text variant="muted" className="text-sm font-medium">
              {tAdmin("notFound.subtitle")}
            </Text>
          </div>

          <Text variant="muted" className="max-w-md text-xs sm:text-sm">
            {tAdmin("notFound.description")}
          </Text>

          <div className="mt-2 flex w-full flex-col gap-2.5 sm:w-auto sm:flex-row">
            <Button asChild className="gap-2">
              <Link href="/admin/dashboard">
                <LayoutDashboard className="size-4" aria-hidden="true" />
                {tAdmin("notFound.backToDashboard")}
              </Link>
            </Button>
            {canBrowseUsers && (
              <Button asChild variant="outline" className="gap-2">
                <Link href="/admin/users">
                  <Users className="size-4" aria-hidden="true" />
                  {tAdmin("notFound.browseUsers")}
                </Link>
              </Button>
            )}
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
