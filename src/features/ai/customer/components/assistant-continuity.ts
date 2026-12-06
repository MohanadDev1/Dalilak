import {
  EMPTY_CUSTOMER_SLOTS,
  type ConversationContextState,
  type CustomerChatResponse,
  type CustomerIntentType,
  type CustomerQuickOption,
  type CustomerSearchSlots,
} from "@/features/ai/customer/schemas";
import type {
  RankedRecommendationItem,
  RecommendationEngineResult,
} from "@/features/ai/recommendations/types";
import type { Locale } from "@/types";

export interface UnifiedChatMessage {
  id: string;
  role: "user" | "assistant";
  content: string;
  isStreaming?: boolean;
  intent?: CustomerIntentType;
  searchId?: string | null;
  quickOptions?: CustomerQuickOption[];
  recommendations?: RecommendationEngineResult | null;
  providerResults?: CustomerChatResponse["providerResults"];
}

export interface ChatStateSnapshot {
  messages: UnifiedChatMessage[];
  slots: CustomerSearchSlots;
  context: ConversationContextState | null;
  activeSearchId: string | null;
  recommendations: RecommendationEngineResult | null;
  providerResults: CustomerChatResponse["providerResults"];
}

export interface AssistantContinuitySnapshot {
  version: 1;
  accountScope: string;
  locale: Locale;
  sessionId: string;
  context: ConversationContextState | null;
  activeSearchId: string | null;
  messages: UnifiedChatMessage[];
  slots: CustomerSearchSlots;
  recommendations: RecommendationEngineResult | null;
  providerResults: CustomerChatResponse["providerResults"];
  snapshots: ChatStateSnapshot[];
  inputValue: string;
  lastConsumedInitialQuery: string | null;
  updatedAt: number;
}

export interface ContinuityStorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const ASSISTANT_CONTINUITY_STORAGE_KEY =
  "dalilak.ai.assistant.continuity.v1";
export const ASSISTANT_CONTINUITY_VERSION = 1 as const;
export const ASSISTANT_CONTINUITY_TTL_MS = 2 * 60 * 60 * 1000;
export const MAX_CONTINUITY_MESSAGES = 40;
export const MAX_CONTINUITY_SNAPSHOTS = 4;
export const MAX_CONTINUITY_INPUT_LENGTH = 800;

type ContinuityListener = (
  snapshot: AssistantContinuitySnapshot | null,
  sourceId: string,
) => void;

let memorySnapshot: AssistantContinuitySnapshot | null = null;
const continuityListeners = new Set<ContinuityListener>();

/**
 * Produces a deterministic, non-reversible scope token for isolating in-tab
 * assistant continuity between accounts and guests without writing raw user IDs
 * or personal data into `sessionStorage`.
 */
export function resolveAccountScope(accountId?: string | null): string {
  const normalized = typeof accountId === "string" ? accountId.trim() : "";
  if (!normalized) {
    return "guest";
  }

  const seeded = `dalilak:ai-continuity:${normalized}`;
  let fnv = 0x811c9dc5;
  let djb = 5381;

  for (let i = 0; i < seeded.length; i += 1) {
    const code = seeded.charCodeAt(i);
    fnv ^= code;
    fnv = Math.imul(fnv, 0x01000193);
    djb = (Math.imul(djb, 33) ^ code) >>> 0;
  }

  const partA = (fnv >>> 0).toString(16).padStart(8, "0");
  const partB = (djb >>> 0).toString(16).padStart(8, "0");
  return `acct:${partA}${partB}`;
}

export function deduplicateRecommendationItems(
  items?: readonly RankedRecommendationItem[] | null,
): RankedRecommendationItem[] {
  if (!items || items.length === 0) return [];
  const seen = new Set<string>();
  const unique: RankedRecommendationItem[] = [];

  for (const item of items) {
    if (!item || typeof item.serviceId !== "string" || !item.serviceId) {
      continue;
    }
    if (seen.has(item.serviceId)) continue;
    seen.add(item.serviceId);
    unique.push(item);
  }

  return unique;
}

export function deduplicateRecommendationResult(
  recommendations?: RecommendationEngineResult | null,
): RecommendationEngineResult | null {
  if (!recommendations) return null;
  return {
    ...recommendations,
    items: deduplicateRecommendationItems(recommendations.items),
  };
}

