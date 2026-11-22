import { notFound } from "next/navigation";

/**
 * Localized catch-all route ensuring unmatched URLs under `/[locale]/...`
 * render `src/app/[locale]/not-found.tsx` in the active locale (RTL/LTR)
 * with HTTP 404 rather than falling through to the Arabic-only root 404 page.
 */
export default function LocalizedCatchAllNotFoundPage() {
  notFound();
}
