import { LayoutDashboard, ShieldAlert } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Link } from "@/lib/i18n/navigation";

export interface AdminAccessDeniedStateProps {
  title?: string;
  description?: string;
  backLabel?: string;
  backHref?: string;
}

/**
 * Consistent server-guarded access-denied card rendered across `/admin/*`
 * pages whenever an authenticated administrator lacks a module's required
 * granular permission.
 */
export function AdminAccessDeniedState({
  title,
  description,
  backLabel,
  backHref = "/admin/dashboard",
}: AdminAccessDeniedStateProps) {
  const tAdmin = useTranslations("Admin");

  return (
    <Card
      data-admin-access-denied="true"
      className="border-destructive/40 bg-destructive/5"
    >
      <CardContent className="flex flex-col items-center justify-center gap-3 py-12 text-center">
        <div className="flex size-12 items-center justify-center rounded-full bg-destructive/15 text-destructive">
          <ShieldAlert className="size-6" aria-hidden="true" />
        </div>
        <h2 className="font-heading text-lg font-bold text-foreground">
          {title ?? tAdmin("accessDenied.title")}
        </h2>
        <p className="max-w-md text-xs leading-relaxed text-muted-foreground sm:text-sm">
          {description ?? tAdmin("accessDenied.description")}
        </p>
        <Button asChild variant="outline" size="sm" className="mt-1 gap-1.5">
          <Link href={backHref}>
            <LayoutDashboard className="size-4" aria-hidden="true" />
            <span>{backLabel ?? tAdmin("accessDenied.backToDashboard")}</span>
          </Link>
        </Button>
      </CardContent>
    </Card>
  );
}