export function deduplicateProviderResults(
  providers?: CustomerChatResponse["providerResults"],
): NonNullable<CustomerChatResponse["providerResults"]> {
  if (!providers || providers.length === 0) return [];
  const seen = new Set<string>();
  const unique: NonNullable<CustomerChatResponse["providerResults"]> = [];

  for (const provider of providers) {
    if (!provider || typeof provider.id !== "string" || !provider.id) {
      continue;
    }
    if (seen.has(provider.id)) continue;
    seen.add(provider.id);
    unique.push(provider);
  }

  return unique;
}

export function sanitizeMessagesForContinuity(
  messages: readonly UnifiedChatMessage[],
): UnifiedChatMessage[] {
  const sanitized: UnifiedChatMessage[] = [];

  for (const msg of messages) {
    if (!msg || typeof msg.id !== "string") continue;
    if (msg.role !== "user" && msg.role !== "assistant") continue;

    const content = typeof msg.content === "string" ? msg.content : "";
    const recommendations = deduplicateRecommendationResult(
      msg.recommendations,
    );
    const dedupedProviders = deduplicateProviderResults(msg.providerResults);
    const providerResults =
      dedupedProviders.length > 0 ? dedupedProviders : null;

    if (
      msg.role === "assistant" &&
      !content.trim() &&
      !recommendations &&
      !providerResults
    ) {
      continue;
    }

    sanitized.push({
      id: msg.id,
      role: msg.role,
      content,
      isStreaming: false,
      ...(msg.intent ? { intent: msg.intent } : {}),
      ...(msg.searchId !== undefined ? { searchId: msg.searchId } : {}),
      ...(Array.isArray(msg.quickOptions) && msg.quickOptions.length > 0
        ? { quickOptions: msg.quickOptions }
        : {}),
      ...(recommendations ? { recommendations } : { recommendations: null }),
      ...(providerResults ? { providerResults } : { providerResults: null }),
    });
  }

  return sanitized.slice(-MAX_CONTINUITY_MESSAGES);
}

function sanitizeSlots(
  raw?: Partial<CustomerSearchSlots> | null,
): CustomerSearchSlots {
  if (!raw || typeof raw !== "object") {
    return { ...EMPTY_CUSTOMER_SLOTS };
  }
  return {
    ...EMPTY_CUSTOMER_SLOTS,
    ...raw,
  };
}

function sanitizeSnapshots(
  raw?: readonly ChatStateSnapshot[] | null,
): ChatStateSnapshot[] {
  if (!Array.isArray(raw) || raw.length === 0) return [];
  return raw.slice(-MAX_CONTINUITY_SNAPSHOTS).map((snap) => {
    const dedupedProviders = deduplicateProviderResults(snap.providerResults);
    return {
      messages: sanitizeMessagesForContinuity(snap.messages ?? []),
      slots: sanitizeSlots(snap.slots),
      context: snap.context ?? null,
      activeSearchId: snap.activeSearchId ?? null,
      recommendations: deduplicateRecommendationResult(snap.recommendations),
      providerResults: dedupedProviders.length > 0 ? dedupedProviders : null,
    };
  });
}

/**
 * Resolves the single assistant message that owns active service or provider
 * recommendation cards so cards render naturally inline inside the thread
 * without ever duplicating across turns or detached sections.
 */
export function resolveActiveRecommendationMessageIds(
  messages: readonly UnifiedChatMessage[],
  activeSearchId: string | null,
): {
  activeServiceMessageId: string | null;
  activeProviderMessageId: string | null;
} {
  let activeServiceMessageId: string | null = null;
  let activeProviderMessageId: string | null = null;

  if (activeSearchId) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (
        msg &&
        msg.role === "assistant" &&
        msg.searchId === activeSearchId &&
        Boolean(msg.recommendations)
      ) {
        activeServiceMessageId = msg.id;
        break;
      }
    }
  }

  if (!activeServiceMessageId) {
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const msg = messages[i];
      if (
        msg &&
        msg.role === "assistant" &&
        Array.isArray(msg.providerResults) &&
        msg.providerResults.length > 0
      ) {
        activeProviderMessageId = msg.id;
        break;
      }
    }
  }

  return { activeServiceMessageId, activeProviderMessageId };
}

