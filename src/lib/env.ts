/**
 * Typed and validated access to environment variables.
 *
 * SECURITY RULES:
 * 1. Only `NEXT_PUBLIC_*` variables may be accessed in browser/client components.
 * 2. `SUPABASE_SERVICE_ROLE_KEY` bypasses Row Level Security (RLS) and MUST NEVER
 *    be prefixed with `NEXT_PUBLIC_` or imported into client-side bundles.
 */
const DEFAULT_SITE_URL = "http://localhost:3000";

const PLACEHOLDER_VALUES = new Set([
  "your-anon-key-here",
  "your-supabase-url-here",
  "your-service-role-key-here",
  "your-otp-hash-secret-here",
  "your-cron-secret-here",
  "your-sentry-dsn-here",
  "your-sentry-auth-token-here",
  "your-upstash-redis-rest-url-here",
  "your-upstash-redis-rest-token-here",
  "your-ai-api-key-here",
  "your-openrouter-api-key-here",
  "your-openai-api-key-here",
  "changeme",
]);

if (process.env.NEXT_PUBLIC_AI_API_KEY) {
  throw new Error(
    "Security Violation: AI_API_KEY must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_IDENTITY_AI_API_KEY) {
  throw new Error(
    "Security Violation: IDENTITY_AI_API_KEY must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY) {
  throw new Error(
    "Security Violation: SUPABASE_SERVICE_ROLE_KEY must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_OTP_HASH_SECRET) {
  throw new Error(
    "Security Violation: OTP_HASH_SECRET must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_CRON_SECRET) {
  throw new Error(
    "Security Violation: CRON_SECRET must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_SENTRY_AUTH_TOKEN) {
  throw new Error(
    "Security Violation: SENTRY_AUTH_TOKEN must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_UPSTASH_REDIS_REST_TOKEN) {
  throw new Error(
    "Security Violation: UPSTASH_REDIS_REST_TOKEN must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_INTERNAL_HEALTH_TOKEN) {
  throw new Error(
    "Security Violation: INTERNAL_HEALTH_TOKEN must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_LARAVEL_API_SECRET) {
  throw new Error(
    "Security Violation: LARAVEL_API_SECRET must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

if (process.env.NEXT_PUBLIC_REVERB_APP_SECRET) {
  throw new Error(
    "Security Violation: REVERB_APP_SECRET must never be exposed via a NEXT_PUBLIC_ prefix.",
  );
}

function normalizeUrl(rawUrl: string | undefined, fallback: string): string {
  const trimmed = rawUrl?.trim();
  if (!trimmed) {
    return fallback;
  }
  return trimmed.replace(/\/+$/, "");
}

export const env = {
  NEXT_PUBLIC_SITE_URL: normalizeUrl(
    process.env.NEXT_PUBLIC_SITE_URL,
    DEFAULT_SITE_URL,
  ),
  NEXT_PUBLIC_SUPABASE_URL: (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim(),
  NEXT_PUBLIC_SUPABASE_ANON_KEY: (
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? ""
  ).trim(),
  NEXT_PUBLIC_SENTRY_DSN: (process.env.NEXT_PUBLIC_SENTRY_DSN ?? "").trim(),
  NEXT_PUBLIC_REALTIME_DRIVER: (
    process.env.NEXT_PUBLIC_REALTIME_DRIVER ?? ""
  )
    .trim()
    .toLowerCase(),
  NEXT_PUBLIC_REVERB_APP_KEY: (
    process.env.NEXT_PUBLIC_REVERB_APP_KEY ?? ""
  ).trim(),
  NEXT_PUBLIC_REVERB_HOST: (
    process.env.NEXT_PUBLIC_REVERB_HOST ?? "127.0.0.1"
  ).trim(),
  NEXT_PUBLIC_REVERB_PORT: (
    process.env.NEXT_PUBLIC_REVERB_PORT ?? "8080"
  ).trim(),
  NEXT_PUBLIC_REVERB_SCHEME: (
    process.env.NEXT_PUBLIC_REVERB_SCHEME ?? "http"
  )
    .trim()
    .toLowerCase(),
} as const;

export interface LaravelReverbPublicConfig {
  appKey: string;
  host: string;
  port: number;
  scheme: "http" | "https";
  forceTLS: boolean;
}

/**
 * Browser-safe Laravel Reverb public configuration (`NEXT_PUBLIC_REVERB_*`).
 * Strictly disabled (`null`) unless `NEXT_PUBLIC_REALTIME_DRIVER=reverb` and a
 * non-placeholder `NEXT_PUBLIC_REVERB_APP_KEY` are explicitly configured.
 */
function readPublicOrRuntimeEnv(
  key:
    | "NEXT_PUBLIC_REALTIME_DRIVER"
    | "NEXT_PUBLIC_REVERB_APP_KEY"
    | "NEXT_PUBLIC_REVERB_HOST"
    | "NEXT_PUBLIC_REVERB_PORT"
    | "NEXT_PUBLIC_REVERB_SCHEME",
): string {
  if (typeof window === "undefined") {
    const runtimeVal = process.env[key];
    if (typeof runtimeVal === "string" && runtimeVal.trim().length > 0) {
      return runtimeVal.trim();
    }
  }
  return env[key];
}

export function getLaravelReverbPublicConfig(): LaravelReverbPublicConfig | null {
  const driver = readPublicOrRuntimeEnv("NEXT_PUBLIC_REALTIME_DRIVER").toLowerCase();
  if (driver !== "reverb") {
    return null;
  }

  const appKey = readPublicOrRuntimeEnv("NEXT_PUBLIC_REVERB_APP_KEY");
  if (!appKey || PLACEHOLDER_VALUES.has(appKey.toLowerCase())) {
    return null;
  }

  const host = readPublicOrRuntimeEnv("NEXT_PUBLIC_REVERB_HOST") || "127.0.0.1";
  const parsedPort = Number(readPublicOrRuntimeEnv("NEXT_PUBLIC_REVERB_PORT"));
  const rawScheme = readPublicOrRuntimeEnv("NEXT_PUBLIC_REVERB_SCHEME").toLowerCase();
  const scheme: "http" | "https" = rawScheme === "https" ? "https" : "http";
  const port =
    Number.isFinite(parsedPort) && parsedPort > 0 && parsedPort <= 65535
      ? Math.trunc(parsedPort)
      : scheme === "https"
        ? 443
        : 8080;

  return {
    appKey,
    host,
    port,
    scheme,
    forceTLS: scheme === "https",
  };
}

export function isLaravelReverbConfigured(): boolean {
  return getLaravelReverbPublicConfig() !== null;
}

export class SupabaseConfigurationError extends Error {
  public readonly code = "SUPABASE_NOT_CONFIGURED";

  constructor(
    message = "Supabase environment variables (NEXT_PUBLIC_SUPABASE_URL and NEXT_PUBLIC_SUPABASE_ANON_KEY) are not configured. Copy .env.example to .env.local and provide valid project credentials.",
  ) {
    super(message);
    this.name = "SupabaseConfigurationError";
  }
}

/**
 * Checks whether valid public Supabase credentials are present in the environment.
 */
export function isSupabaseConfigured(): boolean {
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  const anonKey = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    return false;
  }

  if (
    PLACEHOLDER_VALUES.has(url.toLowerCase()) ||
    PLACEHOLDER_VALUES.has(anonKey.toLowerCase())
  ) {
    return false;
  }

  try {
    const parsed = new URL(url);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * Returns validated public Supabase credentials (`url` and `anonKey`).
 * Throws `SupabaseConfigurationError` if credentials are missing or invalid.
 */
export function getSupabasePublicConfig(): { url: string; anonKey: string } {
  if (!isSupabaseConfigured()) {
    throw new SupabaseConfigurationError();
  }

  return {
    url: env.NEXT_PUBLIC_SUPABASE_URL,
    anonKey: env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
  };
}

/**
 * Server-only environment helper. Throws immediately if invoked in a browser environment.
 */
export function getServerServiceRoleKey(): string {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getServerServiceRoleKey() cannot be called in client-side code.",
    );
  }
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();
  if (!key || PLACEHOLDER_VALUES.has(key.toLowerCase())) {
    throw new Error("Missing server-only SUPABASE_SERVICE_ROLE_KEY.");
  }
  return key;
}

const DEV_ONLY_OTP_FALLBACK_SECRET =
  "dalilak-local-dev-only-otp-hmac-secret-do-not-use-in-production";

let warnedMissingDevOtpSecret = false;

/**
 * Server-only dedicated HMAC secret for 4-digit OTP challenge hashing.
 *
 * Security:
 * - Strictly REQUIRED in production (`NODE_ENV === "production"`, >= 16 chars, non-placeholder).
 * - NEVER falls back to `SUPABASE_SERVICE_ROLE_KEY` in any environment.
 */
export function getOtpHashSecret(): string {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getOtpHashSecret() cannot be called in client-side code.",
    );
  }

  const secret = (process.env.OTP_HASH_SECRET ?? "").trim();
  if (secret.length >= 16 && !PLACEHOLDER_VALUES.has(secret.toLowerCase())) {
    return secret;
  }

  if (process.env.NODE_ENV === "production") {
    throw new Error(
      "Missing server-only OTP_HASH_SECRET (must be at least 16 characters in production). Generate one with `openssl rand -hex 32`.",
    );
  }

  if (!warnedMissingDevOtpSecret) {
    warnedMissingDevOtpSecret = true;
    console.warn(
      "[Dalilak OTP] OTP_HASH_SECRET is not configured; using a development-only fallback secret. Set OTP_HASH_SECRET before deploying to production.",
    );
  }

  return DEV_ONLY_OTP_FALLBACK_SECRET;
}

const MIN_CRON_SECRET_LENGTH = 16;

/**
 * Checks whether a valid server-only `CRON_SECRET` is configured for scheduled job invocation.
 * Never returns or exposes the secret value itself.
 */
export function isCronSecretConfigured(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }

  const secret = (process.env.CRON_SECRET ?? "").trim();
  return (
    secret.length >= MIN_CRON_SECRET_LENGTH &&
    !PLACEHOLDER_VALUES.has(secret.toLowerCase())
  );
}

/**
 * Server-only helper returning the configured `CRON_SECRET` used to authenticate
 * scheduled job invocations (`Authorization: Bearer <CRON_SECRET>`).
 * Fails closed (`null`) if unset, too short, or a placeholder value.
 */
export function getCronSecret(): string | null {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getCronSecret() cannot be called in client-side code.",
    );
  }

  const secret = (process.env.CRON_SECRET ?? "").trim();
  if (
    secret.length < MIN_CRON_SECRET_LENGTH ||
    PLACEHOLDER_VALUES.has(secret.toLowerCase())
  ) {
    return null;
  }

  return secret;
}

/**
 * Server-only helper returning optional Upstash Redis REST API credentials for
 * distributed rate limiting (`UPSTASH_REDIS_REST_URL` + `UPSTASH_REDIS_REST_TOKEN`).
 * Returns `null` when unconfigured so callers can cleanly fall back to the
 * bounded in-memory limiter in development or single-instance deployments.
 */
export function getUpstashRedisConfig(): { url: string; token: string } | null {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getUpstashRedisConfig() cannot be called in client-side code.",
    );
  }

  const rawUrl = (process.env.UPSTASH_REDIS_REST_URL ?? "").trim();
  const token = (process.env.UPSTASH_REDIS_REST_TOKEN ?? "").trim();

  if (
    !rawUrl ||
    !token ||
    PLACEHOLDER_VALUES.has(rawUrl.toLowerCase()) ||
    PLACEHOLDER_VALUES.has(token.toLowerCase())
  ) {
    return null;
  }

  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return {
      url: rawUrl.replace(/\/+$/, ""),
      token,
    };
  } catch {
    return null;
  }
}

const DEFAULT_AI_BASE_URL = "https://openrouter.ai/api/v1";
const DEFAULT_AI_MODEL = "nvidia/nemotron-3.5-lightning:free";
const DEFAULT_AI_TIMEOUT_MS = 18_000;
const MIN_AI_TIMEOUT_MS = 3_000;
const MAX_AI_TIMEOUT_MS = 45_000;
const DEFAULT_AI_MAX_RETRIES = 2;
const MAX_AI_MAX_RETRIES = 3;

export interface AiRuntimeEnvConfig {
  apiKey: string;
  baseUrl: string;
  model: string;
  providerName: string;
  timeoutMs: number;
  maxRetries: number;
  dailyBudgetUsd: number | null;
  appReferer: string;
  appTitle: string;
}

function inferAiProviderName(baseUrl: string): string {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host.includes("openrouter")) return "openrouter";
    if (host.includes("openai")) return "openai";
    if (host.includes("groq")) return "groq";
    if (host.includes("together")) return "together";
    return host.slice(0, 48) || "openai-compatible";
  } catch {
    return "openai-compatible";
  }
}

