"use client";

import * as React from "react";
import {
  ArrowRight,
  Check,
  ChevronDown,
  ChevronRight,
  Layers,
  Menu,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { CategoryIcon } from "@/features/categories/components/category-icon";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

export interface CategoryMenuSubcategory {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string | null;
}

export interface CategoryMenuItem {
  id: string;
  slug: string;
  nameAr: string;
  nameEn: string;
  iconName: string | null;
  subcategories?: readonly CategoryMenuSubcategory[];
}

export interface CategorySelection {
  categorySlug: string | null;
  subcategorySlug: string | null;
}

export interface CategoryNavigationDropdownProps {
  categories: readonly CategoryMenuItem[];
  selectedCategorySlug?: string | null;
  selectedSubcategorySlug?: string | null;
  onSelect: (selection: CategorySelection) => void;
  locale: Locale;
  /** Desktop horizontal alignment relative to trigger. Defaults to `start` (RTL-safe). */
  align?: "start" | "end";
  /**
   * When `"parent"`, mobile panel aligns edge-to-edge with the nearest `relative`
   * parent container (such as the compact SearchBar shell) while desktop anchors
   * directly to the trigger button.
   */
  mobileAnchor?: "parent" | "trigger";
  size?: "sm" | "default" | "lg";
  className?: string;
  triggerClassName?: string;
}

/**
 * Restrained corner honeycomb SVG accent rendered strictly with Dalilak's
 * semantic Petrol Blue token so it adapts seamlessly across Light & Dark themes.
 */
function SubtleHoneycombAccent({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 120 72"
      fill="none"
      aria-hidden="true"
      className={cn("pointer-events-none select-none", className)}
    >
      <polygon
        points="24,4 42,14 42,34 24,44 6,34 6,14"
        stroke="var(--brand)"
        strokeOpacity="0.24"
        strokeWidth="1"
      />
      <polygon
        points="60,4 78,14 78,34 60,44 42,34 42,14"
        stroke="var(--brand)"
        strokeOpacity="0.18"
        strokeWidth="1"
      />
      <polygon
        points="96,4 114,14 114,34 96,44 78,34 78,14"
        stroke="var(--accent)"
        strokeOpacity="0.16"
        strokeWidth="1"
      />
      <polygon
        points="42,34 60,44 60,64 42,74 24,64 24,44"
        stroke="var(--brand)"
        strokeOpacity="0.14"
        strokeWidth="1"
      />
      <polygon
        points="78,34 96,44 96,64 78,74 60,64 60,44"
        stroke="var(--brand)"
        strokeOpacity="0.1"
        strokeWidth="1"
      />
    </svg>
  );
}

/**
 * Modern, compact, geometric Category & Subcategory Navigation Dropdown (T-062).
 *
 * - Consumes existing database-backed categories & subcategories (zero hardcoding).
 * - Distinct menu-icon trigger with hexagonal geometric badge and clear active state.
 * - Desktop (`md+`): balanced two-pane floating panel (parent rail + grouped subcategories)
 *   with automatic viewport-edge clamping to prevent horizontal overflow.
 * - Mobile (`< md`): compact, touch-friendly accordion panel positioned below the
 *   search bar so it never obscures the search input or overflows the viewport.
 * - Full keyboard navigation (`ArrowUp`/`ArrowDown`/`ArrowLeft`/`ArrowRight`,
 *   `Home`/`End`, `Enter`/`Space`, `Escape`), outside-click close, RTL/LTR symmetry,
 *   and pure lightweight CSS transitions (zero `motion/react` dependency).
 */
export function CategoryNavigationDropdown({
  categories,
  selectedCategorySlug = null,
  selectedSubcategorySlug = null,
  onSelect,
  locale,
  align = "start",
  mobileAnchor = "parent",
  size = "default",
  className,
  triggerClassName,
}: CategoryNavigationDropdownProps) {
  const tSearch = useTranslations("Search");
  const isRtl = locale === "ar";
  const panelId = React.useId();

  const [isOpen, setIsOpen] = React.useState(false);
  const [activeParentSlug, setActiveParentSlug] = React.useState<string | null>(
    () => selectedCategorySlug ?? categories[0]?.slug ?? null,
  );
  const [expandedMobileSlug, setExpandedMobileSlug] = React.useState<
    string | null
  >(() => selectedCategorySlug ?? categories[0]?.slug ?? null);
  const [desktopShiftX, setDesktopShiftX] = React.useState(0);

  const rootRef = React.useRef<HTMLDivElement | null>(null);
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);
  const desktopPanelRef = React.useRef<HTMLDivElement | null>(null);
  const mobilePanelRef = React.useRef<HTMLDivElement | null>(null);
  const parentButtonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);
  const subButtonRefs = React.useRef<Array<HTMLButtonElement | null>>([]);

  // Sync active/expanded parent when selection or categories change
  React.useEffect(() => {
    const nextDefault = selectedCategorySlug ?? categories[0]?.slug ?? null;
    setActiveParentSlug(nextDefault);
    setExpandedMobileSlug(selectedCategorySlug ?? null);
  }, [selectedCategorySlug, categories]);

  // Close on outside click/tap
  React.useEffect(() => {
    if (!isOpen) return;

    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as Node | null;
      if (!target) return;
      if (
        rootRef.current?.contains(target) ||
        desktopPanelRef.current?.contains(target) ||
        mobilePanelRef.current?.contains(target)
      ) {
        return;
      }
      setIsOpen(false);
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        setIsOpen(false);
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen]);

  // Clamp desktop dropdown horizontally inside viewport bounds (zero overflow in RTL & LTR)
  React.useLayoutEffect(() => {
    if (!isOpen) {
      setDesktopShiftX(0);
      return;
    }

    const updateClamp = () => {
      const panel = desktopPanelRef.current;
      if (!panel) return;

      // Reset before measuring natural rect
      panel.style.setProperty("--dalilak-shift-x", "0px");
      const rect = panel.getBoundingClientRect();
      if (rect.width === 0) return;

      const margin = 12;
      let shift = 0;
      if (rect.right > window.innerWidth - margin) {
        shift = window.innerWidth - margin - rect.right;
      }
      if (rect.left + shift < margin) {
        shift = margin - rect.left;
      }
      setDesktopShiftX(Math.round(shift));
    };

    updateClamp();
    window.addEventListener("resize", updateClamp, { passive: true });
    return () => {
      window.removeEventListener("resize", updateClamp);
    };
  }, [isOpen, align, isRtl]);

  if (categories.length === 0) {
    return null;
  }

  const selectedCategory = selectedCategorySlug
    ? (categories.find((c) => c.slug === selectedCategorySlug) ?? null)
    : null;

  const selectedSubcategory =
    selectedCategory && selectedSubcategorySlug
      ? (selectedCategory.subcategories?.find(
          (s) => s.slug === selectedSubcategorySlug,
        ) ?? null)
      : null;

  const activeParent =
    categories.find((c) => c.slug === activeParentSlug) ??
    categories[0] ??
    null;

  const activeSubcategories = activeParent?.subcategories ?? [];

  const hasActiveFilter = Boolean(selectedCategorySlug);

  const triggerLabel = selectedSubcategory
    ? locale === "ar"
      ? selectedSubcategory.nameAr
      : selectedSubcategory.nameEn
    : selectedCategory
      ? locale === "ar"
        ? selectedCategory.nameAr
        : selectedCategory.nameEn
      : tSearch("categoryMenu.triggerLabel");

  const handleSelectAndClose = (selection: CategorySelection) => {
    setIsOpen(false);
    onSelect(selection);
    triggerRef.current?.focus();
  };

  const toggleOpen = () => {
    setIsOpen((prev) => {
      const next = !prev;
      if (next) {
        setActiveParentSlug(selectedCategorySlug ?? categories[0]?.slug ?? null);
        setExpandedMobileSlug(selectedCategorySlug ?? categories[0]?.slug ?? null);
      }
      return next;
    });
  };

  const handleTriggerKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
  ) => {
    if (event.key === "ArrowDown" && !isOpen) {
      event.preventDefault();
      setIsOpen(true);
      const targetIndex = Math.max(
        0,
        categories.findIndex((c) => c.slug === (selectedCategorySlug ?? activeParentSlug)),
      );
      window.requestAnimationFrame(() => {
        parentButtonRefs.current[targetIndex]?.focus();
      });
    }
  };

  const handleParentKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
  ) => {
    const moveIntoSubKey = isRtl ? "ArrowLeft" : "ArrowRight";

    if (event.key === "ArrowDown") {
      event.preventDefault();
      const nextIdx = (index + 1) % categories.length;
      const nextCat = categories[nextIdx];
      if (nextCat) {
        setActiveParentSlug(nextCat.slug);
        parentButtonRefs.current[nextIdx]?.focus();
      }
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      const prevIdx = (index - 1 + categories.length) % categories.length;
      const prevCat = categories[prevIdx];
      if (prevCat) {
        setActiveParentSlug(prevCat.slug);
        parentButtonRefs.current[prevIdx]?.focus();
      }
      return;
    }

    if (event.key === "Home") {
      event.preventDefault();
      if (categories[0]) {
        setActiveParentSlug(categories[0].slug);
        parentButtonRefs.current[0]?.focus();
      }
      return;
    }

    if (event.key === "End") {
      event.preventDefault();
      const lastIdx = categories.length - 1;
      if (categories[lastIdx]) {
        setActiveParentSlug(categories[lastIdx].slug);
        parentButtonRefs.current[lastIdx]?.focus();
      }
      return;
    }

    if (event.key === moveIntoSubKey) {
      event.preventDefault();
      subButtonRefs.current[0]?.focus();
    }
  };

  const handleSubKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    index: number,
    totalButtons: number,
  ) => {
    const backToParentKey = isRtl ? "ArrowRight" : "ArrowLeft";

    if (event.key === backToParentKey) {
      event.preventDefault();
      const parentIdx = Math.max(
        0,
        categories.findIndex((c) => c.slug === activeParent?.slug),
      );
      parentButtonRefs.current[parentIdx]?.focus();
      return;
    }

    if (event.key === "ArrowDown") {
      event.preventDefault();
      subButtonRefs.current[(index + 1) % totalButtons]?.focus();
      return;
    }

    if (event.key === "ArrowUp") {
      event.preventDefault();
      subButtonRefs.current[(index - 1 + totalButtons) % totalButtons]?.focus();
    }
  };

  return (
    <div
      ref={rootRef}
      className={cn(
        mobileAnchor === "parent" ? "static md:relative" : "relative",
        "shrink-0",
        className,
      )}
    >
      {/* Distinct Menu-Icon Category Navigation Trigger */}
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        onKeyDown={handleTriggerKeyDown}
        aria-haspopup="true"
        aria-expanded={isOpen}
        aria-controls={panelId}
        aria-label={tSearch("categoryMenu.triggerAriaLabel")}
        data-category-menu-trigger="true"
        className={cn(
          "group inline-flex items-center justify-between gap-2 rounded-xl border font-medium transition-[background-color,border-color,color,box-shadow] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
          size === "lg"
            ? "h-10 px-2.5 sm:h-11 sm:px-3 text-xs sm:text-sm"
            : size === "sm"
              ? "h-8.5 px-2 text-xs"
              : "h-9.5 px-2.5 text-xs sm:text-sm",
          isOpen || hasActiveFilter
            ? "border-brand/55 bg-brand-subtle text-brand-text shadow-2xs ring-1 ring-inset ring-brand/15"
            : "border-border/90 bg-surface/85 text-foreground hover:border-brand/45 hover:bg-brand-subtle/60 hover:text-brand-text",
          triggerClassName,
        )}
      >
        <span className="flex min-w-0 items-center gap-2">
          {/* Small hexagonal geometric icon badge */}
          <span
            aria-hidden="true"
            className={cn(
              "dalilak-hex-badge flex shrink-0 items-center justify-center transition-colors duration-150",
              size === "sm" ? "size-5.5" : "size-6.5",
              isOpen || hasActiveFilter
                ? "bg-brand text-brand-foreground"
                : "bg-brand/12 text-brand group-hover:bg-brand/20 dark:bg-brand/22",
            )}
          >
            <Menu
              className={size === "sm" ? "size-3" : "size-3.5"}
              aria-hidden="true"
            />
          </span>

          <span className="truncate max-w-[140px] sm:max-w-[165px]">
            {triggerLabel}
          </span>
        </span>

        <ChevronDown
          aria-hidden="true"
          className={cn(
            "size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 motion-reduce:transform-none",
            isOpen && "rotate-180 text-brand",
          )}
        />
      </button>

      {/* Expandable Category & Subcategory Panel */}
      {isOpen ? (
        <div
          id={panelId}
          role="region"
          aria-label={tSearch("categoryMenu.panelTitle")}
          dir={isRtl ? "rtl" : "ltr"}
          data-category-menu-panel="true"
        >
          {/* DESKTOP PANEL (md+): Balanced two-pane dropdown with viewport clamping */}
          <div
            ref={desktopPanelRef}
            style={{
              transform:
                desktopShiftX !== 0
                  ? `translate3d(${desktopShiftX}px, 0, 0)`
                  : undefined,
            }}
            className={cn(
              "hidden md:block absolute top-[calc(100%+0.5rem)] z-50 w-[min(640px,calc(100vw-1.5rem))] overflow-hidden rounded-2xl border border-brand/30 bg-card text-card-foreground shadow-xl ring-1 ring-inset ring-brand/10 dalilak-dropdown-enter",
              align === "end" ? "end-0" : "start-0",
            )}
          >
            {/* Subtle top Petrol specular hairline */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-brand/60 to-transparent"
            />

            {/* Header strip with restrained honeycomb motif */}
            <div className="relative flex items-center justify-between gap-3 overflow-hidden border-b border-border/75 bg-emerald-card-gradient px-4 py-2.5">
              <SubtleHoneycombAccent className="absolute -top-2 end-2 h-14 w-24 opacity-70 dark:opacity-90" />

              <div className="relative z-10 flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="dalilak-hex-badge flex size-6 items-center justify-center bg-brand-subtle text-brand"
                >
                  <Layers className="size-3.5" />
                </span>
                <span className="text-xs font-bold text-foreground">
                  {tSearch("categoryMenu.panelTitle")}
                </span>
              </div>

              <div className="relative z-10 flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleSelectAndClose({
                      categorySlug: null,
                      subcategorySlug: null,
                    })
                  }
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                    !hasActiveFilter
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border/80 bg-card/90 text-foreground hover:border-brand/50 hover:bg-brand-subtle hover:text-brand-text",
                  )}
                >
                  {!hasActiveFilter ? (
                    <Check className="size-3 shrink-0" aria-hidden="true" />
                  ) : null}
                  <span>{tSearch("categoryMenu.allCategories")}</span>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    triggerRef.current?.focus();
                  }}
                  aria-label={tSearch("categoryMenu.closeMenu")}
                  className="inline-flex size-7 items-center justify-center rounded-lg text-muted-foreground transition-colors hover:bg-surface hover:text-foreground cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X className="size-3.5" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Two-Pane Hierarchy: Parent Categories -> Grouped Subcategories */}
            <div className="grid grid-cols-[minmax(215px,240px)_1fr]">
              {/* Parent Categories Rail */}
              <div
                data-lenis-prevent=""
                className="max-h-[320px] overflow-y-auto overscroll-contain border-e border-border/75 bg-surface/40 p-2 space-y-1"
              >
                {categories.map((cat, idx) => {
                  const catName = locale === "ar" ? cat.nameAr : cat.nameEn;
                  const subCount = cat.subcategories?.length ?? 0;
                  const isPreviewed = activeParent?.slug === cat.slug;
                  const isSelected = selectedCategorySlug === cat.slug;

                  return (
                    <button
                      key={cat.id}
                      ref={(el) => {
                        parentButtonRefs.current[idx] = el;
                      }}
                      type="button"
                      onMouseEnter={() => setActiveParentSlug(cat.slug)}
                      onFocus={() => setActiveParentSlug(cat.slug)}
                      onClick={() =>
                        handleSelectAndClose({
                          categorySlug: cat.slug,
                          subcategorySlug: null,
                        })
                      }
                      onKeyDown={(e) => handleParentKeyDown(e, idx)}
                      aria-current={isSelected ? "true" : undefined}
                      className={cn(
                        "relative flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-start transition-[background-color,border-color,color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                        isSelected
                          ? "border-brand/50 bg-brand-subtle/95 text-brand-text font-semibold shadow-2xs"
                          : isPreviewed
                            ? "border-brand/30 bg-card text-foreground shadow-2xs"
                            : "border-transparent bg-transparent text-foreground/90 hover:border-border/80 hover:bg-card/80",
                      )}
                    >
                      {/* Geometric active indicator bar */}
                      {isSelected || isPreviewed ? (
                        <span
                          aria-hidden="true"
                          className={cn(
                            "absolute inset-y-2 start-0 w-[3px] rounded-full",
                            isSelected ? "bg-brand" : "bg-brand/45",
                          )}
                        />
                      ) : null}

                      <span className="flex min-w-0 items-center gap-2.5 ps-0.5">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "dalilak-hex-badge flex size-7 shrink-0 items-center justify-center transition-colors duration-150",
                            isSelected || isPreviewed
                              ? "bg-brand text-brand-foreground"
                              : "bg-brand-subtle text-brand",
                          )}
                        >
                          <CategoryIcon
                            iconName={cat.iconName}
                            className="size-3.5"
                          />
                        </span>
                        <span className="truncate text-xs font-semibold">
                          {catName}
                        </span>
                      </span>

                      <span className="flex shrink-0 items-center gap-1">
                        {subCount > 0 ? (
                          <span
                            dir="ltr"
                            className={cn(
                              "font-numeric rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                              isSelected
                                ? "bg-brand/15 text-brand-text"
                                : "bg-surface text-muted-foreground",
                            )}
                          >
                            {subCount}
                          </span>
                        ) : null}
                        <ChevronRight
                          aria-hidden="true"
                          className={cn(
                            "size-3.5 rtl:rotate-180 transition-colors",
                            isSelected || isPreviewed
                              ? "text-brand"
                              : "text-muted-foreground/70",
                          )}
                        />
                      </span>
                    </button>
                  );
                })}
              </div>

              {/* Subcategories Pane */}
              <div
                data-lenis-prevent=""
                className="relative max-h-[320px] overflow-y-auto overscroll-contain bg-card p-3.5"
              >
                <SubtleHoneycombAccent className="absolute -bottom-3 end-1 h-16 w-28 opacity-45 dark:opacity-65" />

                {activeParent ? (
                  <div className="relative z-10 space-y-3">
                    {/* Active Parent Summary + Select-All Action */}
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="dalilak-hex-badge flex size-7 shrink-0 items-center justify-center bg-brand-subtle text-brand"
                        >
                          <CategoryIcon
                            iconName={activeParent.iconName}
                            className="size-3.5"
                          />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-foreground">
                            {locale === "ar"
                              ? activeParent.nameAr
                              : activeParent.nameEn}
                          </p>
                          {activeSubcategories.length > 0 ? (
                            <p className="text-[11px] text-muted-foreground">
                              {tSearch("categoryMenu.subcategoriesCount", {
                                count: activeSubcategories.length,
                              })}
                            </p>
                          ) : null}
                        </div>
                      </div>

                      <button
                        ref={(el) => {
                          subButtonRefs.current[0] = el;
                        }}
                        type="button"
                        onClick={() =>
                          handleSelectAndClose({
                            categorySlug: activeParent.slug,
                            subcategorySlug: null,
                          })
                        }
                        onKeyDown={(e) =>
                          handleSubKeyDown(e, 0, activeSubcategories.length + 1)
                        }
                        className={cn(
                          "inline-flex shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
                          selectedCategorySlug === activeParent.slug &&
                            !selectedSubcategorySlug
                            ? "border-brand bg-brand text-brand-foreground"
                            : "border-brand/35 bg-brand-subtle/75 text-brand-text hover:border-brand/60 hover:bg-brand-subtle",
                        )}
                      >
                        <span>
                          {tSearch("categoryMenu.allInCategory", {
                            category:
                              locale === "ar"
                                ? activeParent.nameAr
                                : activeParent.nameEn,
                          })}
                        </span>
                        <ArrowRight
                          className="size-3 rtl:rotate-180"
                          aria-hidden="true"
                        />
                      </button>
                    </div>

                    {/* Geometric hairline separator with diamond center mark */}
                    <div
                      aria-hidden="true"
                      className="flex items-center gap-2"
                    >
                      <div className="h-px flex-1 bg-gradient-to-r from-transparent via-border to-border" />
                      <span className="size-1.5 rotate-45 bg-brand/50" />
                      <div className="h-px flex-1 bg-gradient-to-l from-transparent via-border to-border" />
                    </div>

                    {/* Grouped Subcategories Grid */}
                    {activeSubcategories.length > 0 ? (
                      <div className="grid grid-cols-2 gap-1.5">
                        {activeSubcategories.map((sub, subIdx) => {
                          const subName =
                            locale === "ar" ? sub.nameAr : sub.nameEn;
                          const isSubSelected =
                            selectedCategorySlug === activeParent.slug &&
                            selectedSubcategorySlug === sub.slug;

                          return (
                            <button
                              key={sub.id}
                              ref={(el) => {
                                subButtonRefs.current[subIdx + 1] = el;
                              }}
                              type="button"
                              onClick={() =>
                                handleSelectAndClose({
                                  categorySlug: activeParent.slug,
                                  subcategorySlug: sub.slug,
                                })
                              }
                              onKeyDown={(e) =>
                                handleSubKeyDown(
                                  e,
                                  subIdx + 1,
                                  activeSubcategories.length + 1,
                                )
                              }
                              aria-current={isSubSelected ? "true" : undefined}
                              className={cn(
                                "group/sub flex items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-start text-xs transition-[background-color,border-color,color] duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none",
                                isSubSelected
                                  ? "border-brand bg-brand text-brand-foreground font-semibold shadow-2xs"
                                  : "border-border/75 bg-surface/45 text-foreground hover:border-brand/45 hover:bg-brand-subtle/70 hover:text-brand-text",
                              )}
                            >
                              <span className="flex min-w-0 items-center gap-2">
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "dalilak-hex-badge size-2 shrink-0 transition-colors",
                                    isSubSelected
                                      ? "bg-brand-foreground"
                                      : "bg-brand/55 group-hover/sub:bg-brand",
                                  )}
                                />
                                <span className="truncate">{subName}</span>
                              </span>

                              {isSubSelected ? (
                                <Check
                                  className="size-3.5 shrink-0"
                                  aria-hidden="true"
                                />
                              ) : null}
                            </button>
                          );
                        })}
                      </div>
                    ) : (
                      <p className="rounded-xl border border-dashed border-border/80 bg-surface/40 px-3 py-4 text-center text-xs text-muted-foreground">
                        {tSearch("categoryMenu.emptySubcategories")}
                      </p>
                    )}
                  </div>
                ) : (
                  <p className="py-8 text-center text-xs text-muted-foreground">
                    {tSearch("categoryMenu.selectParentHint")}
                  </p>
                )}
              </div>
            </div>
          </div>

          {/* MOBILE PANEL (< md): Compact, touch-friendly accordion below search bar */}
          <div
            ref={mobilePanelRef}
            className={cn(
              "md:hidden absolute inset-x-0 top-[calc(100%+0.45rem)] z-50 max-h-[min(60dvh,400px)] overflow-hidden rounded-2xl border border-brand/30 bg-card text-card-foreground shadow-xl ring-1 ring-inset ring-brand/10 dalilak-dropdown-enter flex flex-col",
            )}
          >
            {/* Compact header */}
            <div className="relative flex items-center justify-between gap-2 border-b border-border/75 bg-emerald-card-gradient px-3 py-2">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className="dalilak-hex-badge flex size-5.5 items-center justify-center bg-brand-subtle text-brand"
                >
                  <Layers className="size-3" />
                </span>
                <span className="text-xs font-bold text-foreground">
                  {tSearch("categoryMenu.panelTitle")}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleSelectAndClose({
                      categorySlug: null,
                      subcategorySlug: null,
                    })
                  }
                  className={cn(
                    "inline-flex min-h-8 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors cursor-pointer",
                    !hasActiveFilter
                      ? "border-brand bg-brand text-brand-foreground"
                      : "border-border/80 bg-card text-foreground active:bg-brand-subtle",
                  )}
                >
                  {tSearch("categoryMenu.allCategories")}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsOpen(false);
                    triggerRef.current?.focus();
                  }}
                  aria-label={tSearch("categoryMenu.closeMenu")}
                  className="inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-surface hover:text-foreground cursor-pointer"
                >
                  <X className="size-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {/* Touch-friendly Accordion List */}
            <div
              data-lenis-prevent=""
              className="flex-1 overflow-y-auto overscroll-contain divide-y divide-border/60 p-2 space-y-1"
            >
              {categories.map((cat) => {
                const catName = locale === "ar" ? cat.nameAr : cat.nameEn;
                const subs = cat.subcategories ?? [];
                const isExpanded = expandedMobileSlug === cat.slug;
                const isSelected = selectedCategorySlug === cat.slug;

                return (
                  <div
                    key={cat.id}
                    className={cn(
                      "rounded-xl border transition-colors",
                      isSelected
                        ? "border-brand/45 bg-brand-subtle/40"
                        : "border-transparent bg-transparent",
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (subs.length === 0) {
                          handleSelectAndClose({
                            categorySlug: cat.slug,
                            subcategorySlug: null,
                          });
                        } else {
                          setExpandedMobileSlug(isExpanded ? null : cat.slug);
                        }
                      }}
                      aria-expanded={subs.length > 0 ? isExpanded : undefined}
                      className="flex min-h-[44px] w-full items-center justify-between gap-2.5 px-2.5 py-2 text-start cursor-pointer"
                    >
                      <span className="flex min-w-0 items-center gap-2.5">
                        <span
                          aria-hidden="true"
                          className={cn(
                            "dalilak-hex-badge flex size-7 shrink-0 items-center justify-center",
                            isSelected || isExpanded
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
                          {catName}
                        </span>
                      </span>

                      <span className="flex shrink-0 items-center gap-1.5">
                        {subs.length > 0 ? (
                          <span
                            dir="ltr"
                            className="font-numeric rounded-md bg-surface px-1.5 py-0.5 text-[10px] font-medium text-muted-foreground"
                          >
                            {subs.length}
                          </span>
                        ) : null}
                        <ChevronDown
                          aria-hidden="true"
                          className={cn(
                            "size-4 text-muted-foreground transition-transform duration-150 motion-reduce:transform-none",
                            isExpanded && "rotate-180 text-brand",
                          )}
                        />
                      </span>
                    </button>

                    {/* Expanded Subcategories Tray */}
                    {isExpanded && subs.length > 0 ? (
                      <div className="border-t border-border/60 bg-surface/35 px-2.5 py-2.5 space-y-2 rounded-b-xl">
                        <button
                          type="button"
                          onClick={() =>
                            handleSelectAndClose({
                              categorySlug: cat.slug,
                              subcategorySlug: null,
                            })
                          }
                          className={cn(
                            "flex min-h-[38px] w-full items-center justify-between gap-2 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors cursor-pointer",
                            isSelected && !selectedSubcategorySlug
                              ? "border-brand bg-brand text-brand-foreground"
                              : "border-brand/30 bg-brand-subtle/75 text-brand-text",
                          )}
                        >
                          <span>
                            {tSearch("categoryMenu.allInCategory", {
                              category: catName,
                            })}
                          </span>
                          <ArrowRight
                            className="size-3.5 rtl:rotate-180"
                            aria-hidden="true"
                          />
                        </button>

                        <div className="flex flex-wrap gap-1.5">
                          {subs.map((sub) => {
                            const subName =
                              locale === "ar" ? sub.nameAr : sub.nameEn;
                            const isSubSelected =
                              isSelected &&
                              selectedSubcategorySlug === sub.slug;

                            return (
                              <button
                                key={sub.id}
                                type="button"
                                onClick={() =>
                                  handleSelectAndClose({
                                    categorySlug: cat.slug,
                                    subcategorySlug: sub.slug,
                                  })
                                }
                                className={cn(
                                  "inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors cursor-pointer",
                                  isSubSelected
                                    ? "border-brand bg-brand text-brand-foreground"
                                    : "border-border/80 bg-card text-foreground active:border-brand/50 active:bg-brand-subtle",
                                )}
                              >
                                <span
                                  aria-hidden="true"
                                  className={cn(
                                    "dalilak-hex-badge size-1.5 shrink-0",
                                    isSubSelected
                                      ? "bg-brand-foreground"
                                      : "bg-brand/60",
                                  )}
                                />
                                <span>{subName}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