/**
 * Determines whether `/assistant?q=...` should auto-submit on mount without
 * causing duplicate message submissions or unintended API calls on navigation,
 * refresh, back/forward history traversal, or widget-to-workspace handoff.
 */
export function shouldAutoSubmitInitialQuery(params: {
  initialQuery: string;
  messages: readonly UnifiedChatMessage[];
  lastConsumedInitialQuery: string | null;
  phase: "idle" | "thinking" | "searching" | "streaming";
  isHydrated: boolean;
}): boolean {
  const { initialQuery, messages, lastConsumedInitialQuery, phase, isHydrated } =
    params;

  if (!isHydrated || phase !== "idle") return false;

  const normalized = initialQuery.trim();
  if (!normalized) return false;

  if (
    typeof lastConsumedInitialQuery === "string" &&
    lastConsumedInitialQuery.trim() === normalized
  ) {
    return false;
  }

  const alreadyInConversation = messages.some(
    (msg) => msg.role === "user" && msg.content.trim() === normalized,
  );
  if (alreadyInConversation) {
    return false;
  }

  return true;
}

export function hasActiveConversationContent(
  state: Pick<
    AssistantContinuitySnapshot,
    "messages" | "inputValue" | "slots" | "recommendations" | "providerResults"
  >,
): boolean {
  if (state.messages.length > 0) return true;
  if (state.inputValue.trim().length > 0) return true;
  if (state.recommendations) return true;
  if (state.providerResults && state.providerResults.length > 0) return true;
  return Boolean(
    state.slots.needSummary ||
      state.slots.subjectOrSpecialty ||
      state.slots.deliveryType ||
      state.slots.city ||
      state.slots.maxBudget !== null,
  );
}

function getSafeSessionStorage(
  storageOverride?: ContinuityStorageLike | null,
): ContinuityStorageLike | null {
  if (storageOverride !== undefined) {
    return storageOverride;
  }
  if (typeof window === "undefined") {
    return null;
  }
  try {
    return window.sessionStorage;
  } catch {
    return null;
  }
}

function normalizeCandidateSnapshot(
  raw: unknown,
): AssistantContinuitySnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const candidate = raw as Partial<AssistantContinuitySnapshot>;
  if (candidate.version !== ASSISTANT_CONTINUITY_VERSION) return null;
  if (
    typeof candidate.accountScope !== "string" ||
    !candidate.accountScope ||
    typeof candidate.sessionId !== "string" ||
    !candidate.sessionId ||
    typeof candidate.updatedAt !== "number" ||
    !Number.isFinite(candidate.updatedAt) ||
    !Array.isArray(candidate.messages)
  ) {
    return null;
  }

  const locale: Locale = candidate.locale === "en" ? "en" : "ar";
  const dedupedProviders = deduplicateProviderResults(
    candidate.providerResults,
  );

  return {
    version: ASSISTANT_CONTINUITY_VERSION,
    accountScope: candidate.accountScope,
    locale,
    sessionId: candidate.sessionId,
    context: candidate.context ?? null,
    activeSearchId:
      typeof candidate.activeSearchId === "string"
        ? candidate.activeSearchId
        : null,
    messages: sanitizeMessagesForContinuity(candidate.messages),
    slots: sanitizeSlots(candidate.slots),
    recommendations: deduplicateRecommendationResult(candidate.recommendations),
    providerResults: dedupedProviders.length > 0 ? dedupedProviders : null,
    snapshots: sanitizeSnapshots(candidate.snapshots),
    inputValue:
      typeof candidate.inputValue === "string"
        ? candidate.inputValue.slice(0, MAX_CONTINUITY_INPUT_LENGTH)
        : "",
    lastConsumedInitialQuery:
      typeof candidate.lastConsumedInitialQuery === "string" &&
      candidate.lastConsumedInitialQuery.trim().length > 0
        ? candidate.lastConsumedInitialQuery.trim()
        : null,
    updatedAt: candidate.updatedAt,
  };
}

export function clearAssistantContinuityState(options?: {
  sourceId?: string;
  storage?: ContinuityStorageLike | null;
  notify?: boolean;
}): void {
  const storage = getSafeSessionStorage(options?.storage);
  memorySnapshot = null;

  if (storage) {
    try {
      storage.removeItem(ASSISTANT_CONTINUITY_STORAGE_KEY);
    } catch {
      // Ignore storage access errors in restricted browsing contexts
    }
  }

  if (options?.notify !== false) {
    const sourceId = options?.sourceId ?? "";
    for (const listener of continuityListeners) {
      listener(null, sourceId);
    }
  }
}