/**
 * Checks whether a valid server-only `AI_API_KEY` is configured.
 * Always returns `false` in browser contexts. Never exposes the secret value.
 */
export function isAiEnvConfigured(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }

  const key = (process.env.AI_API_KEY ?? "").trim();
  if (!key || key.length < 8 || PLACEHOLDER_VALUES.has(key.toLowerCase())) {
    return false;
  }

  const baseUrl = normalizeUrl(process.env.AI_BASE_URL, DEFAULT_AI_BASE_URL);
  try {
    const parsed = new URL(baseUrl);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

/**
 * Server-only helper returning validated OpenAI-compatible AI provider settings
 * (`AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL`, timeout, retry, and soft budget caps).
 *
 * SECURITY:
 * - Throws immediately if invoked in browser/client code.
 * - Returns `null` when `AI_API_KEY` is missing or placeholder so callers can
 *   degrade gracefully without breaking core platform functionality.
 */
export function getAiRuntimeEnv(): AiRuntimeEnvConfig | null {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getAiRuntimeEnv() cannot be called in client-side code.",
    );
  }

  const apiKey = (process.env.AI_API_KEY ?? "").trim();
  if (!apiKey || apiKey.length < 8 || PLACEHOLDER_VALUES.has(apiKey.toLowerCase())) {
    return null;
  }

  const baseUrl = normalizeUrl(process.env.AI_BASE_URL, DEFAULT_AI_BASE_URL);
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
  } catch {
    return null;
  }

  const model = (process.env.AI_MODEL ?? "").trim() || DEFAULT_AI_MODEL;

  const rawTimeout = Number(process.env.AI_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(MAX_AI_TIMEOUT_MS, Math.max(MIN_AI_TIMEOUT_MS, Math.trunc(rawTimeout)))
    : DEFAULT_AI_TIMEOUT_MS;

  const rawRetries = Number(process.env.AI_MAX_RETRIES);
  const maxRetries = Number.isFinite(rawRetries)
    ? Math.min(MAX_AI_MAX_RETRIES, Math.max(0, Math.trunc(rawRetries)))
    : DEFAULT_AI_MAX_RETRIES;

  const rawBudget = Number(process.env.AI_DAILY_BUDGET_USD);
  const dailyBudgetUsd =
    Number.isFinite(rawBudget) && rawBudget > 0 ? rawBudget : null;

  const appReferer = normalizeUrl(
    process.env.AI_APP_REFERER ?? process.env.NEXT_PUBLIC_SITE_URL,
    DEFAULT_SITE_URL,
  );
  const appTitle = (process.env.AI_APP_TITLE ?? "").trim() || "Dalilak";

  return {
    apiKey,
    baseUrl,
    model,
    providerName: inferAiProviderName(baseUrl),
    timeoutMs,
    maxRetries,
    dailyBudgetUsd,
    appReferer,
    appTitle,
  };
}

