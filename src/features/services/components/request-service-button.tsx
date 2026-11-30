import * as React from "react";
import { Send, UserCheck } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { Link } from "@/lib/i18n/navigation";

export interface RequestServiceButtonProps {
  serviceId: string;
  serviceSlug?: string;
  providerUserId?: string;
  isOwner?: boolean;
  size?: "default" | "sm" | "lg" | "icon";
  variant?: "default" | "outline" | "secondary" | "ghost";
  className?: string;
  children?: React.ReactNode;
}

export function RequestServiceButton({
  serviceId,
  isOwner = false,
  size = "lg",
  variant = "default",
  className = "",
  children,
}: RequestServiceButtonProps) {
  const t = useTranslations("Requests");

  if (isOwner) {
    return (
      <Button
        variant="secondary"
        size={size}
        disabled
        className={`min-h-11 opacity-70 cursor-not-allowed gap-2 ${className}`}
      >
        <UserCheck className="size-4 shrink-0" aria-hidden="true" />
        <span>{t("ownServiceNotice")}</span>
      </Button>
    );
  }

  const href = `/customer/requests/new?serviceId=${encodeURIComponent(serviceId)}`;

  return (
    <Button
      asChild
      size={size}
      variant={variant}
      sheen={variant === "default"}
      className={`min-h-11 gap-2 ${className}`}
    >
      <Link href={href}>
        {children ?? (
          <>
            <Send
              className="size-4 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
              aria-hidden="true"
            />
            <span>{t("requestServiceAction")}</span>
          </>
        )}
      </Link>
    </Button>
  );
}
