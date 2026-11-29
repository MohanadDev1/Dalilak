"use client";

import * as React from "react";
import { createPortal } from "react-dom";
import {
  AlertCircle,
  ArrowRight,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  Clock,
  Compass,
  Layers,
  Loader2,
  MapPin,
  Menu,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sparkles,
  Users,
  X,
} from "lucide-react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { CategoryIcon } from "@/components/shared/category-icon";
import { ROUTES } from "@/lib/constants";
import {
  classifyClientError,
  resolveUserFacingErrorMessage,
  safeFetchJson,
} from "@/lib/errors";
import { Link, usePathname, useRouter } from "@/lib/i18n/navigation";
import {
  MOTION_DURATION,
  MOTION_EASING,
} from "@/lib/motion";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import type {
  QuickSearchCategoryHit,
  QuickSearchProviderHit,
  QuickSearchResponse,
  QuickSearchScope,
  QuickSearchServiceHit,
  QuickSearchSuggestion,
} from "@/types/search";

const MAX_QUICK_QUERY_LENGTH = 120;
const SEARCH_DEBOUNCE_MS = 220;
const MAX_CACHE_ENTRIES = 30;
const RECENT_SEARCHES_STORAGE_KEY = "dalilak-recent-searches";
const MAX_RECENT_SEARCHES = 5;

export interface HeaderSearchPanelProps {
  locale?: Locale;
  isOpen: boolean;
  onOpenChange: (nextOpen: boolean) => void;
  triggerRef: React.RefObject<HTMLButtonElement | null>;
}

interface NavigableItem {
  id: string;
  href: string;
  recentTerm?: string;
}

const SCOPE_OPTIONS: ReadonlyArray<{
  value: QuickSearchScope;
  labelKey: "scopeAll" | "scopeServices" | "scopeProviders";
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { value: "all", labelKey: "scopeAll", icon: Compass },
  { value: "services", labelKey: "scopeServices", icon: Briefcase },
  { value: "providers", labelKey: "scopeProviders", icon: Users },
];

function normalizeForMatch(input: string): string {
  return input
    .toLowerCase()
    .replace(/[\u0640\u064B-\u065F\u0670]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0624/g, "\u0648")
    .replace(/[\u0626\u0649]/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/\s+/g, " ")
    .trim();
}

function buildMarketplaceSearchHref({
  query,
  scope = "all",
  categorySlug,
  subcategorySlug,
}: {
  query?: string;
  scope?: QuickSearchScope;
  categorySlug?: string;
  subcategorySlug?: string;
}): string {
  const params = new URLSearchParams();
  const cleanQuery = query?.trim() ?? "";

  if (cleanQuery) {
    params.set("q", cleanQuery.slice(0, MAX_QUICK_QUERY_LENGTH));
  }
  if (scope !== "all") {
    params.set("type", scope);
  }
  if (categorySlug) {
    params.set("category", categorySlug);
  }
  if (subcategorySlug) {
    params.set("subcategory", subcategorySlug);
  }

  const serialized = params.toString();
  return serialized ? `${ROUTES.search}?${serialized}` : ROUTES.search;
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "م";
  if (parts.length === 1) return parts[0]?.slice(0, 2).toUpperCase() ?? "م";
  return `${parts[0]?.[0] ?? ""}${parts[parts.length - 1]?.[0] ?? ""}`.toUpperCase();
}

function readRecentSearches(): string[] {
  if (typeof window === "undefined") {
    return [];
  }
  try {
    const raw = window.localStorage.getItem(RECENT_SEARCHES_STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is string => typeof item === "string")
      .map((item) => item.trim().slice(0, MAX_QUICK_QUERY_LENGTH))
      .filter(Boolean)
      .slice(0, MAX_RECENT_SEARCHES);
  } catch {
    return [];
  }
}

function writeRecentSearches(items: readonly string[]): void {
  if (typeof window === "undefined") {
    return;
  }
  try {
    if (items.length === 0) {
      window.localStorage.removeItem(RECENT_SEARCHES_STORAGE_KEY);
    } else {
      window.localStorage.setItem(
        RECENT_SEARCHES_STORAGE_KEY,
        JSON.stringify(items.slice(0, MAX_RECENT_SEARCHES)),
      );
    }
  } catch {
    // Ignore storage failures in restricted/private browsing modes
  }
}

/**
 * Premium Navbar Search Icon & Expanding Smart Search Experience (T-044).
 *
 * - Integrates a refined emerald search icon directly inside `PublicHeader`.
 * - Smoothly expands horizontally from the navbar icon edge without layout jump,
 *   keeping the Brand Logo and desktop Main Navigation unobstructed.
 * - Drops a navbar-connected smart panel directly below with:
 *   - Privacy-friendly local recent searches (browser-only, clearable)
 *   - Real active specialization suggestions & top-level service categories
 *   - Instant client-side category/specialization matching while typing
 *   - Debounced, deduplicated & session-cached live results via `GET /api/search`
 *     (powered directly by `executeMarketplaceSearch`)
 * - Full keyboard navigation (`Ctrl/Cmd+K`, `Escape`, `ArrowUp`/`ArrowDown`,
 *   `Enter`), outside-click dismissal, RTL/LTR symmetry, and reduced motion.
 */