export interface IdentityScreeningEnvConfig {
  /**
   * Master feature flag for sending identity document images to an external vision AI provider.
   * Strictly `false` by default until privacy/DPA/ZDR review is explicitly approved by the project owner.
   */
  externalAiEnabled: boolean;
  /**
   * Explicit compliance gate acknowledging that external AI provider data retention,
   * no-training guarantees, privacy-preserving routing (ZDR), and user notice have been verified.
   */
  privacyApproved: boolean;
  /** Enforces OpenRouter Zero Data Retention (`zdr: true`, `data_collection: "deny"`). */
  zdrRequired: boolean;
  /** Separately configurable vision-capable model (never blindly assumes chat model). */
  visionModel: string;
  /** Optional dedicated base URL / API key (falls back to AI_BASE_URL / AI_API_KEY only when external AI is enabled). */
  baseUrl: string;
  apiKey: string | null;
  providerName: string;
  timeoutMs: number;
  dailyScreeningLimit: number;
  dailyBudgetUsd: number;
  batchSize: number;
  approvedRetentionDays: number;
  rejectedRetentionDays: number;
}

function parseStrictBooleanEnv(raw: string | undefined, defaultValue: boolean): boolean {
  const normalized = (raw ?? "").trim().toLowerCase();
  if (normalized === "true" || normalized === "1") return true;
  if (normalized === "false" || normalized === "0") return false;
  return defaultValue;
}

