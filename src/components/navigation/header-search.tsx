"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { Search } from "lucide-react";
import { useTranslations } from "next-intl";

import { ComponentErrorBoundary } from "@/components/shared/component-error-boundary";
import { ROUTES } from "@/lib/constants";
import { logFrontendError } from "@/lib/errors";
import { usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";

const loadHeaderSearchPanel = () =>
  import("./header-search-panel").then((mod) => mod.HeaderSearchPanel);

const LazyHeaderSearchPanel = dynamic(loadHeaderSearchPanel, {
  ssr: false,
});

export interface HeaderSearchProps {
  locale?: Locale;
  isOpen?: boolean;
  onOpenChange?: (nextOpen: boolean) => void;
  className?: string;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) {
    return false;
  }
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

/**
 * Lightweight Navbar Search Trigger Shell.
 * Keeps `PublicHeader` free of `motion/react`, `@radix-ui/react-tooltip`, and
 * the 76 KB quick-search overlay on initial load. Dynamically loads
 * `HeaderSearchPanel` strictly when clicked, focused/hovered, or triggered via `Ctrl/Cmd+K`.
 */
export function HeaderSearch({
  locale = "ar",
  isOpen: controlledOpen,
  onOpenChange,
  className,
}: HeaderSearchProps) {
  const tSearch = useTranslations("Search");
  const pathname = usePathname();
  const triggerRef = React.useRef<HTMLButtonElement | null>(null);

  const [uncontrolledOpen, setUncontrolledOpen] = React.useState(false);
  const [hasRequestedPanel, setHasRequestedPanel] = React.useState(false);
  const isControlled = controlledOpen !== undefined;
  const isOpen = isControlled ? controlledOpen : uncontrolledOpen;

  const setOpenState = React.useCallback(
    (next: boolean) => {
      if (next) {
        setHasRequestedPanel(true);
      }
      if (!isControlled) {
        setUncontrolledOpen(next);
      }
      onOpenChange?.(next);
    },
    [isControlled, onOpenChange],
  );

  const prefetchPanel = React.useCallback(() => {
    void loadHeaderSearchPanel().catch((err) => {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "HeaderSearch.prefetch",
      });
    });
  }, []);

  // Global keyboard shortcut (Ctrl+K / Cmd+K)
  React.useEffect(() => {
    const handleGlobalKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        if (!isOpen && isEditableTarget(event.target)) {
          return;
        }
        event.preventDefault();
        setOpenState(!isOpen);
      }
    };

    window.addEventListener("keydown", handleGlobalKeyDown);
    return () => {
      window.removeEventListener("keydown", handleGlobalKeyDown);
    };
  }, [isOpen, setOpenState]);

  const isOnSearchPage = pathname.startsWith(ROUTES.search);

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onClick={() => setOpenState(true)}
        onPointerEnter={prefetchPanel}
        onFocus={prefetchPanel}
        title={`${tSearch("overlay.triggerTooltip")} (Ctrl+K)`}
        aria-label={tSearch("overlay.triggerLabel")}
        aria-expanded={isOpen}
        aria-controls="navbar-search-panel"
        aria-haspopup="true"
        className={cn(
          "inline-flex size-9 shrink-0 items-center justify-center rounded-xl border transition-[transform,color,background-color,border-color,box-shadow,opacity] duration-150 hover:scale-105 active:scale-95 motion-reduce:transform-none cursor-pointer focus-visible:outline-solid focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring",
          isOnSearchPage
            ? "border-brand/50 bg-brand-subtle text-brand shadow-[var(--glow-turquoise-sm)]"
            : "border-border/80 bg-surface/65 text-muted-foreground hover:border-brand/45 hover:bg-surface hover:text-brand",
          isOpen && "pointer-events-none opacity-0",
          className,
        )}
      >
        <Search className="size-4" aria-hidden="true" />
      </button>

      {hasRequestedPanel || isOpen ? (
        <ComponentErrorBoundary
          componentName="HeaderSearchPanel"
          variant="inline"
          onRetry={() => setOpenState(true)}
        >
          <LazyHeaderSearchPanel
            locale={locale}
            isOpen={isOpen}
            onOpenChange={setOpenState}
            triggerRef={triggerRef}
          />
        </ComponentErrorBoundary>
      ) : null}
    </>
  );
}
