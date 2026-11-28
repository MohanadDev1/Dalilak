"use client";

import { useTranslations } from "next-intl";

export interface SkipToContentLinkProps {
  targetId?: string;
}

/**
 * WCAG 2.1 Level A localized Skip-to-Content link.
 * Visually hidden until focused via keyboard `Tab`, jumping directly to `#main-content`.
 */
export function SkipToContentLink({
  targetId = "main-content",
}: SkipToContentLinkProps) {
  const tNav = useTranslations("Navigation");

  return (
    <a
      href={`#${targetId}`}
      className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:start-3 focus:z-[100] focus:inline-flex focus:items-center focus:rounded-lg focus:bg-primary focus:px-4 focus:py-2 focus:text-sm focus:font-semibold focus:text-primary-foreground focus:shadow-lg focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 focus:ring-offset-background"
    >
      {tNav("skipToContent")}
    </a>
  );
}