/**
 * Server-only configuration for Provider Identity Verification screening, cost controls,
 * privacy gates, and retention windows.
 *
 * SECURITY:
 * - External vision AI transmission is DISABLED by default (`externalAiEnabled: false`,
 *   `privacyApproved: false`) so real identity documents are NEVER sent to OpenRouter
 *   or any external provider without explicit owner approval.
 */
export function getIdentityScreeningEnv(): IdentityScreeningEnvConfig {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getIdentityScreeningEnv() cannot be called in client-side code.",
    );
  }

  const externalAiEnabled = parseStrictBooleanEnv(
    process.env.IDENTITY_AI_EXTERNAL_ENABLED,
    false,
  );
  const privacyApproved = parseStrictBooleanEnv(
    process.env.IDENTITY_AI_PRIVACY_APPROVED,
    false,
  );
  const zdrRequired = parseStrictBooleanEnv(
    process.env.IDENTITY_AI_ZDR_REQUIRED,
    true,
  );

  const rawDedicatedKey = (process.env.IDENTITY_AI_API_KEY ?? "").trim();
  const rawSharedKey = (process.env.AI_API_KEY ?? "").trim();
  const chosenKey =
    rawDedicatedKey.length >= 8 && !PLACEHOLDER_VALUES.has(rawDedicatedKey.toLowerCase())
      ? rawDedicatedKey
      : rawSharedKey.length >= 8 && !PLACEHOLDER_VALUES.has(rawSharedKey.toLowerCase())
        ? rawSharedKey
        : null;

  const baseUrl = normalizeUrl(
    process.env.IDENTITY_AI_BASE_URL ?? process.env.AI_BASE_URL,
    DEFAULT_AI_BASE_URL,
  );

  const visionModel =
    (process.env.IDENTITY_AI_MODEL ?? "").trim() || "openai/gpt-4o-mini";

  const rawTimeout = Number(process.env.IDENTITY_AI_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(30_000, Math.max(4_000, Math.trunc(rawTimeout)))
    : 15_000;

  const rawDailyLimit = Number(process.env.IDENTITY_SCREENING_DAILY_LIMIT);
  const dailyScreeningLimit = Number.isFinite(rawDailyLimit)
    ? Math.min(10_000, Math.max(1, Math.trunc(rawDailyLimit)))
    : 200;

  const rawDailyBudget = Number(process.env.IDENTITY_SCREENING_DAILY_BUDGET_USD);
  const dailyBudgetUsd =
    Number.isFinite(rawDailyBudget) && rawDailyBudget >= 0
      ? rawDailyBudget
      : 2.0;

  const rawBatchSize = Number(process.env.IDENTITY_SCREENING_BATCH_SIZE);
  const batchSize = Number.isFinite(rawBatchSize)
    ? Math.min(20, Math.max(1, Math.trunc(rawBatchSize)))
    : 5;

  const rawApprovedRetention = Number(process.env.IDENTITY_RETENTION_APPROVED_DAYS);
  const approvedRetentionDays = Number.isFinite(rawApprovedRetention)
    ? Math.min(730, Math.max(7, Math.trunc(rawApprovedRetention)))
    : 90;

  const rawRejectedRetention = Number(process.env.IDENTITY_RETENTION_REJECTED_DAYS);
  const rejectedRetentionDays = Number.isFinite(rawRejectedRetention)
    ? Math.min(730, Math.max(7, Math.trunc(rawRejectedRetention)))
    : 180;

  return {
    externalAiEnabled,
    privacyApproved,
    zdrRequired,
    visionModel,
    baseUrl,
    apiKey: chosenKey,
    providerName: inferAiProviderName(baseUrl),
    timeoutMs,
    dailyScreeningLimit,
    dailyBudgetUsd,
    batchSize,
    approvedRetentionDays,
    rejectedRetentionDays,
  };
}

