"use client";

import * as React from "react";
import { LogOut } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button, type ButtonProps } from "@/components/ui";
import { ROUTES } from "@/lib/constants";
import { useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import { logoutAction } from "../actions";

export interface SignOutButtonProps
  extends Omit<ButtonProps, "onClick" | "isLoading"> {
  locale: Locale;
}

export function SignOutButton({
  locale,
  variant = "outline",
  size = "sm",
  children,
  ...props
}: SignOutButtonProps) {
  const tAuth = useTranslations("Authentication");
  const router = useRouter();
  const [isPending, setIsPending] = React.useState(false);

  const handleSignOut = async () => {
    setIsPending(true);
    try {
      const result = await logoutAction(locale);
      const destination = result.success
        ? result.data.redirectTo
        : ROUTES.auth.login;
      router.push(destination);
      router.refresh();
    } finally {
      setIsPending(false);
    }
  };

  return (
    <Button
      type="button"
      variant={variant}
      size={size}
      isLoading={isPending}
      onClick={handleSignOut}
      {...props}
    >
      {!isPending && <LogOut className="size-4 rtl:rotate-180" aria-hidden="true" />}
      <span>
        {children ?? (isPending ? tAuth("signingOut") : tAuth("signOut"))}
      </span>
    </Button>
  );
}
