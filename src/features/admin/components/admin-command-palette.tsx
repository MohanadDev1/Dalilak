"use client";

import * as React from "react";
import {
  ArrowRight,
  Briefcase,
  Compass,
  FileText,
  Layers,
  Loader2,
  Search,
  ShieldCheck,
  Users,
} from "lucide-react";
import { useLocale, useTranslations } from "next-intl";

import { Badge } from "@/components/ui/badge";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useRouter } from "@/lib/i18n/navigation";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { cn } from "@/lib/utils";
import type { AdminUserContext } from "@/types";
import {
  adminQuickSearchAction,
  type AdminQuickSearchResult,
} from "../actions/admin-quick-search-action";
import { filterAdminQuickPages } from "../lib/admin-shell-helpers";

export interface AdminCommandPaletteProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  admin: AdminUserContext;
}

interface FlattenedCommandItem {
  id: string;
  group: "pages" | "users" | "categories" | "providers" | "services" | "requests";
  title: string;
  subtitle?: string | null;
  badge?: string | null;
  href: string;
}

const EMPTY_SEARCH_RESULTS: AdminQuickSearchResult = {
  users: [],
  categories: [],
  providers: [],
  services: [],
  requests: [],
};

/**
 * Global Admin Command Palette (`Ctrl+K` / `Cmd+K`) providing instant,
 * permission-scoped navigation across admin pages, users, categories, and providers.
 */
