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
 * The per-request Nonce-based `Content-Security-Policy` header is generated
 * dynamically in `src/middleware.ts` so every response binds a unique nonce to
 * Next.js hydration scripts and the zero-FOUC theme initialization script.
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

function buildImageRemotePatterns(): NonNullable<
  NextConfig["images"]
>["remotePatterns"] {
  const patterns: NonNullable<
    NonNullable<NextConfig["images"]>["remotePatterns"]
  > = [
    {
      protocol: "https",
      hostname: "**.supabase.co",
      pathname: "/storage/v1/object/**",
    },
  ];

  const rawSupabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  if (rawSupabaseUrl) {
    try {
      const parsed = new URL(rawSupabaseUrl);
      const protocol =
        parsed.protocol === "http:" ? ("http" as const) : ("https" as const);
      const alreadyCoveredByWildcard =
        protocol === "https" &&
        !parsed.port &&
        parsed.hostname.endsWith(".supabase.co");

      if (!alreadyCoveredByWildcard) {
        patterns.push({
          protocol,
          hostname: parsed.hostname,
          ...(parsed.port ? { port: parsed.port } : {}),
          pathname: "/storage/v1/object/**",
        });
      }
    } catch {
      // Ignore malformed env value during build-time config evaluation
    }
  }

  return patterns;
}

const nextConfig: NextConfig = {
  poweredByHeader: false,
  images: {
    formats: ["image/avif", "image/webp"],
    remotePatterns: buildImageRemotePatterns(),
  },
  experimental: {
    optimizePackageImports: [
      "lucide-react",
      "motion",
      "motion/react",
      "motion/react-m",
      "@radix-ui/react-dialog",
      "@radix-ui/react-dropdown-menu",
      "@radix-ui/react-select",
      "@radix-ui/react-tabs",
      "@radix-ui/react-tooltip",
      "@radix-ui/react-switch",
      "@radix-ui/react-radio-group",
      "@radix-ui/react-label",
      "@radix-ui/react-separator",
    ],
    serverActions: {
      // Matches WP-01 cumulative delivery upload cap (25 MB + multipart overhead) for Node/self-hosted runtimes.
      // Note: Vercel Serverless Functions still enforce a 4.5 MB platform HTTP request body cap.
      bodySizeLimit: "26mb",
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      {
        source: "/fonts/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
      {
        source: "/brand/:path*",
        headers: [
          {
            key: "Cache-Control",
            value: "public, max-age=31536000, immutable",
          },
        ],
      },
    ];
  },
};

function applySentryBuildConfig(config: NextConfig): NextConfig {
  const authToken = (process.env.SENTRY_AUTH_TOKEN ?? "").trim();
  const org = (process.env.SENTRY_ORG ?? "").trim();
  const project = (process.env.SENTRY_PROJECT ?? "").trim();

  // Only invoke Sentry's build-time webpack/source-map plugin when upload
  // credentials are explicitly configured; keeps local and DSN-only builds fast
  // and avoids injecting unused client bundle overhead.
  if (!authToken || !org || !project) {
    return config;
  }

  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { withSentryConfig } = require("@sentry/nextjs/config") as typeof import("@sentry/nextjs/config");
    return withSentryConfig(config, {
      org,
      project,
      authToken,
      silent: !process.env.CI,
      telemetry: false,
      sourcemaps: {
        deleteSourcemapsAfterUpload: true,
      },
    }) as NextConfig;
  } catch {
    return config;
  }
}

export default applySentryBuildConfig(applyNextIntlConfig(nextConfig));
