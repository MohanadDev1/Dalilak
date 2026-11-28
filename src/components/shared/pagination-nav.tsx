import * as React from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { buttonVariants } from "@/components/ui/button-variants";
import { Link } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";

export interface PaginationNavProps {
  page: number;
  totalPages: number;
  /** Builds the locale-agnostic href (e.g. `/search?q=a&page=2`) for a page. */
  hrefForPage: (page: number) => string;
  totalCount?: number;
  className?: string;
}

/**
 * Builds a compact page window with ellipses, e.g. `[1, "…", 4, 5, 6, "…", 12]`.
 */
export function buildPaginationWindow(
  page: number,
  totalPages: number,
): Array<number | "ellipsis"> {
  if (totalPages <= 7) {
    return Array.from({ length: totalPages }, (_, i) => i + 1);
  }

  const pages = new Set<number>([1, totalPages, page - 1, page, page + 1]);
  const sorted = Array.from(pages)
    .filter((p) => p >= 1 && p <= totalPages)
    .sort((a, b) => a - b);

  const result: Array<number | "ellipsis"> = [];
  let previous = 0;
  for (const p of sorted) {
    if (previous && p - previous > 1) {
      result.push("ellipsis");
    }
    result.push(p);
    previous = p;
  }
  return result;
}

/**
 * Accessible, link-based (SEO friendly, no client state) pagination control
 * shared by search, services, categories, and request listings.
 */
export function PaginationNav({
  page,
  totalPages,
  hrefForPage,
  totalCount,
  className,
}: PaginationNavProps) {
  const t = useTranslations("Pagination");

  if (totalPages <= 1) {
    return null;
  }

  const current = Math.min(Math.max(page, 1), totalPages);
  const windowItems = buildPaginationWindow(current, totalPages);

  return (
    <nav
      role="navigation"
      aria-label={t("ariaLabel")}
      className={cn("flex flex-col items-center gap-3 pt-2", className)}
    >
      <ul className="flex flex-wrap items-center justify-center gap-1.5">
        <li>
          {current > 1 ? (
            <Link
              href={hrefForPage(current - 1)}
              aria-label={t("previous")}
              rel="prev"
              className={cn(
                buttonVariants({ variant: "outline", size: "default" }),
                "gap-1.5 px-3 font-normal",
              )}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
              <span className="hidden sm:inline">{t("previous")}</span>
            </Link>
          ) : (
            <span
              aria-disabled="true"
              className={cn(
                buttonVariants({ variant: "outline", size: "default" }),
                "pointer-events-none gap-1.5 px-3 font-normal opacity-50",
              )}
            >
              <ChevronLeft className="size-4 rtl:rotate-180" aria-hidden="true" />
              <span className="hidden sm:inline">{t("previous")}</span>
            </span>
          )}
        </li>

        {windowItems.map((item, index) =>
          item === "ellipsis" ? (
            <li
              key={`ellipsis-${index}`}
              aria-hidden="true"
              className="px-1 text-muted-foreground"
            >
              …
            </li>
          ) : (
            <li key={item}>
              <Link
                href={hrefForPage(item)}
                aria-current={item === current ? "page" : undefined}
                aria-label={t("goToPage", { page: item })}
                className={cn(
                  buttonVariants({
                    variant: item === current ? "default" : "outline",
                    size: "icon",
                  }),
                  "tabular-nums",
                )}
              >
                {item}
              </Link>
            </li>
          ),
        )}

        <li>
          {current < totalPages ? (
            <Link
              href={hrefForPage(current + 1)}
              aria-label={t("next")}
              rel="next"
              className={cn(
                buttonVariants({ variant: "outline", size: "default" }),
                "gap-1.5 px-3 font-normal",
              )}
            >
              <span className="hidden sm:inline">{t("next")}</span>
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
            </Link>
          ) : (
            <span
              aria-disabled="true"
              className={cn(
                buttonVariants({ variant: "outline", size: "default" }),
                "pointer-events-none gap-1.5 px-3 font-normal opacity-50",
              )}
            >
              <span className="hidden sm:inline">{t("next")}</span>
              <ChevronRight className="size-4 rtl:rotate-180" aria-hidden="true" />
            </span>
          )}
        </li>
      </ul>

      <p className="text-xs text-muted-foreground tabular-nums">
        {t("pageOf", { page: current, total: totalPages })}
        {typeof totalCount === "number"
          ? ` · ${t("totalResults", { count: totalCount })}`
          : null}
      </p>
    </nav>
  );
}