export function HeaderSearchPanel({
  locale = "ar",
  isOpen,
  onOpenChange,
  triggerRef,
}: HeaderSearchPanelProps) {
  const tSearch = useTranslations("Search");
  const tCommon = useTranslations("Common");
  const router = useRouter();
  const pathname = usePathname();
  const prefersReducedMotion = Boolean(useReducedMotion());
  const isRtl = locale === "ar";

  const [isClient, setIsClient] = React.useState(false);

  const setOpenState = React.useCallback(
    (next: boolean) => {
      onOpenChange(next);
    },
    [onOpenChange],
  );

  const [query, setQuery] = React.useState("");
  const [scope, setScope] = React.useState<QuickSearchScope>("all");
  const [activeIndex, setActiveIndex] = React.useState(-1);
  const [retryCounter, setRetryCounter] = React.useState(0);
  const [showCategoryTree, setShowCategoryTree] = React.useState(false);
  const [expandedCatSlug, setExpandedCatSlug] = React.useState<string | null>(
    null,
  );

  const [isLoadingSuggestions, setIsLoadingSuggestions] = React.useState(false);
  const [isSearching, setIsSearching] = React.useState(false);
  const [recentSearches, setRecentSearches] = React.useState<string[]>([]);
  const [cachedSuggestions, setCachedSuggestions] = React.useState<
    QuickSearchSuggestion[]
  >([]);
  const [cachedCategories, setCachedCategories] = React.useState<
    QuickSearchCategoryHit[]
  >([]);
  const [response, setResponse] = React.useState<QuickSearchResponse | null>(
    null,
  );
  const [errorKey, setErrorKey] = React.useState<
    "invalidQueryError" | "searchFailedError" | "networkError" | "timeoutError" | null
  >(null);
  const [errorMessageOverride, setErrorMessageOverride] = React.useState<
    string | null
  >(null);

  const searchShellRef = React.useRef<HTMLDivElement | null>(null);
  const panelBodyRef = React.useRef<HTMLDivElement | null>(null);
  const inputRef = React.useRef<HTMLInputElement | null>(null);
  const restoreFocusRef = React.useRef(true);

  // Deduplication & session cache refs (prevent duplicate requests)
  const hasLoadedInitialRef = React.useRef(false);
  const initialFetchPromiseRef = React.useRef<Promise<void> | null>(null);
  const responseCacheRef = React.useRef<Map<string, QuickSearchResponse>>(
    new Map(),
  );
  const inFlightKeyRef = React.useRef<string | null>(null);
  const lastRetryRef = React.useRef(0);

  React.useEffect(() => {
    setIsClient(true);
    setRecentSearches(readRecentSearches());
  }, []);

  const persistRecentSearch = React.useCallback((term: string) => {
    const clean = term.trim().slice(0, MAX_QUICK_QUERY_LENGTH);
    if (clean.length < 2) return;
    const normClean = normalizeForMatch(clean);
    setRecentSearches((prev) => {
      const next = [
        clean,
        ...prev.filter((entry) => normalizeForMatch(entry) !== normClean),
      ].slice(0, MAX_RECENT_SEARCHES);
      writeRecentSearches(next);
      return next;
    });
  }, []);

  const removeRecentSearch = React.useCallback((term: string) => {
    setRecentSearches((prev) => {
      const next = prev.filter((entry) => entry !== term);
      writeRecentSearches(next);
      return next;
    });
  }, []);

  const clearRecentSearches = React.useCallback(() => {
    setRecentSearches([]);
    writeRecentSearches([]);
  }, []);

  const closePanel = React.useCallback(
    (restoreFocus = true) => {
      restoreFocusRef.current = restoreFocus;
      setOpenState(false);
      setActiveIndex(-1);
      setShowCategoryTree(false);
    },
    [setOpenState],
  );

  // Fetch initial real database categories & popular specializations at most once
  const ensureInitialMetadataLoaded = React.useCallback(() => {
    if (hasLoadedInitialRef.current || initialFetchPromiseRef.current) {
      return;
    }

    setIsLoadingSuggestions(true);
    const requestPromise = safeFetchJson<QuickSearchResponse>("/api/search", {
      timeoutMs: 8_000,
      component: "HeaderSearchPanel.initialMetadata",
    })
      .then(({ data }) => {
        hasLoadedInitialRef.current = true;
        if (data?.suggestions?.length) {
          setCachedSuggestions(data.suggestions);
        }
        if (data?.categories?.length) {
          setCachedCategories(data.categories);
        }
      })
      .catch(() => {
        // Keep graceful fallback; user can still search freely
      })
      .finally(() => {
        initialFetchPromiseRef.current = null;
        setIsLoadingSuggestions(false);
      });

    initialFetchPromiseRef.current = requestPromise;
  }, []);

  // Close cleanly when route changes (skip initial mount when mounted already open)
  const prevPathnameRef = React.useRef(pathname);
  React.useEffect(() => {
    if (prevPathnameRef.current !== pathname) {
      prevPathnameRef.current = pathname;
      if (isOpen) {
        closePanel(false);
      }
    }
  }, [pathname, isOpen, closePanel]);

  // Escape key closes panel cleanly (Ctrl/Cmd+K is handled by the lightweight trigger shell)
  React.useEffect(() => {
    if (!isOpen) return;
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePanel(true);
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [isOpen, closePanel]);

  // Outside-click dismissal (clicking outside navbar search bar & dropdown)
  React.useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (searchShellRef.current?.contains(target)) {
        return;
      }
      if (triggerRef.current?.contains(target)) {
        return;
      }
      // Do not yank focus back if user clicked a navigation link or another control
      closePanel(false);
    };

    document.addEventListener("pointerdown", handlePointerDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
    };
  }, [isOpen, closePanel, triggerRef]);

  // Auto-focus search input on open; return focus to navbar icon on close
  const wasOpenRef = React.useRef(false);
  React.useEffect(() => {
    if (isOpen) {
      wasOpenRef.current = true;
      ensureInitialMetadataLoaded();
      const frameId = window.requestAnimationFrame(() => {
        inputRef.current?.focus();
      });
      return () => {
        window.cancelAnimationFrame(frameId);
      };
    }

    if (wasOpenRef.current) {
      wasOpenRef.current = false;
      if (restoreFocusRef.current) {
        window.requestAnimationFrame(() => {
          triggerRef.current?.focus();
        });
      }
    }
  }, [isOpen, ensureInitialMetadataLoaded, triggerRef]);

  // Debounced, deduplicated & session-cached live search via `/api/search`
  const trimmedQuery = query.trim();
  const hasTypedQuery = trimmedQuery.length > 0;
  const normalizedTypedQuery = React.useMemo(
    () => normalizeForMatch(trimmedQuery),
    [trimmedQuery],
  );

  React.useEffect(() => {
    if (!isOpen) {
      return;
    }

    if (!hasTypedQuery) {
      setResponse(null);
      setErrorKey(null);
      setIsSearching(false);
      inFlightKeyRef.current = null;
      return;
    }

    if (trimmedQuery.length > MAX_QUICK_QUERY_LENGTH) {
      setResponse(null);
      setErrorKey("invalidQueryError");
      setIsSearching(false);
      inFlightKeyRef.current = null;
      return;
    }

    const cacheKey = `${scope}::${normalizedTypedQuery}`;
    const isExplicitRetry = retryCounter !== lastRetryRef.current;
    if (isExplicitRetry) {
      lastRetryRef.current = retryCounter;
      responseCacheRef.current.delete(cacheKey);
    }

    const cachedHit = responseCacheRef.current.get(cacheKey);
    if (cachedHit) {
      setResponse(cachedHit);
      setErrorKey(null);
      setIsSearching(false);
      inFlightKeyRef.current = null;
      return;
    }

    setErrorKey(null);
    setIsSearching(true);

    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (inFlightKeyRef.current === cacheKey) {
        return;
      }
      inFlightKeyRef.current = cacheKey;

      const params = new URLSearchParams({ q: trimmedQuery });
      if (scope !== "all") {
        params.set("type", scope);
      }

      safeFetchJson<QuickSearchResponse>(`/api/search?${params.toString()}`, {
        signal: controller.signal,
        timeoutMs: 8_000,
        component: "HeaderSearchPanel.liveSearch",
        allowErrorPayload: true,
      })
        .then(({ ok, data }) => {
          if (!data || (!ok && !data.error)) {
            throw new Error("Search request failed");
          }

          if (data.suggestions?.length) {
            hasLoadedInitialRef.current = true;
            setCachedSuggestions(data.suggestions);
          }
          if (data.categories?.length) {
            setCachedCategories(data.categories);
          }

          if (data.error) {
            setResponse(null);
            setErrorMessageOverride(null);
            setErrorKey(data.error.messageKey);
          } else {
            // Store in bounded session cache to prevent duplicate requests
            if (responseCacheRef.current.size >= MAX_CACHE_ENTRIES) {
              const oldestKey = responseCacheRef.current.keys().next().value;
              if (oldestKey) {
                responseCacheRef.current.delete(oldestKey);
              }
            }
            responseCacheRef.current.set(cacheKey, data);
            setResponse(data);
            setErrorKey(null);
            setErrorMessageOverride(null);
          }
        })
        .catch((err: unknown) => {
          if (err instanceof DOMException && err.name === "AbortError") {
            return;
          }
          const classified = classifyClientError(err);
          setResponse(null);
          setErrorMessageOverride(
            resolveUserFacingErrorMessage(err, locale, {
              fallback: tSearch("states.searchFailedError"),
            }),
          );
          if (classified.kind === "network") {
            setErrorKey("networkError");
          } else if (classified.kind === "timeout") {
            setErrorKey("timeoutError");
          } else {
            setErrorKey("searchFailedError");
          }
        })
        .finally(() => {
          if (inFlightKeyRef.current === cacheKey) {
            inFlightKeyRef.current = null;
          }
          if (!controller.signal.aborted) {
            setIsSearching(false);
          }
        });
    }, SEARCH_DEBOUNCE_MS);

    return () => {
      window.clearTimeout(timer);
      controller.abort();
      if (inFlightKeyRef.current === cacheKey) {
        inFlightKeyRef.current = null;
      }
    };
  }, [
    isOpen,
    hasTypedQuery,
    trimmedQuery,
    normalizedTypedQuery,
    scope,
    retryCounter,
    locale,
    tSearch,
  ]);

  // Reset highlighted keyboard index when query or scope changes
  React.useEffect(() => {
    setActiveIndex(-1);
  }, [trimmedQuery, scope]);

  const displayedSuggestions = response?.suggestions?.length
    ? response.suggestions
    : cachedSuggestions;

  const displayedCategories = response?.categories?.length
    ? response.categories
    : cachedCategories;

  // Instant matching categories & specializations while typing (real data only)
  const instantMatchedCategories = React.useMemo<QuickSearchCategoryHit[]>(() => {
    if (!hasTypedQuery || !normalizedTypedQuery) return [];
    if (response?.matchedCategories?.length) {
      return response.matchedCategories;
    }
    return displayedCategories
      .filter((cat) => {
        const ar = normalizeForMatch(cat.nameAr);
        const en = normalizeForMatch(cat.nameEn);
        return (
          ar.includes(normalizedTypedQuery) ||
          en.includes(normalizedTypedQuery) ||
          normalizedTypedQuery.includes(ar) ||
          normalizedTypedQuery.includes(en)
        );
      })
      .slice(0, 4);
  }, [hasTypedQuery, normalizedTypedQuery, response, displayedCategories]);

  const instantMatchedSpecializations = React.useMemo<QuickSearchSuggestion[]>(() => {
    if (!hasTypedQuery || !normalizedTypedQuery) return [];
    return displayedSuggestions
      .filter((chip) => {
        const ar = normalizeForMatch(chip.labelAr);
        const en = normalizeForMatch(chip.labelEn);
        return (
          ar.includes(normalizedTypedQuery) ||
          en.includes(normalizedTypedQuery)
        );
      })
      .slice(0, 4);
  }, [hasTypedQuery, normalizedTypedQuery, displayedSuggestions]);

  const serviceHits = React.useMemo<QuickSearchServiceHit[]>(
    () => (scope === "providers" ? [] : (response?.services ?? [])),
    [scope, response],
  );
  const providerHits = React.useMemo<QuickSearchProviderHit[]>(
    () => (scope === "services" ? [] : (response?.providers ?? [])),
    [scope, response],
  );

  const fullSearchHref = React.useMemo(
    () => buildMarketplaceSearchHref({ query: trimmedQuery, scope }),
    [trimmedQuery, scope],
  );

  // Ordered keyboard-navigable items matching the rendered panel
  const navigableItems = React.useMemo<NavigableItem[]>(() => {
    if (hasTypedQuery && !errorKey) {
      const items: NavigableItem[] = [];

      for (const cat of instantMatchedCategories) {
        items.push({
          id: `navbar-search-matched-cat-${cat.id}`,
          href: buildMarketplaceSearchHref({ categorySlug: cat.slug, scope }),
          recentTerm: locale === "ar" ? cat.nameAr : cat.nameEn,
        });
      }

      for (const chip of instantMatchedSpecializations) {
        const chipLabel = locale === "ar" ? chip.labelAr : chip.labelEn;
        items.push({
          id: `navbar-search-matched-spec-${chip.id}`,
          href: buildMarketplaceSearchHref({
            query: chipLabel,
            scope,
            categorySlug: chip.categorySlug,
            subcategorySlug: chip.subcategorySlug,
          }),
          recentTerm: chipLabel,
        });
      }

      if (response) {
        for (const service of serviceHits) {
          items.push({
            id: `navbar-search-service-${service.id}`,
            href: `${ROUTES.services}/${service.id}`,
            recentTerm: trimmedQuery,
          });
        }
        for (const provider of providerHits) {
          items.push({
            id: `navbar-search-provider-${provider.id}`,
            href: `${ROUTES.providers}/${provider.slug}`,
            recentTerm: trimmedQuery,
          });
        }
        if (response.totalResultsCount > 0) {
          items.push({
            id: "navbar-search-view-all",
            href: fullSearchHref,
            recentTerm: trimmedQuery,
          });
        }
      }

      return items;
    }

    if (!hasTypedQuery) {
      const items: NavigableItem[] = [];

      for (let i = 0; i < recentSearches.length; i += 1) {
        const term = recentSearches[i];
        if (!term) continue;
        items.push({
          id: `navbar-search-recent-${i}`,
          href: buildMarketplaceSearchHref({ query: term, scope }),
          recentTerm: term,
        });
      }

      for (const chip of displayedSuggestions) {
        const label = locale === "ar" ? chip.labelAr : chip.labelEn;
        items.push({
          id: `navbar-search-suggestion-${chip.id}`,
          href: buildMarketplaceSearchHref({
            query: label,
            scope,
            categorySlug: chip.categorySlug,
            subcategorySlug: chip.subcategorySlug,
          }),
          recentTerm: label,
        });
      }

      for (const cat of displayedCategories) {
        items.push({
          id: `navbar-search-category-${cat.id}`,
          href: buildMarketplaceSearchHref({ categorySlug: cat.slug, scope }),
        });
      }

      return items;
    }

    return [];
  }, [
    hasTypedQuery,
    errorKey,
    instantMatchedCategories,
    instantMatchedSpecializations,
    response,
    serviceHits,
    providerHits,
    fullSearchHref,
    recentSearches,
    displayedSuggestions,
    displayedCategories,
    locale,
    scope,
    trimmedQuery,
  ]);

  const activeItemId =
    activeIndex >= 0 && activeIndex < navigableItems.length
      ? navigableItems[activeIndex]?.id
      : undefined;

  // Scroll keyboard-selected item smoothly into view
  React.useEffect(() => {
    if (!activeItemId || !panelBodyRef.current) {
      return;
    }
    const escapedId =
      typeof CSS !== "undefined" && typeof CSS.escape === "function"
        ? CSS.escape(activeItemId)
        : activeItemId.replace(/[^a-zA-Z0-9_-]/g, "\\$&");
    const activeNode = panelBodyRef.current.querySelector<HTMLElement>(
      `#${escapedId}`,
    );
    activeNode?.scrollIntoView({ block: "nearest" });
  }, [activeItemId]);

  const navigateAndClose = React.useCallback(
    (href: string, recentTerm?: string) => {
      if (recentTerm) {
        persistRecentSearch(recentTerm);
      }
      closePanel(false);
      router.push(href);
    },
    [closePanel, persistRecentSearch, router],
  );

  const handleSubmit = (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    if (trimmedQuery.length > MAX_QUICK_QUERY_LENGTH) {
      setErrorKey("invalidQueryError");
      return;
    }

    if (activeIndex >= 0 && activeIndex < navigableItems.length) {
      const selected = navigableItems[activeIndex];
      if (selected) {
        navigateAndClose(selected.href, selected.recentTerm);
        return;
      }
    }

    navigateAndClose(fullSearchHref, trimmedQuery || undefined);
  };

  const handleKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      closePanel(true);
      return;
    }

    if (event.key === "ArrowDown" && navigableItems.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev < navigableItems.length - 1 ? prev + 1 : 0,
      );
      return;
    }

    if (event.key === "ArrowUp" && navigableItems.length > 0) {
      event.preventDefault();
      setActiveIndex((prev) =>
        prev > 0 ? prev - 1 : navigableItems.length - 1,
      );
      return;
    }
  };

  const formatServicePrice = (service: QuickSearchServiceHit): string => {
    if (
      service.pricingModel === "custom_quote" ||
      service.priceAmount === null
    ) {
      return service.pricingModel === "custom_quote"
        ? tSearch("overlay.negotiablePrice")
        : tSearch("overlay.contactForPrice");
    }
    const formatted = new Intl.NumberFormat(
      locale === "ar" ? "ar-YE" : "en-US",
    ).format(service.priceAmount);
    const currency =
      service.currencyCode === "YER"
        ? tCommon("currencyYer")
        : service.currencyCode;
    return `${formatted} ${currency}`;
  };

  const backdropTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { duration: MOTION_DURATION.fast, ease: MOTION_EASING.standard };

  const barTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { duration: MOTION_DURATION.standard, ease: MOTION_EASING.cinematic };

  const dropdownTransition = prefersReducedMotion
    ? { duration: 0.01 }
    : { duration: 0.2, ease: MOTION_EASING.cinematic };

  const hasInstantCategoryOrSpecMatches =
    instantMatchedCategories.length > 0 ||
    instantMatchedSpecializations.length > 0;

  return (
    <>
      {/* Subtle Below-Navbar Backdrop for Clean Outside-Click Dismissal */}
      {isClient
        ? createPortal(
            <AnimatePresence>
              {isOpen ? (
                <motion.div
                  key="navbar-search-backdrop"
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  exit={{ opacity: 0 }}
                  transition={backdropTransition}
                  onClick={() => closePanel(true)}
                  aria-hidden="true"
                  className="fixed inset-x-0 top-16 bottom-0 z-30 bg-overlay/35 backdrop-blur-[1.5px]"
                />
              ) : null}
            </AnimatePresence>,
            document.body,
          )
        : null}

      {/* Navbar-Anchored Expanding Search Bar & Connected Smart Panel */}
      <AnimatePresence>
        {isOpen ? (
          <motion.div
            key="navbar-search-shell"
            ref={searchShellRef}
            onKeyDown={handleKeyDown}
            dir={isRtl ? "rtl" : "ltr"}
            initial={{ opacity: 1 }}
            animate={{ opacity: 1 }}
            exit={{
              opacity: 0,
              transition: { duration: prefersReducedMotion ? 0.01 : 0.18 },
            }}
            className="absolute inset-y-0 inset-x-0 md:inset-x-auto md:end-0 z-50 flex w-full md:w-[min(460px,calc(100vw-13rem))] lg:w-[min(440px,calc(100vw-29rem))] xl:w-[min(540px,calc(100vw-34rem))] items-center justify-end"
          >
            {/* Expanding Emerald Search Input Bar (expands smoothly from icon edge) */}
            <motion.form
              role="search"
              aria-label={tSearch("overlay.dialogLabel")}
              onSubmit={handleSubmit}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, width: 44, scale: 0.97 }
              }
              animate={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, width: "100%", scale: 1 }
              }
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, width: 44, scale: 0.97 }
              }
              transition={barTransition}
              style={{
                transformOrigin: isRtl ? "left center" : "right center",
              }}
              className="flex h-11 w-full items-center gap-1.5 overflow-hidden rounded-2xl border border-brand/55 bg-card/98 ps-3 pe-1.5 shadow-[var(--glow-turquoise-sm)] backdrop-blur-xl transition-shadow focus-within:border-brand/80 focus-within:shadow-[var(--glow-turquoise-md)]"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none flex shrink-0 items-center text-brand"
              >
                {isSearching ? (
                  <Loader2 className="size-4 animate-spin motion-reduce:animate-none" />
                ) : (
                  <Search className="size-4" />
                )}
              </span>

              <input
                ref={inputRef}
                type="search"
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  if (showCategoryTree) {
                    setShowCategoryTree(false);
                  }
                }}
                placeholder={tSearch("inputPlaceholder")}
                aria-label={tSearch("inputAriaLabel")}
                aria-invalid={errorKey === "invalidQueryError"}
                aria-controls="navbar-search-results"
                aria-activedescendant={activeItemId}
                aria-autocomplete="list"
                autoComplete="off"
                className="h-full min-w-0 flex-1 bg-transparent px-1.5 text-sm text-foreground placeholder:text-muted-foreground focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />

              {query.length > 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setQuery("");
                    setResponse(null);
                    setErrorKey(null);
                    inputRef.current?.focus();
                  }}
                  aria-label={tSearch("clearButtonLabel")}
                  className="inline-flex size-7 shrink-0 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring cursor-pointer"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              ) : null}

              <Button
                type="submit"
                variant="brand"
                size="sm"
                className="hidden sm:inline-flex h-8 shrink-0 gap-1 rounded-xl px-3 text-xs"
              >
                <span>{tSearch("submitButton")}</span>
                <ArrowRight
                  className="size-3.5 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                  aria-hidden="true"
                />
              </Button>

              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                onClick={() => closePanel(true)}
                aria-label={tSearch("overlay.closeLabel")}
                className="size-8 shrink-0 rounded-xl text-muted-foreground hover:text-foreground"
              >
                <X className="size-4" aria-hidden="true" />
              </Button>
            </motion.form>

            {/* Navbar-Connected Smart Suggestions & Live Results Dropdown */}
            <motion.div
              id="navbar-search-panel"
              role="region"
              aria-label={tSearch("overlay.dialogLabel")}
              initial={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -8, scale: 0.985 }
              }
              animate={
                prefersReducedMotion
                  ? { opacity: 1 }
                  : { opacity: 1, y: 0, scale: 1 }
              }
              exit={
                prefersReducedMotion
                  ? { opacity: 0 }
                  : { opacity: 0, y: -6, scale: 0.985 }
              }
              transition={dropdownTransition}
              style={{
                transformOrigin: isRtl ? "top left" : "top right",
              }}
              className="absolute inset-x-0 top-[calc(100%+0.5rem)] z-50 flex max-h-[calc(100dvh-5.25rem)] md:max-h-[min(74vh,560px)] flex-col overflow-hidden rounded-2xl border border-brand/25 bg-card/98 text-card-foreground shadow-2xl backdrop-blur-xl"
            >
              {/* Luminous emerald top hairline */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/65 to-transparent"
              />

              {/* Scope Tabs, Category Menu Trigger & Full Advanced Search Link */}
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border/75 bg-emerald-card-gradient px-3.5 py-2">
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowCategoryTree((prev) => {
                        const next = !prev;
                        if (next && !expandedCatSlug && displayedCategories[0]) {
                          setExpandedCatSlug(displayedCategories[0].slug);
                        }
                        return next;
                      });
                    }}
                    aria-expanded={showCategoryTree}
                    aria-label={tSearch("categoryMenu.triggerAriaLabel")}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1 text-xs font-semibold transition-colors cursor-pointer focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                      showCategoryTree
                        ? "border-brand bg-brand text-brand-foreground shadow-2xs"
                        : "border-brand/35 bg-brand-subtle/80 text-brand-text hover:border-brand/60 hover:bg-brand-subtle",
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        "dalilak-hex-badge flex size-4.5 shrink-0 items-center justify-center",
                        showCategoryTree
                          ? "bg-brand-foreground/20 text-brand-foreground"
                          : "bg-brand text-brand-foreground",
                      )}
                    >
                      <Menu className="size-2.5" />
                    </span>
                    <span>{tSearch("categoryMenu.triggerLabel")}</span>
                    <ChevronDown
                      aria-hidden="true"
                      className={cn(
                        "size-3 transition-transform duration-150 motion-reduce:transform-none",
                        showCategoryTree && "rotate-180",
                      )}
                    />
                  </button>

                  <div
                    role="tablist"
                    aria-label={tSearch("overlay.scopeLabel")}
                    className="inline-flex items-center gap-0.5 rounded-xl border border-border/80 bg-surface/80 p-0.5"
                  >
                    {SCOPE_OPTIONS.map((opt) => {
                      const Icon = opt.icon;
                      const isSelected = scope === opt.value;
                      return (
                        <button
                          key={opt.value}
                          type="button"
                          role="tab"
                          aria-selected={isSelected}
                          onClick={() => {
                            setShowCategoryTree(false);
                            setScope(opt.value);
                          }}
                          className={cn(
                            "inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                            isSelected
                              ? "bg-brand text-brand-foreground shadow-2xs"
                              : "text-muted-foreground hover:bg-card/70 hover:text-foreground",
                          )}
                        >
                          <Icon className="size-3.5 shrink-0" aria-hidden="true" />
                          <span>{tSearch(`overlay.${opt.labelKey}`)}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <Link
                  href={fullSearchHref}
                  onClick={() => closePanel(false)}
                  className="inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium text-brand-text transition-colors hover:bg-brand-subtle focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring"
                >
                  <SlidersHorizontal
                    className="size-3.5 shrink-0"
                    aria-hidden="true"
                  />
                  <span>{tSearch("overlay.advancedSearchLink")}</span>
                </Link>
              </div>

              {/* Scrollable Suggestions, Category Tree & Results Body */}
              <div
                ref={panelBodyRef}
                id="navbar-search-results"
                data-lenis-prevent=""
                className="flex-1 overflow-y-auto overscroll-contain p-3.5 space-y-4"
              >
                {showCategoryTree ? (
                  /* Structured Parent Categories & Grouped Subcategories View */
                  <div className="space-y-2.5 dalilak-dropdown-enter">
                    <div className="flex items-center justify-between gap-2 px-0.5">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold text-foreground">
                        <span
                          aria-hidden="true"
                          className="dalilak-hex-badge flex size-5 items-center justify-center bg-brand-subtle text-brand"
                        >
                          <Layers className="size-3" />
                        </span>
                        <span>{tSearch("categoryMenu.panelTitle")}</span>
                      </span>
                      <Link
                        href={buildMarketplaceSearchHref({ scope })}
                        onClick={() => closePanel(false)}
                        className="text-[11px] font-semibold text-brand-text hover:underline"
                      >
                        {tSearch("categoryMenu.allCategories")}
                      </Link>
                    </div>

                    {isLoadingSuggestions && displayedCategories.length === 0 ? (
                      <div className="space-y-2">
                        {[0, 1, 2, 3].map((idx) => (
                          <Skeleton key={idx} className="h-11 rounded-xl" />
                        ))}
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        {displayedCategories.map((cat) => {
                          const catLabel =
                            locale === "ar" ? cat.nameAr : cat.nameEn;
                          const subs = cat.subcategories ?? [];
                          const isExpanded = expandedCatSlug === cat.slug;

                          return (
                            <div
                              key={cat.id}
                              className={cn(
                                "overflow-hidden rounded-xl border transition-colors",
                                isExpanded
                                  ? "border-brand/45 bg-surface/55"
                                  : "border-border/75 bg-surface/35",
                              )}
                            >
                              <div className="flex items-center justify-between gap-2 px-2.5 py-2">
                                <button
                                  type="button"
                                  onClick={() =>
                                    setExpandedCatSlug(
                                      isExpanded ? null : cat.slug,
                                    )
                                  }
                                  aria-expanded={isExpanded}
                                  className="flex min-w-0 flex-1 items-center gap-2.5 text-start cursor-pointer"
                                >
                                  <span
                                    aria-hidden="true"
                                    className={cn(
                                      "dalilak-hex-badge flex size-7 shrink-0 items-center justify-center transition-colors",
                                      isExpanded
                                        ? "bg-brand text-brand-foreground"
                                        : "bg-brand-subtle text-brand",
                                    )}
                                  >
                                    <CategoryIcon
                                      iconName={cat.iconName}
                                      className="size-3.5"
                                    />
                                  </span>
                                  <span className="truncate text-xs font-semibold text-foreground">
                                    {catLabel}
                                  </span>
                                  {subs.length > 0 ? (
                                    <span
                                      dir="ltr"
                                      className="font-numeric shrink-0 rounded-md bg-card px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground border border-border/60"
                                    >
                                      {subs.length}
                                    </span>
                                  ) : null}
                                </button>

                                <div className="flex shrink-0 items-center gap-1">
                                  <Link
                                    href={buildMarketplaceSearchHref({
                                      categorySlug: cat.slug,
                                      scope,
                                    })}
                                    onClick={() => closePanel(false)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-brand/30 bg-brand-subtle/75 px-2 py-1 text-[11px] font-semibold text-brand-text transition-colors hover:border-brand/60 hover:bg-brand-subtle"
                                  >
                                    <span>{tSearch("overlay.scopeAll")}</span>
                                    <ArrowRight
                                      className="size-3 rtl:rotate-180"
                                      aria-hidden="true"
                                    />
                                  </Link>

                                  {subs.length > 0 ? (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setExpandedCatSlug(
                                          isExpanded ? null : cat.slug,
                                        )
                                      }
                                      aria-label={catLabel}
                                      aria-expanded={isExpanded}
                                      className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground hover:bg-card hover:text-foreground cursor-pointer"
                                    >
                                      <ChevronDown
                                        aria-hidden="true"
                                        className={cn(
                                          "size-3.5 transition-transform duration-150 motion-reduce:transform-none",
                                          isExpanded && "rotate-180 text-brand",
                                        )}
                                      />
                                    </button>
                                  ) : null}
                                </div>
                              </div>

                              {isExpanded && subs.length > 0 ? (
                                <div className="border-t border-border/60 bg-card/75 px-3 py-2.5">
                                  <div className="flex flex-wrap gap-1.5">
                                    {subs.map((sub) => {
                                      const subLabel =
                                        locale === "ar"
                                          ? sub.nameAr
                                          : sub.nameEn;
                                      return (
                                        <Link
                                          key={sub.id}
                                          href={buildMarketplaceSearchHref({
                                            categorySlug: cat.slug,
                                            subcategorySlug: sub.slug,
                                            scope,
                                          })}
                                          onClick={() => closePanel(false)}
                                          className="inline-flex items-center gap-1.5 rounded-lg border border-border/80 bg-surface/65 px-2.5 py-1.5 text-xs font-medium text-foreground transition-colors hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text"
                                        >
                                          <span
                                            aria-hidden="true"
                                            className="dalilak-hex-badge size-1.5 shrink-0 bg-brand/65"
                                          />
                                          <span>{subLabel}</span>
                                        </Link>
                                      );
                                    })}
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : errorKey ? (
                  /* Validation, Network, or Search Error State */
                  <div
                    role="alert"
                    data-search-error-kind={errorKey}
                    className="flex flex-col items-center gap-3 rounded-xl border border-brand/25 bg-surface/85 p-5 text-center"
                  >
                    <div className="flex size-10 items-center justify-center rounded-xl border border-brand/25 bg-brand-subtle/80 text-brand-text">
                      <AlertCircle className="size-5" aria-hidden="true" />
                    </div>
                    <div className="space-y-1">
                      <p className="text-sm font-semibold text-foreground">
                        {tSearch("states.errorTitle")}
                      </p>
                      <p className="max-w-sm text-xs leading-relaxed text-muted-foreground">
                        {errorMessageOverride ??
                          tSearch(
                            `states.${errorKey === "invalidQueryError" ? "invalidQueryError" : "searchFailedError"}`,
                          )}
                      </p>
                    </div>
                    {errorKey !== "invalidQueryError" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        isLoading={isSearching}
                        disabled={isSearching}
                        onClick={() => setRetryCounter((n) => n + 1)}
                        className="gap-1.5"
                      >
                        {!isSearching && (
                          <RotateCcw className="size-3.5" aria-hidden="true" />
                        )}
                        <span>{tSearch("states.retryButton")}</span>
                      </Button>
                    ) : null}
                  </div>
                ) : hasTypedQuery ? (
                  /* Active Query: Instant Category/Spec Matches + Live Search Results */
                  <div className="space-y-4">
                    {/* Instant matching real categories & specializations */}
                    {hasInstantCategoryOrSpecMatches ? (
                      <div className="space-y-2">
                        <span className="inline-flex items-center gap-1.5 px-1 text-xs font-semibold text-muted-foreground">
                          <Layers
                            className="size-3.5 text-brand"
                            aria-hidden="true"
                          />
                          <span>
                            {tSearch("overlay.matchingCategoriesTitle")}
                          </span>
                        </span>

                        <div className="flex flex-wrap gap-1.5">
                          {instantMatchedCategories.map((cat) => {
                            const itemId = `navbar-search-matched-cat-${cat.id}`;
                            const isHighlighted = activeItemId === itemId;
                            const label = locale === "ar" ? cat.nameAr : cat.nameEn;

                            return (
                              <Link
                                key={cat.id}
                                id={itemId}
                                href={buildMarketplaceSearchHref({
                                  categorySlug: cat.slug,
                                  scope,
                                })}
                                onClick={() => {
                                  persistRecentSearch(label);
                                  closePanel(false);
                                }}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                  isHighlighted
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-brand/30 bg-brand-subtle/70 text-brand-text hover:border-brand/55 hover:bg-brand-subtle",
                                )}
                              >
                                <CategoryIcon
                                  iconName={cat.iconName}
                                  className="size-3.5 shrink-0"
                                />
                                <span>{label}</span>
                              </Link>
                            );
                          })}

                          {instantMatchedSpecializations.map((chip) => {
                            const itemId = `navbar-search-matched-spec-${chip.id}`;
                            const isHighlighted = activeItemId === itemId;
                            const label =
                              locale === "ar" ? chip.labelAr : chip.labelEn;

                            return (
                              <Link
                                key={chip.id}
                                id={itemId}
                                href={buildMarketplaceSearchHref({
                                  query: label,
                                  scope,
                                  categorySlug: chip.categorySlug,
                                  subcategorySlug: chip.subcategorySlug,
                                })}
                                onClick={() => {
                                  persistRecentSearch(label);
                                  closePanel(false);
                                }}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                  isHighlighted
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-border/80 bg-surface/75 text-foreground hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text",
                                )}
                              >
                                <Sparkles
                                  className="size-3 shrink-0 text-brand"
                                  aria-hidden="true"
                                />
                                <span>{label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* Live Backend Loading / Empty / Ranked Results */}
                    {isSearching && !response ? (
                      <div className="space-y-2.5" aria-busy="true">
                        <p className="text-xs font-medium text-muted-foreground">
                          {tSearch("states.loadingTitle")}
                        </p>
                        {[0, 1, 2].map((idx) => (
                          <div
                            key={idx}
                            className="flex items-center gap-3 rounded-xl border border-border/60 bg-surface/40 p-3"
                          >
                            <Skeleton className="size-9 rounded-lg shrink-0" />
                            <div className="flex-1 space-y-1.5">
                              <Skeleton className="h-3.5 w-2/3" />
                              <Skeleton className="h-3 w-1/2" />
                            </div>
                          </div>
                        ))}
                      </div>
                    ) : response && response.totalResultsCount === 0 ? (
                      <div className="flex flex-col items-center gap-3 rounded-xl border border-dashed border-border bg-surface/35 p-5 text-center">
                        <div className="flex size-10 items-center justify-center rounded-full bg-brand-subtle text-brand">
                          <Search className="size-4.5" aria-hidden="true" />
                        </div>
                        <div className="space-y-1">
                          <p className="text-sm font-semibold text-foreground">
                            {tSearch("states.noResultsTitle")}
                          </p>
                          <p className="text-xs text-muted-foreground max-w-sm leading-relaxed">
                            {tSearch("states.noResultsDesc", {
                              query: trimmedQuery,
                            })}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center justify-center gap-2 pt-0.5">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => {
                              setQuery("");
                              setResponse(null);
                              inputRef.current?.focus();
                            }}
                          >
                            {tSearch("resetAllButton")}
                          </Button>
                          <Button asChild variant="brand" size="sm">
                            <Link
                              href={fullSearchHref}
                              onClick={() => {
                                persistRecentSearch(trimmedQuery);
                                closePanel(false);
                              }}
                            >
                              {tSearch("overlay.advancedSearchLink")}
                            </Link>
                          </Button>
                        </div>
                      </div>
                    ) : response ? (
                      <div
                        className={cn(
                          "space-y-4 transition-opacity duration-150",
                          isSearching && "opacity-70",
                        )}
                      >
                        {serviceHits.length > 0 ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between px-1">
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                                <Briefcase
                                  className="size-3.5 text-brand"
                                  aria-hidden="true"
                                />
                                <span>{tSearch("sections.servicesTitle")}</span>
                              </span>
                              <span className="font-numeric text-[11px] text-muted-foreground">
                                {response.totalServicesCount}
                              </span>
                            </div>

                            <div
                              className="space-y-1.5"
                              role="listbox"
                              aria-label={tSearch("sections.servicesTitle")}
                            >
                              {serviceHits.map((service) => {
                                const itemId = `navbar-search-service-${service.id}`;
                                const isHighlighted = activeItemId === itemId;
                                const title =
                                  locale === "ar"
                                    ? service.titleAr
                                    : service.titleEn || service.titleAr;
                                const categoryLabel =
                                  locale === "ar"
                                    ? service.categoryNameAr
                                    : service.categoryNameEn ||
                                      service.categoryNameAr;

                                return (
                                  <Link
                                    key={service.id}
                                    id={itemId}
                                    role="option"
                                    aria-selected={isHighlighted}
                                    href={`${ROUTES.services}/${service.id}`}
                                    onClick={() => {
                                      persistRecentSearch(trimmedQuery);
                                      closePanel(false);
                                    }}
                                    className={cn(
                                      "group flex items-center justify-between gap-3 rounded-xl border p-2.5 transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                      isHighlighted
                                        ? "border-brand/55 bg-brand-subtle/75"
                                        : "border-border/60 bg-surface/40 hover:border-brand/40 hover:bg-surface/85",
                                    )}
                                  >
                                    <div className="min-w-0 flex-1 space-y-0.5">
                                      <p className="truncate text-sm font-semibold text-foreground group-hover:text-brand-text">
                                        {title}
                                      </p>
                                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
                                        <span className="truncate max-w-[150px]">
                                          {service.providerName}
                                        </span>
                                        {categoryLabel ? (
                                          <Badge
                                            variant="secondary"
                                            className="px-1.5 py-0 text-[10px] font-normal"
                                          >
                                            {categoryLabel}
                                          </Badge>
                                        ) : null}
                                        {service.city ? (
                                          <span className="inline-flex items-center gap-1">
                                            <MapPin
                                              className="size-3 text-brand shrink-0"
                                              aria-hidden="true"
                                            />
                                            <span>{service.city}</span>
                                          </span>
                                        ) : null}
                                      </div>
                                    </div>

                                    <div className="flex items-center gap-2 shrink-0">
                                      <span className="font-numeric text-xs font-semibold text-brand-text">
                                        {formatServicePrice(service)}
                                      </span>
                                      <ArrowRight
                                        className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none"
                                        aria-hidden="true"
                                      />
                                    </div>
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {providerHits.length > 0 ? (
                          <div className="space-y-2">
                            <div className="flex items-center justify-between px-1">
                              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                                <Users
                                  className="size-3.5 text-brand"
                                  aria-hidden="true"
                                />
                                <span>{tSearch("sections.providersTitle")}</span>
                              </span>
                              <span className="font-numeric text-[11px] text-muted-foreground">
                                {response.totalProvidersCount}
                              </span>
                            </div>

                            <div
                              className="space-y-1.5"
                              role="listbox"
                              aria-label={tSearch("sections.providersTitle")}
                            >
                              {providerHits.map((provider) => {
                                const itemId = `navbar-search-provider-${provider.id}`;
                                const isHighlighted = activeItemId === itemId;
                                const subtitle =
                                  provider.primarySpecialization ||
                                  (locale === "ar"
                                    ? provider.headlineAr || provider.headlineEn
                                    : provider.headlineEn || provider.headlineAr);

                                return (
                                  <Link
                                    key={provider.id}
                                    id={itemId}
                                    role="option"
                                    aria-selected={isHighlighted}
                                    href={`${ROUTES.providers}/${provider.slug}`}
                                    onClick={() => {
                                      persistRecentSearch(trimmedQuery);
                                      closePanel(false);
                                    }}
                                    className={cn(
                                      "group flex items-center justify-between gap-3 rounded-xl border p-2.5 transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                      isHighlighted
                                        ? "border-brand/55 bg-brand-subtle/75"
                                        : "border-border/60 bg-surface/40 hover:border-brand/40 hover:bg-surface/85",
                                    )}
                                  >
                                    <div className="flex min-w-0 flex-1 items-center gap-2.5">
                                      <Avatar
                                        size="sm"
                                        className="shrink-0 ring-1 ring-border"
                                      >
                                        {provider.avatarUrl ? (
                                          <AvatarImage
                                            src={provider.avatarUrl}
                                            alt={provider.displayName}
                                          />
                                        ) : null}
                                        <AvatarFallback className="text-xs font-semibold">
                                          {getInitials(provider.displayName)}
                                        </AvatarFallback>
                                      </Avatar>

                                      <div className="min-w-0 flex-1 space-y-0.5">
                                        <div className="flex items-center gap-1.5">
                                          <p className="truncate text-sm font-semibold text-foreground group-hover:text-brand-text">
                                            {provider.displayName}
                                          </p>
                                          {provider.isVerified ? (
                                            <CheckCircle2
                                              className="size-3.5 shrink-0 text-brand"
                                              aria-label={tCommon("verified")}
                                            />
                                          ) : null}
                                        </div>
                                        <div className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
                                          {subtitle ? (
                                            <span className="truncate max-w-[200px]">
                                              {subtitle}
                                            </span>
                                          ) : null}
                                          {provider.city ? (
                                            <span className="inline-flex items-center gap-1">
                                              <MapPin
                                                className="size-3 text-brand shrink-0"
                                                aria-hidden="true"
                                              />
                                              <span>{provider.city}</span>
                                            </span>
                                          ) : null}
                                        </div>
                                      </div>
                                    </div>

                                    <ArrowRight
                                      className="size-3.5 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none"
                                      aria-hidden="true"
                                    />
                                  </Link>
                                );
                              })}
                            </div>
                          </div>
                        ) : null}

                        {/* View All Matching Results CTA */}
                        <Link
                          id="navbar-search-view-all"
                          href={fullSearchHref}
                          onClick={() => {
                            persistRecentSearch(trimmedQuery);
                            closePanel(false);
                          }}
                          className={cn(
                            "flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs font-semibold transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                            activeItemId === "navbar-search-view-all"
                              ? "border-brand bg-brand text-brand-foreground"
                              : "border-brand/35 bg-brand-subtle/75 text-brand-text hover:border-brand/60 hover:bg-brand-subtle",
                          )}
                        >
                          <span>
                            {tSearch("overlay.viewAllResults", {
                              count: response.totalResultsCount,
                            })}
                          </span>
                          <ArrowRight
                            className="size-3.5 rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </Link>
                      </div>
                    ) : (
                      /* Direct submit prompt while debounce is ticking */
                      <Link
                        href={fullSearchHref}
                        onClick={() => {
                          persistRecentSearch(trimmedQuery);
                          closePanel(false);
                        }}
                        className="flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/40 px-3.5 py-2.5 text-xs font-medium text-foreground transition-colors hover:border-brand/45 hover:bg-surface"
                      >
                        <span>
                          {tSearch("overlay.searchForQuery", {
                            query: trimmedQuery,
                          })}
                        </span>
                        <ArrowRight
                          className="size-3.5 rtl:rotate-180"
                          aria-hidden="true"
                        />
                      </Link>
                    )}
                  </div>
                ) : (
                  /* Empty Query State: Recent Searches + Popular Specializations + Service Categories + Quick Access */
                  <div className="space-y-4">
                    {/* 1. Local Recent Searches (only shown when user has prior searches) */}
                    {recentSearches.length > 0 ? (
                      <div className="space-y-2">
                        <div className="flex items-center justify-between px-0.5">
                          <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground">
                            <Clock
                              className="size-3.5 text-brand"
                              aria-hidden="true"
                            />
                            <span>{tSearch("overlay.recentSearchesTitle")}</span>
                          </span>
                          <button
                            type="button"
                            onClick={clearRecentSearches}
                            className="text-[11px] font-medium text-muted-foreground transition-colors hover:text-brand-text focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring rounded cursor-pointer"
                          >
                            {tSearch("overlay.clearRecentSearches")}
                          </button>
                        </div>

                        <div className="flex flex-wrap gap-1.5">
                          {recentSearches.map((term, idx) => {
                            const itemId = `navbar-search-recent-${idx}`;
                            const isHighlighted = activeItemId === itemId;
                            return (
                              <div
                                key={term}
                                className={cn(
                                  "inline-flex items-center overflow-hidden rounded-full border text-xs transition-colors",
                                  isHighlighted
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-border/80 bg-surface/70 text-foreground hover:border-brand/45",
                                )}
                              >
                                <Link
                                  id={itemId}
                                  href={buildMarketplaceSearchHref({
                                    query: term,
                                    scope,
                                  })}
                                  onClick={() => {
                                    persistRecentSearch(term);
                                    closePanel(false);
                                  }}
                                  className="inline-flex items-center gap-1.5 ps-3 pe-1.5 py-1 font-medium focus-visible:outline-none"
                                >
                                  <Clock
                                    className="size-3 opacity-70 shrink-0"
                                    aria-hidden="true"
                                  />
                                  <span className="max-w-[160px] truncate">
                                    {term}
                                  </span>
                                </Link>
                                <button
                                  type="button"
                                  onClick={() => removeRecentSearch(term)}
                                  aria-label={tSearch(
                                    "overlay.removeRecentSearch",
                                    { query: term },
                                  )}
                                  className="inline-flex size-6 items-center justify-center text-muted-foreground transition-colors hover:bg-card/60 hover:text-foreground focus-visible:outline-none cursor-pointer"
                                >
                                  <X className="size-3" aria-hidden="true" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* 2. Real Popular Specializations */}
                    <div className="space-y-2">
                      <span className="inline-flex items-center gap-1.5 px-0.5 text-xs font-semibold text-muted-foreground">
                        <Sparkles
                          className="size-3.5 text-brand"
                          aria-hidden="true"
                        />
                        <span>{tSearch("popularSearchesLabel")}</span>
                      </span>

                      {isLoadingSuggestions &&
                      displayedSuggestions.length === 0 ? (
                        <div className="flex flex-wrap gap-1.5">
                          {[0, 1, 2, 3, 4].map((idx) => (
                            <Skeleton
                              key={idx}
                              className="h-7 w-24 rounded-full"
                            />
                          ))}
                        </div>
                      ) : displayedSuggestions.length > 0 ? (
                        <div
                          className="flex flex-wrap gap-1.5"
                          role="listbox"
                          aria-label={tSearch("popularSearchesLabel")}
                        >
                          {displayedSuggestions.map((chip) => {
                            const itemId = `navbar-search-suggestion-${chip.id}`;
                            const isHighlighted = activeItemId === itemId;
                            const label =
                              locale === "ar" ? chip.labelAr : chip.labelEn;
                            const chipHref = buildMarketplaceSearchHref({
                              query: label,
                              scope,
                              categorySlug: chip.categorySlug,
                              subcategorySlug: chip.subcategorySlug,
                            });

                            return (
                              <Link
                                key={chip.id}
                                id={itemId}
                                role="option"
                                aria-selected={isHighlighted}
                                href={chipHref}
                                onClick={() => {
                                  persistRecentSearch(label);
                                  closePanel(false);
                                }}
                                className={cn(
                                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                  isHighlighted
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-border/80 bg-surface/75 text-foreground hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text",
                                )}
                              >
                                <span>{label}</span>
                              </Link>
                            );
                          })}
                        </div>
                      ) : (
                        <p className="text-xs text-muted-foreground">
                          {tSearch("states.emptyQueryDesc")}
                        </p>
                      )}
                    </div>

                    {/* 3. Real Active Service Categories */}
                    {isLoadingSuggestions && displayedCategories.length === 0 ? (
                      <div className="space-y-2 border-t border-border/60 pt-3.5">
                        <Skeleton className="h-3.5 w-28" />
                        <div className="grid grid-cols-2 gap-2">
                          {[0, 1, 2, 3].map((idx) => (
                            <Skeleton
                              key={idx}
                              className="h-10 rounded-xl"
                            />
                          ))}
                        </div>
                      </div>
                    ) : displayedCategories.length > 0 ? (
                      <div className="space-y-2 border-t border-border/60 pt-3.5">
                        <span className="inline-flex items-center gap-1.5 px-0.5 text-xs font-semibold text-muted-foreground">
                          <Layers
                            className="size-3.5 text-brand"
                            aria-hidden="true"
                          />
                          <span>{tSearch("overlay.categoriesTitle")}</span>
                        </span>

                        <div
                          className="grid grid-cols-1 gap-1.5 sm:grid-cols-2"
                          role="listbox"
                          aria-label={tSearch("overlay.categoriesTitle")}
                        >
                          {displayedCategories.map((cat) => {
                            const itemId = `navbar-search-category-${cat.id}`;
                            const isHighlighted = activeItemId === itemId;
                            const label = locale === "ar" ? cat.nameAr : cat.nameEn;

                            return (
                              <Link
                                key={cat.id}
                                id={itemId}
                                role="option"
                                aria-selected={isHighlighted}
                                href={buildMarketplaceSearchHref({
                                  categorySlug: cat.slug,
                                  scope,
                                })}
                                onClick={() => closePanel(false)}
                                className={cn(
                                  "group flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-medium transition-colors focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-ring",
                                  isHighlighted
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-border/70 bg-surface/45 text-foreground hover:border-brand/45 hover:bg-surface/90",
                                )}
                              >
                                <span className="flex min-w-0 items-center gap-2">
                                  <span
                                    className={cn(
                                      "dalilak-hex-badge flex size-6.5 shrink-0 items-center justify-center",
                                      isHighlighted
                                        ? "bg-brand-foreground/15 text-brand-foreground"
                                        : "bg-brand-subtle text-brand",
                                    )}
                                  >
                                    <CategoryIcon
                                      iconName={cat.iconName}
                                      className="size-3.5"
                                    />
                                  </span>
                                  <span className="truncate">{label}</span>
                                </span>
                                <ArrowRight
                                  className={cn(
                                    "size-3.5 shrink-0 transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none",
                                    isHighlighted
                                      ? "text-brand-foreground"
                                      : "text-muted-foreground",
                                  )}
                                  aria-hidden="true"
                                />
                              </Link>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}

                    {/* 4. Quick Access Links */}
                    <div className="space-y-2 border-t border-border/60 pt-3.5">
                      <span className="block px-0.5 text-xs font-semibold text-muted-foreground">
                        {tSearch("overlay.quickLinksTitle")}
                      </span>
                      <div className="grid gap-1.5 sm:grid-cols-2">
                        <Link
                          href={ROUTES.services}
                          onClick={() => closePanel(false)}
                          className="group flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/40 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-brand/45 hover:bg-surface"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Briefcase
                              className="size-3.5 text-brand"
                              aria-hidden="true"
                            />
                            <span>{tSearch("states.browseServicesCta")}</span>
                          </span>
                          <ArrowRight
                            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none"
                            aria-hidden="true"
                          />
                        </Link>
                        <Link
                          href={ROUTES.providers}
                          onClick={() => closePanel(false)}
                          className="group flex items-center justify-between gap-2 rounded-xl border border-border/70 bg-surface/40 px-3 py-2 text-xs font-medium text-foreground transition-colors hover:border-brand/45 hover:bg-surface"
                        >
                          <span className="inline-flex items-center gap-2">
                            <Users
                              className="size-3.5 text-brand"
                              aria-hidden="true"
                            />
                            <span>{tSearch("states.browseProvidersCta")}</span>
                          </span>
                          <ArrowRight
                            className="size-3.5 text-muted-foreground transition-transform group-hover:translate-x-0.5 rtl:rotate-180 rtl:group-hover:-translate-x-0.5 motion-reduce:transform-none"
                            aria-hidden="true"
                          />
                        </Link>
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Desktop Keyboard Navigation Footer */}
              <div className="hidden sm:flex items-center justify-between gap-4 border-t border-border/70 bg-surface/55 px-3.5 py-2 text-[11px] text-muted-foreground">
                <div className="flex items-center gap-3">
                  <span className="inline-flex items-center gap-1">
                    <kbd
                      dir="ltr"
                      className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      ↑↓
                    </kbd>
                    <span>{tSearch("overlay.keyboardHintNavigate")}</span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <kbd
                      dir="ltr"
                      className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px]"
                    >
                      Enter
                    </kbd>
                    <span>{tSearch("overlay.keyboardHintSelect")}</span>
                  </span>
                </div>
                <span className="inline-flex items-center gap-1">
                  <kbd
                    dir="ltr"
                    className="rounded border border-border bg-card px-1.5 py-0.5 font-mono text-[10px]"
                  >
                    Esc
                  </kbd>
                  <span>{tSearch("overlay.keyboardHintClose")}</span>
                </span>
              </div>
            </motion.div>
          </motion.div>
        ) : null}
      </AnimatePresence>
    </>
  );
}
