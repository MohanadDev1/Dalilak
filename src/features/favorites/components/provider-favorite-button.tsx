"use client";

import * as React from "react";
import { Heart, Loader2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/button";
import { usePathname, useRouter } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  addProviderFavoriteAction,
  removeProviderFavoriteAction,
} from "../actions";
import { buildFavoriteLoginRedirectHref } from "../schemas";

export interface ProviderFavoriteButtonProps {
  providerId: string;
  providerName: string;
  initialIsFavorited?: boolean;
  isAuthenticated?: boolean;
  currentUserId?: string | null;
  isOwnProfile?: boolean;
  locale: Locale;
  variant?: "icon" | "button";
  className?: string;
  onFavoriteChange?: (providerId: string, isFavorited: boolean) => void;
}

/**
 * Reusable Provider Favorite Heart Button (WP-03).
 *
 * Security & UX guarantees:
 * - Never shown for the user's own provider profile.
 * - Guests are redirected cleanly to `/login?reason=favorite_provider&next=<safePath>`
 *   with strict Open-Redirect protection (no unauthorized writes).
 * - Uses explicit idempotent `addProviderFavoriteAction` / `removeProviderFavoriteAction`
 *   (never a blind toggle) with an in-flight lock preventing concurrent double-clicks.
 * - Rolls back optimistic state immediately on server/network failure with accessible feedback.
 * - Resets local state immediately if auth identity changes or user signs out.
 */
