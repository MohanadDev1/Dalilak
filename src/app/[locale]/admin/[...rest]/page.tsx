import { notFound } from "next/navigation";

/**
 * Catch-all route inside `/[locale]/admin/*` ensuring unknown admin paths
 * remain inside `AdminRootLayout` (with full server-side RBAC enforcement)
 * and render `src/app/[locale]/admin/not-found.tsx` with HTTP 404.
 */
export default function AdminCatchAllNotFoundPage() {
  notFound();
}