export interface LaravelApiEnvConfig {
  baseUrl: string | null;
  timeoutMs: number;
  maxRequestBytes: number;
  timeAdapterEnabled: boolean;
  authAdapterEnabled: boolean;
  catalogAdapterEnabled: boolean;
  providerAdapterEnabled: boolean;
  requestsAdapterEnabled: boolean;
  r06AdapterEnabled: boolean;
  r07AdapterEnabled: boolean;
  r08AdapterEnabled: boolean;
  r09AdapterEnabled: boolean;
  internalHealthToken: string | null;
}

const DEFAULT_LARAVEL_TIMEOUT_MS = 8_000;
const MIN_LARAVEL_TIMEOUT_MS = 1_000;
const MAX_LARAVEL_TIMEOUT_MS = 30_000;
const DEFAULT_LARAVEL_MAX_REQUEST_BYTES = 1_048_576;
const MIN_LARAVEL_MAX_REQUEST_BYTES = 1_024;
const MAX_LARAVEL_MAX_REQUEST_BYTES = 26_214_400;

/**
 * Server-only configuration for the Next.js BFF -> Laravel v1 API transport.
 *
 * SECURITY:
 * - Throws immediately if invoked in a browser/client environment.
 * - Keeps the Laravel `/api/time` adapter strictly opt-in (`false` by default)
 *   so the default live web remains untouched until stage cutover.
 */