export function loadAssistantContinuityState(
  expectedAccountScope: string,
  options?: {
    storage?: ContinuityStorageLike | null;
    now?: number;
  },
): AssistantContinuitySnapshot | null {
  const now = options?.now ?? Date.now();
  const storage = getSafeSessionStorage(options?.storage);

  let candidate: AssistantContinuitySnapshot | null = null;

  if (options?.storage === undefined && memorySnapshot) {
    candidate = normalizeCandidateSnapshot(memorySnapshot);
  }

  if (!candidate && storage) {
    try {
      const rawText = storage.getItem(ASSISTANT_CONTINUITY_STORAGE_KEY);
      if (rawText) {
        candidate = normalizeCandidateSnapshot(JSON.parse(rawText));
      }
    } catch {
      clearAssistantContinuityState({
        storage,
        notify: false,
      });
      return null;
    }
  }

  if (!candidate) return null;

  // Enforce TTL and strict account-scope isolation (purge immediately on mismatch)
  if (
    now - candidate.updatedAt > ASSISTANT_CONTINUITY_TTL_MS ||
    candidate.accountScope !== expectedAccountScope
  ) {
    clearAssistantContinuityState({
      storage,
      notify: false,
    });
    return null;
  }

  if (options?.storage === undefined) {
    memorySnapshot = candidate;
  }

  return candidate;
}

export function saveAssistantContinuityState(
  input: Omit<AssistantContinuitySnapshot, "version" | "updatedAt">,
  options?: {
    sourceId?: string;
    storage?: ContinuityStorageLike | null;
    now?: number;
  },
): AssistantContinuitySnapshot {
  const now = options?.now ?? Date.now();
  const storage = getSafeSessionStorage(options?.storage);
  const dedupedProviders = deduplicateProviderResults(input.providerResults);

  const normalized: AssistantContinuitySnapshot = {
    version: ASSISTANT_CONTINUITY_VERSION,
    accountScope: input.accountScope,
    locale: input.locale,
    sessionId: input.sessionId,
    context: input.context ?? null,
    activeSearchId: input.activeSearchId ?? null,
    messages: sanitizeMessagesForContinuity(input.messages),
    slots: sanitizeSlots(input.slots),
    recommendations: deduplicateRecommendationResult(input.recommendations),
    providerResults: dedupedProviders.length > 0 ? dedupedProviders : null,
    snapshots: sanitizeSnapshots(input.snapshots),
    inputValue: input.inputValue.slice(0, MAX_CONTINUITY_INPUT_LENGTH),
    lastConsumedInitialQuery:
      typeof input.lastConsumedInitialQuery === "string" &&
      input.lastConsumedInitialQuery.trim().length > 0
        ? input.lastConsumedInitialQuery.trim()
        : null,
    updatedAt: now,
  };

  if (options?.storage === undefined) {
    memorySnapshot = normalized;
  }

  if (storage) {
    try {
      storage.setItem(
        ASSISTANT_CONTINUITY_STORAGE_KEY,
        JSON.stringify(normalized),
      );
    } catch {
      // Fallback: drop undo snapshots if sessionStorage quota is tight
      try {
        const compact: AssistantContinuitySnapshot = {
          ...normalized,
          snapshots: [],
          messages: normalized.messages.slice(-20),
        };
        storage.setItem(
          ASSISTANT_CONTINUITY_STORAGE_KEY,
          JSON.stringify(compact),
        );
      } catch {
        // Ignore quota errors gracefully; in-memory state still works in-SPA
      }
    }
  }

  const sourceId = options?.sourceId ?? "";
  for (const listener of continuityListeners) {
    listener(normalized, sourceId);
  }

  return normalized;
}

export function subscribeAssistantContinuity(
  listener: ContinuityListener,
): () => void {
  continuityListeners.add(listener);
  return () => {
    continuityListeners.delete(listener);
  };
}

export function __resetAssistantContinuityForTests(): void {
  memorySnapshot = null;
  continuityListeners.clear();
}