export function AdminCommandPalette({
  open,
  onOpenChange,
  admin,
}: AdminCommandPaletteProps) {
  const tAdmin = useTranslations("Admin");
  const locale = useLocale();
  const router = useRouter();

  const [query, setQuery] = React.useState("");
  const [isSearching, setIsSearching] = React.useState(false);
  const [searchError, setSearchError] = React.useState<string | null>(null);
  const [remoteResults, setRemoteResults] =
    React.useState<AdminQuickSearchResult>(EMPTY_SEARCH_RESULTS);
  const [activeIndex, setActiveIndex] = React.useState(0);
  const inputRef = React.useRef<HTMLInputElement | null>(null);

  // Global Ctrl+K / Cmd+K shortcut
  React.useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        onOpenChange(!open);
      }
    };
    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => window.removeEventListener("keydown", handleGlobalKeyDown);
  }, [onOpenChange, open]);

  // Reset & focus when opened
  React.useEffect(() => {
    if (!open) {
      setQuery("");
      setRemoteResults(EMPTY_SEARCH_RESULTS);
      setSearchError(null);
      setActiveIndex(0);
      return;
    }
    const frame = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [open]);

  // Debounced permission-scoped server search
  React.useEffect(() => {
    if (!open) return;
    const trimmed = query.trim();
    if (trimmed.length < 2) {
      setRemoteResults(EMPTY_SEARCH_RESULTS);
      setSearchError(null);
      setIsSearching(false);
      return;
    }

    let cancelled = false;
    setIsSearching(true);
    setSearchError(null);

    const timer = window.setTimeout(() => {
      void adminQuickSearchAction(trimmed)
        .then((res) => {
          if (cancelled) return;
          if (!res.success) {
            setSearchError(tAdmin("quickSearch.error"));
            setRemoteResults(EMPTY_SEARCH_RESULTS);
            return;
          }
          setRemoteResults(res.data);
        })
        .catch(() => {
          if (!cancelled) {
            setSearchError(tAdmin("quickSearch.error"));
          }
        })
        .finally(() => {
          if (!cancelled) {
            setIsSearching(false);
          }
        });
    }, 220);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query, tAdmin]);

  const permittedPages = React.useMemo(
    () => filterAdminQuickPages(query, admin),
    [admin, query],
  );

  const flatItems = React.useMemo<FlattenedCommandItem[]>(() => {
    const list: FlattenedCommandItem[] = [];

    for (const page of permittedPages) {
      list.push({
        id: page.id,
        group: "pages",
        title: tAdmin(page.titleKey),
        subtitle: tAdmin(page.subtitleKey),
        href: page.href,
      });
    }

    for (const user of remoteResults.users) {
      list.push({
        id: `user-${user.id}`,
        group: "users",
        title: user.fullName,
        subtitle: user.email,
        badge: user.accountStatus,
        href: user.href,
      });
    }

    for (const cat of remoteResults.categories) {
      list.push({
        id: `cat-${cat.id}`,
        group: "categories",
        title: locale === "ar" ? cat.nameAr : cat.nameEn,
        subtitle: `/${cat.slug}`,
        href: cat.href,
      });
    }

    for (const prov of remoteResults.providers) {
      list.push({
        id: `prov-${prov.id}`,
        group: "providers",
        title: prov.displayName,
        subtitle: `/${prov.slug}`,
        badge: prov.verificationStatus,
        href: prov.href,
      });
    }

    for (const svc of remoteResults.services) {
      list.push({
        id: `svc-${svc.id}`,
        group: "services",
        title: locale === "en" && svc.titleEn ? svc.titleEn : svc.titleAr,
        subtitle: `/${svc.slug}`,
        badge: svc.status,
        href: svc.href,
      });
    }

    for (const req of remoteResults.requests) {
      list.push({
        id: `req-${req.id}`,
        group: "requests",
        title: `#${req.id.slice(0, 8)}`,
        subtitle: req.location,
        badge: req.status,
        href: req.href,
      });
    }

    return list;
  }, [locale, permittedPages, remoteResults, tAdmin]);

  React.useEffect(() => {
    setActiveIndex(0);
  }, [flatItems.length]);

  const handleSelect = React.useCallback(
    (item: FlattenedCommandItem) => {
      onOpenChange(false);
      startNavigationProgress();
      router.push(item.href);
    },
    [onOpenChange, router],
  );

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (flatItems.length === 0) return;

    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((prev) => (prev + 1) % flatItems.length);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((prev) => (prev - 1 + flatItems.length) % flatItems.length);
    } else if (event.key === "Enter") {
      event.preventDefault();
      const target = flatItems[activeIndex];
      if (target) handleSelect(target);
    }
  };

  const groups: Array<{
    key: FlattenedCommandItem["group"];
    label: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    { key: "pages", label: tAdmin("quickSearch.groupPages"), icon: Compass },
    { key: "users", label: tAdmin("quickSearch.groupUsers"), icon: Users },
    {
      key: "providers",
      label: tAdmin("quickSearch.groupProviders"),
      icon: ShieldCheck,
    },
    {
      key: "categories",
      label: tAdmin("quickSearch.groupCategories"),
      icon: Layers,
    },
    {
      key: "services",
      label: tAdmin("quickSearch.groupServices"),
      icon: Briefcase,
    },
    {
      key: "requests",
      label: tAdmin("quickSearch.groupRequests"),
      icon: FileText,
    },
  ];

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-hidden p-0 sm:max-w-xl">
        <DialogHeader className="sr-only">
          <DialogTitle>{tAdmin("quickSearch.dialogTitle")}</DialogTitle>
          <DialogDescription>
            {tAdmin("quickSearch.dialogDescription")}
          </DialogDescription>
        </DialogHeader>

        <div className="flex items-center gap-2 border-b border-border/80 px-4 py-3">
          <Search
            className="size-4 shrink-0 text-muted-foreground"
            aria-hidden="true"
          />
          <Input
            ref={inputRef}
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={handleInputKeyDown}
            placeholder={tAdmin("quickSearch.placeholder")}
            aria-label={tAdmin("quickSearch.dialogTitle")}
            className="h-9 border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
          />
          {isSearching && (
            <Loader2 className="size-4 shrink-0 animate-spin text-primary" />
          )}
        </div>

        <div className="max-h-[55vh] overflow-y-auto p-2">
          {searchError && (
            <p className="px-3 py-4 text-center text-xs text-destructive">
              {searchError}
            </p>
          )}

          {!searchError && flatItems.length === 0 && !isSearching && (
            <p className="px-3 py-8 text-center text-xs text-muted-foreground">
              {tAdmin("quickSearch.empty")}
            </p>
          )}

          {!searchError &&
            groups.map((group) => {
              const groupItems = flatItems.filter(
                (item) => item.group === group.key,
              );
              if (groupItems.length === 0) return null;
              const GroupIcon = group.icon;

              return (
                <div key={group.key} className="mb-2 last:mb-0">
                  <div className="flex items-center gap-1.5 px-2.5 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                    <GroupIcon className="size-3.5" aria-hidden="true" />
                    <span>{group.label}</span>
                  </div>
                  <div className="space-y-0.5">
                    {groupItems.map((item) => {
                      const globalIndex = flatItems.findIndex(
                        (entry) => entry.id === item.id,
                      );
                      const isActive = globalIndex === activeIndex;

                      return (
                        <button
                          key={item.id}
                          type="button"
                          onMouseEnter={() => setActiveIndex(globalIndex)}
                          onClick={() => handleSelect(item)}
                          className={cn(
                            "flex w-full items-center justify-between gap-3 rounded-lg px-3 py-2 text-start text-xs transition-colors",
                            isActive
                              ? "bg-accent text-accent-foreground"
                              : "text-foreground hover:bg-muted/60",
                          )}
                        >
                          <div className="min-w-0 flex-1">
                            <p className="truncate font-medium">{item.title}</p>
                            {item.subtitle && (
                              <p className="truncate text-[11px] text-muted-foreground">
                                {item.subtitle}
                              </p>
                            )}
                          </div>
                          <div className="flex shrink-0 items-center gap-1.5">
                            {item.badge && (
                              <Badge
                                variant="outline"
                                className="px-1.5 py-0 text-[10px]"
                              >
                                {item.badge}
                              </Badge>
                            )}
                            <ArrowRight
                              className="size-3.5 text-muted-foreground rtl:rotate-180"
                              aria-hidden="true"
                            />
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
        </div>

        <div className="flex items-center justify-between border-t border-border/80 bg-muted/30 px-4 py-2 text-[11px] text-muted-foreground">
          <span>{tAdmin("quickSearch.keyboardHint")}</span>
          {isSearching && <span>{tAdmin("quickSearch.searching")}</span>}
        </div>
      </DialogContent>
    </Dialog>
  );
}