export function getLaravelApiConfig(): LaravelApiEnvConfig {
  if (typeof window !== "undefined") {
    throw new Error(
      "Security Violation: getLaravelApiConfig() cannot be called in client-side code.",
    );
  }

  const rawBaseUrl = (process.env.DALILAK_API_BASE_URL ?? "").trim();
  let baseUrl: string | null = null;
  if (rawBaseUrl && !PLACEHOLDER_VALUES.has(rawBaseUrl.toLowerCase())) {
    try {
      const parsed = new URL(rawBaseUrl);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        baseUrl = rawBaseUrl.replace(/\/+$/, "");
      }
    } catch {
      baseUrl = null;
    }
  }

  const rawTimeout = Number(process.env.DALILAK_API_TIMEOUT_MS);
  const timeoutMs = Number.isFinite(rawTimeout)
    ? Math.min(
        MAX_LARAVEL_TIMEOUT_MS,
        Math.max(MIN_LARAVEL_TIMEOUT_MS, Math.trunc(rawTimeout)),
      )
    : DEFAULT_LARAVEL_TIMEOUT_MS;

  const rawMaxBytes = Number(process.env.DALILAK_API_MAX_REQUEST_BYTES);
  const maxRequestBytes = Number.isFinite(rawMaxBytes)
    ? Math.min(
        MAX_LARAVEL_MAX_REQUEST_BYTES,
        Math.max(MIN_LARAVEL_MAX_REQUEST_BYTES, Math.trunc(rawMaxBytes)),
      )
    : DEFAULT_LARAVEL_MAX_REQUEST_BYTES;

  const timeAdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_LARAVEL_TIME_ADAPTER_ENABLED,
    false,
  );

  const authAdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_AUTH_ADAPTER_ENABLED,
    false,
  );

  const catalogAdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_CATALOG_ADAPTER_ENABLED,
    false,
  );

  const providerAdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_PROVIDER_ADAPTER_ENABLED,
    false,
  );

  const requestsAdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_REQUESTS_ADAPTER_ENABLED,
    false,
  );

  const r06AdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_R06_ADAPTER_ENABLED,
    false,
  );

  const r07AdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_R07_ADAPTER_ENABLED,
    false,
  );

  const r08AdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_R08_ADAPTER_ENABLED,
    false,
  );

  const r09AdapterEnabled = parseStrictBooleanEnv(
    process.env.DALILAK_R09_ADAPTER_ENABLED,
    false,
  );

  const rawToken = (process.env.DALILAK_INTERNAL_HEALTH_TOKEN ?? "").trim();
  const internalHealthToken =
    rawToken.length >= 16 && !PLACEHOLDER_VALUES.has(rawToken.toLowerCase())
      ? rawToken
      : null;

  return {
    baseUrl,
    timeoutMs,
    maxRequestBytes,
    timeAdapterEnabled,
    authAdapterEnabled,
    catalogAdapterEnabled,
    providerAdapterEnabled,
    requestsAdapterEnabled,
    r06AdapterEnabled,
    r07AdapterEnabled,
    r08AdapterEnabled,
    r09AdapterEnabled,
    internalHealthToken,
  };
}

export function isLaravelTimeAdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().timeAdapterEnabled;
}

export function isLaravelApiConfigured(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return Boolean(getLaravelApiConfig().baseUrl);
}

export function isLaravelAuthAdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().authAdapterEnabled;
}

export function isLaravelCatalogAdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().catalogAdapterEnabled;
}

export function isLaravelProviderAdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().providerAdapterEnabled;
}

export function isLaravelRequestsAdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().requestsAdapterEnabled;
}

export function isLaravelR06AdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().r06AdapterEnabled;
}

export function isLaravelR07AdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().r07AdapterEnabled;
}

export function isLaravelR08AdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().r08AdapterEnabled;
}

export function isLaravelR09AdapterEnabled(): boolean {
  if (typeof window !== "undefined") {
    return false;
  }
  return getLaravelApiConfig().r09AdapterEnabled;
}

export function isAuthBackendConfigured(): boolean {
  if (typeof window !== "undefined") {
    return isSupabaseConfigured();
  }
  if (isLaravelAuthAdapterEnabled()) {
    return Boolean(getLaravelApiConfig().baseUrl);
  }
  return isSupabaseConfigured();
}