export function ProviderFavoriteButton({
  providerId,
  providerName,
  initialIsFavorited = false,
  isAuthenticated = false,
  currentUserId = null,
  isOwnProfile = false,
  locale,
  variant = "icon",
  className,
  onFavoriteChange,
}: ProviderFavoriteButtonProps) {
  const tFav = useTranslations("Favorites");
  const router = useRouter();
  const pathname = usePathname();

  const [isFavorited, setIsFavorited] = React.useState<boolean>(
    isAuthenticated ? Boolean(initialIsFavorited) : false,
  );
  const [isPending, setIsPending] = React.useState<boolean>(false);
  const [errorFeedback, setErrorFeedback] = React.useState<string | null>(null);

  const inFlightRef = React.useRef<boolean>(false);
  const errorTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);

  // Immediately clear/resync local state when account identity changes or user signs out
  React.useEffect(() => {
    setIsFavorited(isAuthenticated ? Boolean(initialIsFavorited) : false);
    setErrorFeedback(null);
  }, [initialIsFavorited, isAuthenticated, currentUserId, providerId]);

  React.useEffect(() => {
    return () => {
      if (errorTimerRef.current) {
        clearTimeout(errorTimerRef.current);
      }
    };
  }, []);

  if (isOwnProfile) {
    return null;
  }

  const showTransientError = (message: string) => {
    setErrorFeedback(message);
    if (errorTimerRef.current) {
      clearTimeout(errorTimerRef.current);
    }
    errorTimerRef.current = setTimeout(() => {
      setErrorFeedback(null);
    }, 4_500);
  };

  const handleClick = async (event: React.MouseEvent<HTMLButtonElement>) => {
    event.preventDefault();
    event.stopPropagation();

    if (inFlightRef.current || isPending) {
      return;
    }

    // Guest UX: redirect to login with clear reason & sanitized return URL
    if (!isAuthenticated) {
      const currentSearch =
        typeof window !== "undefined" ? window.location.search : "";
      const safeCurrentTarget = `${pathname || "/"}${currentSearch}`;
      const loginHref = buildFavoriteLoginRedirectHref(safeCurrentTarget);
      startNavigationProgress(tFav("redirectingToSignIn"));
      router.push(loginHref);
      return;
    }

    const previousValue = isFavorited;
    const targetFavorited = !previousValue;

    inFlightRef.current = true;
    setIsPending(true);
    setErrorFeedback(null);
    // Safe optimistic update — always rolled back on failure
    setIsFavorited(targetFavorited);

    try {
      const result = targetFavorited
        ? await addProviderFavoriteAction(providerId, locale)
        : await removeProviderFavoriteAction(providerId, locale);

      if (!result.success) {
        setIsFavorited(previousValue);
        showTransientError(result.error.message);
        return;
      }

      setIsFavorited(result.data.isFavorited);
      onFavoriteChange?.(providerId, result.data.isFavorited);
    } catch {
      setIsFavorited(previousValue);
      showTransientError(
        targetFavorited
          ? tFav("feedback.saveFailed")
          : tFav("feedback.removeFailed"),
      );
    } finally {
      inFlightRef.current = false;
      setIsPending(false);
    }
  };

  const ariaLabel = !isAuthenticated
    ? tFav("aria.signInToSave", { name: providerName })
    : isFavorited
      ? tFav("aria.removeProvider", { name: providerName })
      : tFav("aria.addProvider", { name: providerName });

  const titleLabel = !isAuthenticated
    ? tFav("tooltips.signInToSave")
    : isFavorited
      ? tFav("tooltips.remove")
      : tFav("tooltips.save");

  return (
    <div className="relative inline-flex flex-col items-end">
      {variant === "button" ? (
        <Button
          type="button"
          variant={isFavorited ? "secondary" : "outline"}
          size="sm"
          disabled={isPending}
          aria-pressed={isAuthenticated ? isFavorited : undefined}
          aria-busy={isPending}
          aria-label={ariaLabel}
          title={titleLabel}
          data-provider-favorite-button="true"
          data-provider-id={providerId}
          data-favorited={isFavorited ? "true" : "false"}
          onClick={handleClick}
          className={cn(
            "gap-1.5 border-border/90 transition-colors",
            isFavorited
              ? "border-rose-500/40 bg-rose-500/10 text-rose-600 hover:bg-rose-500/15 dark:border-rose-400/40 dark:bg-rose-400/10 dark:text-rose-300"
              : "bg-card/75 hover:border-rose-400/50 hover:text-rose-600 dark:hover:text-rose-300",
            className,
          )}
        >
          {isPending ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Heart
              className={cn(
                "size-3.5 transition-transform duration-150",
                isFavorited
                  ? "fill-rose-500 text-rose-500 dark:fill-rose-400 dark:text-rose-400 scale-105"
                  : "text-current",
              )}
              aria-hidden="true"
            />
          )}
          <span>
            {isFavorited ? tFav("actions.saved") : tFav("actions.save")}
          </span>
        </Button>
      ) : (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          disabled={isPending}
          aria-pressed={isAuthenticated ? isFavorited : undefined}
          aria-busy={isPending}
          aria-label={ariaLabel}
          title={titleLabel}
          data-provider-favorite-button="true"
          data-provider-id={providerId}
          data-favorited={isFavorited ? "true" : "false"}
          onClick={handleClick}
          className={cn(
            "size-9 shrink-0 rounded-full border border-border/75 bg-background/80 backdrop-blur-xs transition-colors",
            isFavorited
              ? "border-rose-500/40 bg-rose-500/10 text-rose-600 hover:bg-rose-500/15 dark:border-rose-400/40 dark:bg-rose-400/10 dark:text-rose-300"
              : "text-muted-foreground hover:border-rose-400/50 hover:bg-rose-500/5 hover:text-rose-600 dark:hover:text-rose-300",
            className,
          )}
        >
          {isPending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
          ) : (
            <Heart
              className={cn(
                "size-4 transition-transform duration-150",
                isFavorited
                  ? "fill-rose-500 text-rose-500 dark:fill-rose-400 dark:text-rose-400 scale-105"
                  : "text-current",
              )}
              aria-hidden="true"
            />
          )}
        </Button>
      )}

      {errorFeedback && (
        <div
          role="alert"
          className="mt-1.5 max-w-[220px] rounded-md border border-destructive/40 bg-destructive-subtle px-2.5 py-1 text-[11px] font-medium text-destructive-subtle-foreground shadow-sm"
        >
          {errorFeedback}
        </div>
      )}
    </div>
  );
}
