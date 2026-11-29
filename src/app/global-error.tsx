"use client";

import * as React from "react";

import {
  classifyClientError,
  initClientErrorMonitoring,
  logFrontendError,
} from "@/lib/errors";
import { fontVariables } from "@/lib/fonts";

const MAX_GLOBAL_SOFT_RETRIES = 2;

const COPY = {
  ar: {
    pageTitle: "تعذر تحميل الصفحة",
    pageDescription:
      "حدثت مشكلة غير متوقعة أثناء تحميل الصفحة. يمكنك المحاولة مرة أخرى.",
    networkDescription:
      "تعذر الاتصال بالخدمة حالياً، تحقق من اتصالك بالإنترنت وحاول مرة أخرى.",
    chunkDescription:
      "حدث انقطاع مؤقت أو تحديث حديث للمنصة أثناء تحميل الصفحة. يمكنك تحديث الصفحة للمتابعة.",
    retryFailedNotice:
      "تعذرت الاستعادة بعد المحاولة مرة أخرى. يمكنك تحديث الصفحة أو العودة للرئيسية.",
    retry: "إعادة المحاولة",
    retrying: "جاري إعادة المحاولة...",
    reload: "تحديث الصفحة",
    home: "العودة للرئيسية",
    brand: "دليلك",
  },
  en: {
    pageTitle: "Unable to Load Page",
    pageDescription:
      "An unexpected problem occurred while loading this page. You can try again.",
    networkDescription:
      "Unable to connect to the service right now. Check your internet connection and try again.",
    chunkDescription:
      "A recent update or temporary connection drop interrupted loading. Please refresh the page to continue.",
    retryFailedNotice:
      "Recovery did not succeed after retrying. You can refresh the page or return home.",
    retry: "Try Again",
    retrying: "Retrying...",
    reload: "Refresh Page",
    home: "Back to Home",
    brand: "Dalilak",
  },
} as const;

function detectClientLocale(): "ar" | "en" {
  if (typeof window === "undefined") return "ar";
  const path = window.location.pathname || "";
  if (path === "/en" || path.startsWith("/en/")) {
    return "en";
  }
  return "ar";
}

function detectDarkTheme(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const saved =
      window.localStorage.getItem("dalilak-theme") ??
      window.localStorage.getItem("masarak-theme");
    if (saved === "dark") return true;
    if (saved === "light") return false;
    return Boolean(
      typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-color-scheme: dark)").matches,
    );
  } catch {
    return false;
  }
}

/**
 * Self-contained Root Global Error Boundary (`src/app/global-error.tsx`).
 *
 * Replaces Next.js's raw default `"Application error: a client-side exception..."`
 * screen when an uncaught exception occurs in the root or locale layout.
 * Intentionally has ZERO dependencies on `NextIntlClientProvider`, `ThemeProvider`,
 * or Next's client router so it always renders cleanly in Dalilak's Petrol Blue &
 * Silver identity across Arabic RTL / English LTR and Light / Dark themes.
 */
