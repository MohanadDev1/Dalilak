import { createNavigation } from "next-intl/navigation";

import { routing } from "./routing";

/**
 * Locale-aware navigation wrappers around Next.js App Router APIs.
 * Always use `Link`, `redirect`, `usePathname`, and `useRouter` from this module
 * so the active locale (`/ar` or `/en`) is automatically preserved.
 */
export const { Link, redirect, usePathname, useRouter, getPathname } =
  createNavigation(routing);
