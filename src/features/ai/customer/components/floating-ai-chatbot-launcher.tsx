"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { BotMessageSquare, Sparkles } from "lucide-react";
import { useTranslations } from "next-intl";

import { ROUTES } from "@/lib/constants";
import { logFrontendError } from "@/lib/errors";
import { usePathname } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import {
  hasActiveConversationContent,
  loadAssistantContinuityState,
  resolveAccountScope,
  subscribeAssistantContinuity,
} from "./assistant-continuity";

const loadFloatingAiChatbotWidget = () =>
  import("./floating-ai-chatbot-widget").then(
    (mod) => mod.FloatingAiChatbotWidget,
  );

const LazyFloatingAiChatbotWidget = dynamic(loadFloatingAiChatbotWidget, {
  ssr: false,
});

export interface FloatingAiChatbotLauncherProps {
  locale: Locale;
  accountScope?: string | null;
}

/**
 * Lightweight launcher shell for `FloatingAiChatbotWidget`.
 * Keeps the 1,200+ line chat workspace, markdown renderer, and streaming hooks
 * out of initial public/customer page bundles until the user interacts with
 * the floating button.
 */
export function FloatingAiChatbotLauncher({
  locale,
  accountScope = null,
}: FloatingAiChatbotLauncherProps) {
  const tAi = useTranslations("Ai");
  const pathname = usePathname();
  const [hasActivated, setHasActivated] = React.useState(false);
  const [hasActiveConversation, setHasActiveConversation] =
    React.useState(false);

  const expectedScope = React.useMemo(
    () => resolveAccountScope(accountScope),
    [accountScope],
  );

  React.useEffect(() => {
    const syncContinuityBadge = () => {
      const snapshot = loadAssistantContinuityState(expectedScope);
      setHasActiveConversation(
        snapshot ? hasActiveConversationContent(snapshot) : false,
      );
    };

    syncContinuityBadge();
    return subscribeAssistantContinuity(() => {
      syncContinuityBadge();
    });
  }, [expectedScope]);

  const prefetchWidget = React.useCallback(() => {
    void loadFloatingAiChatbotWidget().catch((err) => {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "FloatingAiChatbotLauncher.prefetch",
      });
    });
  }, []);

  if (pathname === ROUTES.assistant) {
    return null;
  }

  if (hasActivated) {
    return (
      <LazyFloatingAiChatbotWidget
        locale={locale}
        accountScope={accountScope}
        initialOpen
      />
    );
  }

  const hasMobileBottomNav =
    pathname.startsWith("/customer") ||
    pathname.startsWith("/profile") ||
    pathname.startsWith("/account") ||
    pathname.startsWith("/favorites") ||
    pathname.startsWith("/provider") ||
    pathname.startsWith("/workspace");

  const hasServiceStickyBar =
    pathname.startsWith("/services/") && pathname.length > "/services/".length;

  return (
    <div
      className={cn(
        "fixed z-50 flex flex-col items-end gap-3 end-4 sm:end-6 pb-[env(safe-area-inset-bottom)]",
        hasMobileBottomNav
          ? "bottom-20 md:bottom-6"
          : hasServiceStickyBar
            ? "bottom-24 lg:bottom-6"
            : "bottom-4 sm:bottom-6",
      )}
    >
      <button
        type="button"
        data-ai-chatbot-launcher="true"
        onPointerEnter={prefetchWidget}
        onFocus={prefetchWidget}
        onTouchStart={prefetchWidget}
        onClick={() => setHasActivated(true)}
        aria-expanded={false}
        aria-label={
          hasActiveConversation
            ? `${tAi("widget.openLabel")} — ${tAi("widget.activeConversationBadge")}`
            : tAi("widget.openLabel")
        }
        title={tAi("widget.buttonTooltip")}
        className="group relative flex size-14 sm:size-15 items-center justify-center rounded-full border border-brand/45 bg-primary text-primary-foreground shadow-xl ring-4 ring-brand/15 transition-all duration-200 hover:scale-105 hover:bg-primary-hover hover:shadow-2xl active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer motion-reduce:transform-none"
      >
        <BotMessageSquare className="size-7" aria-hidden="true" />
        <span
          aria-hidden="true"
          className="absolute -top-0.5 -end-0.5 flex size-4.5 items-center justify-center rounded-full border border-card bg-brand text-brand-foreground shadow-xs"
        >
          {hasActiveConversation ? (
            <span className="size-2 rounded-full bg-brand-foreground" />
          ) : (
            <Sparkles className="size-2.5" />
          )}
        </span>
      </button>
    </div>
  );
}
