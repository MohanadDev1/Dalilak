import type { NextRequest } from "next/server";
import createMiddleware from "next-intl/middleware";

import { routing } from "@/lib/i18n/routing";
import { updateSessionAndEnforceAuth } from "@/lib/supabase/middleware";
import { handleAdminProxy } from "@/proxy";

const handleI18nRouting = createMiddleware(routing);

export async function middleware(request: NextRequest) {
  const i18nResponse = handleI18nRouting(request);
  const sessionResponse = await updateSessionAndEnforceAuth(
    request,
    i18nResponse,
  );
  return handleAdminProxy(request, sessionResponse);
}

export const config = {
  // Match all pathnames except for:
  // - /api routes
  // - /_next (Next.js internals)
  // - /_vercel (Vercel internals)
  // - Static files with extensions (e.g. favicon.ico, images)
  matcher: ["/((?!api|_next|_vercel|.*\\..*).*)"],
};
