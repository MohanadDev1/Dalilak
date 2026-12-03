"use client";

import * as React from "react";
import {
  AlertCircle,
  Compass,
  Heart,
  Loader2,
  RefreshCw,
  Search,
  Trash2,
  UserX,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { PaginationNav } from "@/components/shared/pagination-nav";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Heading, Text } from "@/components/ui/typography";
import { ProviderCard } from "@/features/providers/components/provider-card";
import { formatProfileDate } from "@/features/users/utils";
import { ROUTES } from "@/lib/constants";
import { Link, useRouter } from "@/lib/i18n/navigation";
import type { Locale } from "@/types";
import {
  getUserProviderFavoritesAction,
  removeProviderFavoriteAction,
} from "../actions";
import type {
  UnavailableFavoriteProviderItem,
  UserFavoriteProviderItem,
  UserFavoritesPageData,
} from "../types";

export interface CustomerFavoritesViewProps {
  initialData: UserFavoritesPageData;
  currentUserId: string;
  locale: Locale;
}

interface UnavailableFavoriteCardProps {
  item: UnavailableFavoriteProviderItem;
  locale: Locale;
  isRemoving: boolean;
  onRemove: (providerId: string) => void;
}

function UnavailableFavoriteCard({
  item,
  locale,
  isRemoving,
  onRemove,
}: UnavailableFavoriteCardProps) {
  const tFav = useTranslations("Favorites");
  const savedDate = formatProfileDate(item.savedAt, locale);

  return (
    <Card
      data-unavailable-favorite-card="true"
      className="h-full flex flex-col justify-between border-dashed border-border/90 bg-muted/30"
    >
      <CardContent className="p-4 sm:p-5 space-y-3">
        <div className="flex items-start gap-3">
          <div className="flex size-11 shrink-0 items-center justify-center rounded-xl border border-border bg-muted text-muted-foreground">
            <UserX className="size-5" aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1 space-y-1">
            <Badge variant="outline" className="text-[11px] text-muted-foreground">
              {tFav("unavailableCard.badge")}
            </Badge>
            <Heading variant="subsection" as="h2" className="text-sm sm:text-base">
              {tFav("unavailableCard.title")}
            </Heading>
          </div>
        </div>

        <Text variant="muted" className="text-xs leading-relaxed">
          {tFav("unavailableCard.description")}
        </Text>

        {savedDate && (
          <p className="text-[11px] text-muted-foreground">
            {tFav("unavailableCard.savedOn", { date: savedDate })}
          </p>
        )}
      </CardContent>

      <div className="px-4 sm:px-5 py-3 border-t border-border/70 bg-surface/35 flex items-center justify-end">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={isRemoving}
          onClick={() => onRemove(item.providerId)}
          className="h-9 gap-1.5 border-destructive/40 text-destructive-subtle-foreground hover:bg-destructive-subtle"
        >
          {isRemoving ? (
            <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
          ) : (
            <Trash2 className="size-3.5" aria-hidden="true" />
          )}
          <span>{tFav("unavailableCard.removeButton")}</span>
        </Button>
      </div>
    </Card>
  );
}

/**
 * Protected Customer Saved Providers View (`/[locale]/customer/favorites`).
 *
 * - Reuses `ProviderCard` directly for all publicly eligible saved providers.
 * - Renders neutral, privacy-safe removable cards for providers that became
 *   unpublished or suspended without revealing private data or breaking the list.
 * - Supports pagination, empty state, and safe error recovery.
 */
