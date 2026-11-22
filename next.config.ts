import path from "path";
import type { NextConfig } from "next";

const i18nRequestConfigPath = "./src/lib/i18n/request.ts";

function applyNextIntlConfig(nextConfig: NextConfig): NextConfig {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const createNextIntlPlugin = require("next-intl/plugin");
    const withNextIntl = createNextIntlPlugin(i18nRequestConfigPath);
    return withNextIntl(nextConfig);
  } catch {
    return {
      ...nextConfig,
      turbopack: {
        ...nextConfig.turbopack,
        resolveAlias: {
          ...nextConfig.turbopack?.resolveAlias,
          "next-intl/config": i18nRequestConfigPath,
        },
      },
      webpack(config, context) {
        config.resolve = config.resolve ?? {};
        config.resolve.alias = config.resolve.alias ?? {};
        config.resolve.alias["next-intl/config"] = path.resolve(
          config.context ?? process.cwd(),
          i18nRequestConfigPath,
        );
        if (typeof nextConfig.webpack === "function") {
          return nextConfig.webpack(config, context);
        }
        return config;
      },
    };
  }
}

/**
 * Baseline HTTP security headers applied to every route.
 *
 * A strict Content-Security-Policy is intentionally NOT set here: the root
 * layout injects a static inline theme-initialisation script and Supabase
 * storage images are loaded from the project's own origin, so a CSP needs
 * nonce support and an origin allow-list. It is tracked in
 * docs/PRODUCTION_CHECKLIST.md as a post-launch hardening item.
 */
const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "SAMEORIGIN" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=()",
  },
  {
    key: "Strict-Transport-Security",
    value: "max-age=63072000; includeSubDomains",
  },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  transpilePackages: ["three"],
  experimental: {
    optimizePackageImports: ["lucide-react", "motion"],
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default applyNextIntlConfig(nextConfig);
