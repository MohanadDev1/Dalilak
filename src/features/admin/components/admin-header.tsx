"use client";

import * as React from "react";
import { Lock, Menu, Shield } from "lucide-react";
import { useTranslations } from "next-intl";

import { LanguageSwitcher } from "@/components/navigation/language-switcher";
import { ThemeToggle } from "@/components/shared/theme-toggle";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { AdminUserContext } from "@/types";

export interface AdminHeaderProps {
  admin: AdminUserContext;
  onOpenMobileSidebar?: () => void;
  className?: string;
}

export function AdminHeader({
  admin,
  onOpenMobileSidebar,
}: AdminHeaderProps) {
  const tAdmin = useTranslations("Admin");
  const roleKey = String(admin.role);
  const roleLabel =
    roleKey === "super_admin"
      ? tAdmin("roles.super_admin")
      : roleKey === "support_admin"
        ? tAdmin("roles.support_admin")
        : roleKey === "moderator"
          ? tAdmin("roles.moderator")
          : tAdmin("roles.admin");

  return (
    <header className="sticky top-0 z-30 flex h-16 w-full items-center justify-between border-b border-border/80 bg-background/88 px-4 backdrop-blur-lg supports-[backdrop-filter]:bg-background/80 sm:px-6">
      {/* Left: Mobile trigger & context title */}
      <div className="flex items-center gap-3">
        <Button
          variant="ghost"
          size="icon"
          onClick={onOpenMobileSidebar}
          className="size-9 md:hidden"
          aria-label={tAdmin("toggleMenu")}
        >
          <Menu className="size-5" />
        </Button>

        <div className="flex items-center gap-2.5">
          <div className="hidden size-8 items-center justify-center rounded-lg border border-primary/35 bg-primary/15 text-primary shadow-2xs sm:flex">
            <Shield className="size-4" />
          </div>
          <div>
            <h1 className="text-sm font-bold leading-tight text-foreground sm:text-base">
              {tAdmin("title")}
            </h1>
            <p className="hidden text-xs text-muted-foreground sm:block">
              {tAdmin("subtitle")}
            </p>
          </div>
        </div>
      </div>

      {/* Right: Security indicators, Controls, and Admin status */}
      <div className="flex items-center gap-2 sm:gap-3">
        {/* Security indicators */}
        <div className="hidden items-center gap-1.5 rounded-full border border-brand/30 bg-brand-subtle/75 px-2.5 py-1 text-xs text-brand-text lg:flex">
          <Lock className="size-3.5 text-brand-text" />
          <span className="text-[11px] font-medium">{tAdmin("serverGuarded")}</span>
        </div>

        <Badge
          variant="outline"
          className="hidden border-primary/40 bg-primary/15 px-2.5 py-0.5 text-[11px] font-semibold text-primary sm:inline-flex"
        >
          {roleLabel}
        </Badge>

        <ThemeToggle />

        <LanguageSwitcher />
      </div>
    </header>
  );
}