export function CustomerFavoritesView({
  initialData,
  currentUserId,
  locale,
}: CustomerFavoritesViewProps) {
  const tFav = useTranslations("Favorites");
  const router = useRouter();

  const [data, setData] = React.useState<UserFavoritesPageData>(initialData);
  const [removingIds, setRemovingIds] = React.useState<Set<string>>(
    () => new Set(),
  );
  const [isReloading, setIsReloading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);

  React.useEffect(() => {
    setData(initialData);
    setErrorMessage(null);
  }, [initialData, currentUserId]);

  const handleRemovedLocally = React.useCallback(
    (providerId: string) => {
      setData((prev) => {
        const nextItems = prev.items.filter(
          (item) => item.providerId !== providerId,
        );
        const nextTotal = Math.max(0, prev.totalCount - 1);
        const nextTotalPages =
          nextTotal > 0 ? Math.ceil(nextTotal / prev.pageSize) : 0;
        return {
          ...prev,
          items: nextItems,
          totalCount: nextTotal,
          totalPages: nextTotalPages,
          hasNextPage: prev.page < nextTotalPages,
        };
      });
      router.refresh();
    },
    [router],
  );

  const handleRemoveUnavailable = async (providerId: string) => {
    if (removingIds.has(providerId)) return;
    setErrorMessage(null);
    setRemovingIds((prev) => {
      const next = new Set(prev);
      next.add(providerId);
      return next;
    });

    try {
      const result = await removeProviderFavoriteAction(providerId, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      handleRemovedLocally(providerId);
    } catch {
      setErrorMessage(tFav("feedback.removeFailed"));
    } finally {
      setRemovingIds((prev) => {
        const next = new Set(prev);
        next.delete(providerId);
        return next;
      });
    }
  };

  const handleRetryLoad = async () => {
    if (isReloading) return;
    setIsReloading(true);
    setErrorMessage(null);
    try {
      const result = await getUserProviderFavoritesAction(
        { page: data.page, pageSize: data.pageSize },
        locale,
      );
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }
      setData(result.data);
    } catch {
      setErrorMessage(tFav("feedback.loadFailed"));
    } finally {
      setIsReloading(false);
    }
  };

  const renderItem = (item: UserFavoriteProviderItem) => {
    if (item.kind === "unavailable") {
      return (
        <UnavailableFavoriteCard
          key={item.providerId}
          item={item}
          locale={locale}
          isRemoving={removingIds.has(item.providerId)}
          onRemove={handleRemoveUnavailable}
        />
      );
    }

    return (
      <ProviderCard
        key={item.providerId}
        provider={item.provider}
        locale={locale}
        favoriteState={{
          isFavorited: true,
          isAuthenticated: true,
          currentUserId,
          isOwnProfile: false,
          onFavoriteChange: (pid, isFav) => {
            if (!isFav) {
              handleRemovedLocally(pid);
            }
          },
        }}
      />
    );
  };

  return (
    <div className="space-y-6 sm:space-y-8" data-customer-favorites-page="true">
      {/* Page Header */}
      <div className="flex flex-wrap items-start justify-between gap-4 border-b border-border/80 pb-5">
        <div className="space-y-1.5 min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <Heading variant="page" as="h1" className="text-xl sm:text-2xl font-bold">
              {tFav("page.title")}
            </Heading>
            <Badge
              variant="secondary"
              data-favorites-count-badge="true"
              className="font-numeric gap-1 border border-rose-500/25 bg-rose-500/10 text-rose-700 dark:text-rose-300"
            >
              <Heart className="size-3 fill-current" aria-hidden="true" />
              <span>{tFav("page.countBadge", { count: data.totalCount })}</span>
            </Badge>
          </div>
          <Text variant="muted" className="text-xs sm:text-sm max-w-2xl">
            {tFav("page.subtitle")}
          </Text>
        </div>

        <Button asChild variant="outline" size="sm" className="gap-2">
          <Link href={ROUTES.providers}>
            <Compass className="size-4" aria-hidden="true" />
            <span>{tFav("page.exploreProvidersCta")}</span>
          </Link>
        </Button>
      </div>

      {/* Schema Unavailable or Action Error Banner */}
      {data.isSchemaUnavailable && (
        <Alert>
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertTitle>{tFav("page.unavailableTitle")}</AlertTitle>
          <AlertDescription>{tFav("feedback.unavailable")}</AlertDescription>
        </Alert>
      )}

      {errorMessage && (
        <Alert variant="destructive">
          <AlertCircle className="size-4" aria-hidden="true" />
          <AlertDescription className="flex flex-wrap items-center justify-between gap-3">
            <span>{errorMessage}</span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={isReloading}
              onClick={handleRetryLoad}
              className="h-8 gap-1.5"
            >
              {isReloading ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden="true" />
              )}
              <span>{tFav("page.retryButton")}</span>
            </Button>
          </AlertDescription>
        </Alert>
      )}

      {/* Content Grid or Empty State */}
      {data.items.length === 0 ? (
        <Card
          data-favorites-empty-state="true"
          className="border-dashed border-border/90 bg-emerald-card-gradient"
        >
          <CardContent className="flex flex-col items-center justify-center p-8 sm:p-12 text-center space-y-4">
            <div className="flex size-14 items-center justify-center rounded-2xl border border-rose-500/25 bg-rose-500/10 text-rose-600 dark:text-rose-300">
              <Heart className="size-7" aria-hidden="true" />
            </div>

            <div className="space-y-1.5 max-w-md">
              <Heading variant="section" as="h2" className="text-lg sm:text-xl">
                {tFav("empty.title")}
              </Heading>
              <Text variant="muted" className="text-xs sm:text-sm leading-relaxed">
                {tFav("empty.description")}
              </Text>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2.5 pt-2">
              <Button asChild size="sm" variant="brand" className="gap-1.5">
                <Link href={ROUTES.providers}>
                  <Compass className="size-4" aria-hidden="true" />
                  <span>{tFav("empty.browseProvidersCta")}</span>
                </Link>
              </Button>
              <Button asChild size="sm" variant="outline" className="gap-1.5">
                <Link href={ROUTES.search}>
                  <Search className="size-4" aria-hidden="true" />
                  <span>{tFav("empty.searchCta")}</span>
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-8">
          <div className="grid gap-3.5 sm:gap-5 lg:gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {data.items.map(renderItem)}
          </div>

          {data.totalPages > 1 && (
            <div className="pt-2 flex justify-center">
              <PaginationNav
                page={data.page}
                totalPages={data.totalPages}
                totalCount={data.totalCount}
                hrefForPage={(nextPage: number) =>
                  nextPage <= 1
                    ? ROUTES.customer.favorites
                    : `${ROUTES.customer.favorites}?page=${nextPage}`
                }
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
