"use client";

import * as React from "react";
import { ChevronLeft, ChevronRight, MoreHorizontal } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button-variants";
import { cn } from "@/lib/utils";

export type PaginationProps = React.ComponentProps<"nav">;

export function Pagination({
  className,
  "aria-label": ariaLabel,
  ...props
}: PaginationProps) {
  const t = useTranslations("Pagination");

  return (
    <nav
      role="navigation"
      aria-label={ariaLabel ?? t("ariaLabel")}
      className={cn("mx-auto flex w-full justify-center", className)}
      {...props}
    />
  );
}

export type PaginationContentProps = React.ComponentProps<"ul">;

export function PaginationContent({
  className,
  ...props
}: PaginationContentProps) {
  return (
    <ul
      className={cn("flex flex-wrap items-center gap-1.5", className)}
      {...props}
    />
  );
}

export type PaginationItemProps = React.ComponentProps<"li">;

export function PaginationItem({ className, ...props }: PaginationItemProps) {
  return <li className={cn("", className)} {...props} />;
}

export interface PaginationLinkProps extends React.ComponentProps<"button"> {
  isActive?: boolean;
  href?: string;
  size?: "default" | "sm" | "lg" | "icon";
}

export function PaginationLink({
  className,
  isActive,
  size = "icon",
  href,
  ...props
}: PaginationLinkProps) {
  const variant = isActive ? "default" : "outline";

  if (href) {
    return (
      <a
        href={href}
        aria-current={isActive ? "page" : undefined}
        className={cn(
          buttonVariants({
            variant,
            size,
          }),
          "tabular-nums",
          className,
        )}
        {...(props as unknown as React.ComponentProps<"a">)}
      />
    );
  }

  return (
    <button
      type="button"
      aria-current={isActive ? "page" : undefined}
      className={cn(
        buttonVariants({
          variant,
          size,
        }),
        "tabular-nums",
        className,
      )}
      {...props}
    />
  );
}

export interface PaginationPreviousProps
  extends React.ComponentProps<typeof PaginationLink> {
  label?: string;
}

export function PaginationPrevious({
  className,
  label,
  ...props
}: PaginationPreviousProps) {
  const t = useTranslations("Pagination");
  const resolvedLabel = label ?? t("previous");

  return (
    <PaginationLink
      aria-label={resolvedLabel}
      size="default"
      className={cn("gap-1.5 px-3 font-normal", className)}
      {...props}
    >
      <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
      <span className="hidden sm:inline">{resolvedLabel}</span>
    </PaginationLink>
  );
}

export interface PaginationNextProps
  extends React.ComponentProps<typeof PaginationLink> {
  label?: string;
}

export function PaginationNext({
  className,
  label,
  ...props
}: PaginationNextProps) {
  const t = useTranslations("Pagination");
  const resolvedLabel = label ?? t("next");

  return (
    <PaginationLink
      aria-label={resolvedLabel}
      size="default"
      className={cn("gap-1.5 px-3 font-normal", className)}
      {...props}
    >
      <span className="hidden sm:inline">{resolvedLabel}</span>
      <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
    </PaginationLink>
  );
}

export interface PaginationEllipsisProps extends React.ComponentProps<"span"> {
  label?: string;
}

export function PaginationEllipsis({
  className,
  label,
  ...props
}: PaginationEllipsisProps) {
  const t = useTranslations("Pagination");

  return (
    <span
      aria-hidden
      className={cn(
        "flex size-9 items-center justify-center text-muted-foreground",
        className,
      )}
      {...props}
    >
      <MoreHorizontal className="size-4" />
      <span className="sr-only">{label ?? t("morePages")}</span>
    </span>
  );
}