export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const [locale, setLocale] = React.useState<"ar" | "en">("ar");
  const [isDark, setIsDark] = React.useState(false);
  const [retryCount, setRetryCount] = React.useState(0);
  const [isRetrying, setIsRetrying] = React.useState(false);
  const loggedErrorRef = React.useRef<unknown>(null);

  const classified = React.useMemo(
    () => classifyClientError(error),
    [error],
  );

  React.useEffect(() => {
    setLocale(detectClientLocale());
    setIsDark(detectDarkTheme());
    initClientErrorMonitoring();

    if (loggedErrorRef.current !== error) {
      loggedErrorRef.current = error;
      logFrontendError(error, {
        boundaryLevel: "global",
        component: "GlobalError",
      });
    }
  }, [error]);

  const dir = locale === "ar" ? "rtl" : "ltr";
  const t = COPY[locale];
  const hasExhaustedRetries = retryCount >= MAX_GLOBAL_SOFT_RETRIES;
  const shouldReload = hasExhaustedRetries || classified.requiresReload;

  const description =
    classified.kind === "network"
      ? t.networkDescription
      : classified.kind === "chunk_load"
        ? t.chunkDescription
        : t.pageDescription;

  const handleRetry = () => {
    if (isRetrying) return;
    setIsRetrying(true);
    setRetryCount((prev) => prev + 1);
    window.setTimeout(() => {
      try {
        reset();
      } catch {
        window.location.reload();
      }
      window.setTimeout(() => {
        setIsRetrying(false);
      }, 650);
    }, 180);
  };

  const handleReload = () => {
    setIsRetrying(true);
    window.location.reload();
  };

  const homeHref = locale === "en" ? "/en" : "/ar";

  return (
    <html
      lang={locale}
      dir={dir}
      className={`${fontVariables} ${isDark ? "dark" : ""}`}
    >
      <body
        style={{
          margin: 0,
          minHeight: "100dvh",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          padding: "1.25rem",
          fontFamily: "var(--font-cairo), 'Cairo', system-ui, sans-serif",
          backgroundColor: isDark ? "#0A151B" : "#F4F7F8",
          color: isDark ? "#F4F7F8" : "#102A36",
          WebkitFontSmoothing: "antialiased",
        }}
      >
        <main
          role="alert"
          aria-live="assertive"
          data-error-boundary="global"
          style={{
            width: "100%",
            maxWidth: "30rem",
            borderRadius: "1.25rem",
            border: `1px solid ${isDark ? "rgba(52, 121, 138, 0.35)" : "rgba(197, 212, 217, 0.95)"}`,
            backgroundColor: isDark ? "#10232C" : "#FFFFFF",
            padding: "2rem 1.5rem",
            textAlign: "center",
            boxShadow: isDark
              ? "0 20px 45px rgba(4, 10, 14, 0.45)"
              : "0 16px 40px rgba(16, 42, 54, 0.08)",
          }}
        >
          {/* Hexagonal Dalilak status medallion */}
          <div
            aria-hidden="true"
            style={{
              width: "3.75rem",
              height: "4rem",
              margin: "0 auto 1.25rem",
              position: "relative",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
            }}
          >
            <svg
              viewBox="0 0 100 108"
              fill="none"
              style={{
                position: "absolute",
                inset: 0,
                width: "100%",
                height: "100%",
              }}
            >
              <polygon
                points="50,3 95,28 95,80 50,105 5,80 5,28"
                fill={isDark ? "rgba(52, 121, 138, 0.18)" : "rgba(52, 121, 138, 0.11)"}
                stroke={isDark ? "#4B91A1" : "#34798A"}
                strokeWidth="2"
                strokeLinejoin="round"
              />
            </svg>
            <svg
              viewBox="0 0 24 24"
              width="26"
              height="26"
              fill="none"
              stroke={isDark ? "#C5D4D9" : "#17485A"}
              strokeWidth="1.9"
              strokeLinecap="round"
              strokeLinejoin="round"
              style={{ position: "relative", zIndex: 1 }}
            >
              <path d="M12 9v4" />
              <path d="M12 17h.01" />
              <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0Z" />
            </svg>
          </div>

          <p
            style={{
              margin: "0 0 0.5rem",
              fontSize: "0.75rem",
              fontWeight: 700,
              color: isDark ? "#78B2BE" : "#34798A",
            }}
          >
            {t.brand}
          </p>

          <h1
            style={{
              margin: "0 0 0.65rem",
              fontSize: "1.25rem",
              fontWeight: 700,
              lineHeight: 1.4,
              color: isDark ? "#F4F7F8" : "#102A36",
            }}
          >
            {t.pageTitle}
          </h1>

          <p
            style={{
              margin: "0 auto 1.25rem",
              maxWidth: "24rem",
              fontSize: "0.9rem",
              lineHeight: 1.65,
              color: isDark ? "#B7C9D0" : "#4A626D",
            }}
          >
            {description}
          </p>

          {hasExhaustedRetries ? (
            <p
              style={{
                margin: "0 auto 1.25rem",
                maxWidth: "24rem",
                borderRadius: "0.75rem",
                border: `1px solid ${isDark ? "rgba(197, 212, 217, 0.16)" : "#D8E4E8"}`,
                backgroundColor: isDark ? "rgba(20, 43, 53, 0.75)" : "#F4F7F8",
                padding: "0.65rem 0.85rem",
                fontSize: "0.8rem",
                lineHeight: 1.55,
                color: isDark ? "#C5D4D9" : "#4A626D",
              }}
            >
              {t.retryFailedNotice}
            </p>
          ) : null}

          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              alignItems: "center",
              justifyContent: "center",
              gap: "0.75rem",
            }}
          >
            <button
              type="button"
              disabled={isRetrying}
              onClick={shouldReload ? handleReload : handleRetry}
              style={{
                minHeight: "2.65rem",
                minWidth: "9.5rem",
                borderRadius: "0.75rem",
                border: "none",
                backgroundColor: "#17485A",
                color: "#FFFFFF",
                padding: "0.65rem 1.25rem",
                fontFamily: "inherit",
                fontSize: "0.875rem",
                fontWeight: 600,
                cursor: isRetrying ? "wait" : "pointer",
                opacity: isRetrying ? 0.72 : 1,
              }}
            >
              {isRetrying ? t.retrying : shouldReload ? t.reload : t.retry}
            </button>

            <a
              href={homeHref}
              style={{
                minHeight: "2.65rem",
                minWidth: "9.5rem",
                display: "inline-flex",
                alignItems: "center",
                justifyContent: "center",
                borderRadius: "0.75rem",
                border: `1px solid ${isDark ? "rgba(197, 212, 217, 0.28)" : "#C5D4D9"}`,
                backgroundColor: "transparent",
                color: isDark ? "#F4F7F8" : "#102A36",
                padding: "0.65rem 1.25rem",
                fontSize: "0.875rem",
                fontWeight: 600,
                textDecoration: "none",
                boxSizing: "border-box",
              }}
            >
              {t.home}
            </a>
          </div>
        </main>
      </body>
    </html>
  );
}
