import type {
  DeadlineUrgencyState,
  ExtendableDeadlineStageType,
  RequestDeadlineExtensionItem,
  RequestDeadlineSnapshot,
  TransactionDeadlineStageType,
} from "@/types/deadline";
import type { Locale } from "@/types";
import type { RequestActorRole } from "@/types/request-status";
import type { OrderStepId } from "../lib/order-steps";

export const EXTENDABLE_STAGE_TYPES: ReadonlySet<TransactionDeadlineStageType> =
  new Set<ExtendableDeadlineStageType>([
    "customer_payment",
    "service_execution",
    "delivery_review",
    "revision_delivery",
  ]);

/**
 * Maps an authoritative transaction deadline stage to the corresponding
 * 6-stage order UI step so countdowns and `DeadlineExtensionPanel` render
 * directly inside the currently eligible stage.
 */
export function resolveDeadlineStageOrderStep(
  stageType: TransactionDeadlineStageType | null | undefined,
): OrderStepId | null {
  switch (stageType) {
    case "provider_response":
      return "request";
    case "customer_payment":
    case "provider_payment_review":
      return "payment";
    case "service_execution":
    case "revision_delivery":
      return "execution";
    case "delivery_review":
      return "receipt";
    default:
      return null;
  }
}

export interface ComputedCountdownState {
  urgency: DeadlineUrgencyState;
  remainingMs: number;
  overdueMs: number;
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
  isPaused: boolean;
  isOverdue: boolean;
}

/**
 * Computes the signed clock offset (`serverNowMs - clientNowMs`) so local
 * visual countdowns stay immune to client device clock tampering or drift.
 */
export function computeServerClockOffsetMs(
  serverNowIso: string,
  clientNowMs: number = Date.now(),
): number {
  const serverMs = Date.parse(serverNowIso);
  if (!Number.isFinite(serverMs)) return 0;
  return serverMs - clientNowMs;
}

/**
 * Computes the authoritative visual countdown state using server-synchronized
 * time (`clientNowMs + clockOffsetMs`), never trusting raw device clocks.
 */
export function computeServerSyncedCountdown(params: {
  stageDeadlineAt: string | null;
  deadlinePausedAt: string | null;
  deadlineRemainingSeconds: number | null;
  reminderBeforeHours?: number;
  clockOffsetMs?: number;
  clientNowMs?: number;
}): ComputedCountdownState | null {
  const {
    stageDeadlineAt,
    deadlinePausedAt,
    deadlineRemainingSeconds,
    reminderBeforeHours = 24,
    clockOffsetMs = 0,
    clientNowMs = Date.now(),
  } = params;

  if (!stageDeadlineAt) {
    return null;
  }

  // Paused under active dispute hold -> freeze remaining time cleanly
  if (deadlinePausedAt) {
    const frozenMs = Math.max(0, (deadlineRemainingSeconds ?? 0) * 1000);
    const parts = splitMilliseconds(frozenMs);
    return {
      urgency: "paused",
      remainingMs: frozenMs,
      overdueMs: 0,
      ...parts,
      isPaused: true,
      isOverdue: false,
    };
  }

  const deadlineMs = Date.parse(stageDeadlineAt);
  if (!Number.isFinite(deadlineMs)) {
    return null;
  }

  const synchronizedNowMs = clientNowMs + clockOffsetMs;
  const diffMs = deadlineMs - synchronizedNowMs;

  if (diffMs <= 0) {
    const overdueMs = Math.abs(diffMs);
    const parts = splitMilliseconds(overdueMs);
    return {
      urgency: "overdue",
      remainingMs: 0,
      overdueMs,
      ...parts,
      isPaused: false,
      isOverdue: true,
    };
  }

  const warningWindowMs = Math.max(1, reminderBeforeHours) * 60 * 60 * 1000;
  const parts = splitMilliseconds(diffMs);
  return {
    urgency: diffMs <= warningWindowMs ? "warning" : "normal",
    remainingMs: diffMs,
    overdueMs: 0,
    ...parts,
    isPaused: false,
    isOverdue: false,
  };
}

export function splitMilliseconds(ms: number): {
  days: number;
  hours: number;
  minutes: number;
  seconds: number;
} {
  const totalSeconds = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(totalSeconds / 86400);
  const hours = Math.floor((totalSeconds % 86400) / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return { days, hours, minutes, seconds };
}

/**
 * Formats an authoritative UTC timestamp cleanly in the user's locale and
 * browser/configured timezone without losing precision.
 */
export function formatLocalizedDeadlineTimestamp(
  iso: string | null | undefined,
  locale: Locale,
  timeZone?: string,
): string {
  if (!iso) return "—";
  const date = new Date(iso);
  if (!Number.isFinite(date.getTime())) return iso;
  try {
    return new Intl.DateTimeFormat(locale === "ar" ? "ar-YE" : "en-US", {
      dateStyle: "medium",
      timeStyle: "short",
      ...(timeZone ? { timeZone } : {}),
    }).format(date);
  } catch {
    return iso;
  }
}

/**
 * Pure domain guard: checks whether `actorRole` is eligible to request a
 * deadline extension on the current stage (never unilateral — always requires
 * counterparty approval).
 */
export function canActorRequestStageExtension(params: {
  snapshot: RequestDeadlineSnapshot;
  actorRole: RequestActorRole;
  hasActiveDispute: boolean;
}): boolean {
  const { snapshot, actorRole, hasActiveDispute } = params;
  if (hasActiveDispute || snapshot.deadlinePausedAt) return false;
  if (!snapshot.currentStageType || !snapshot.stageDeadlineAt) return false;
  if (!EXTENDABLE_STAGE_TYPES.has(snapshot.currentStageType)) return false;
  if (snapshot.deadlineExtensionsUsed >= snapshot.maxExtensionsAllowed) {
    return false;
  }
  const hasPending = snapshot.extensions.some(
    (e) => e.status === "pending_approval",
  );
  if (hasPending) return false;

  if (
    snapshot.currentStageType === "service_execution" ||
    snapshot.currentStageType === "revision_delivery"
  ) {
    return actorRole === "provider";
  }

  return actorRole === "customer";
}

/**
 * Pure domain guard: strictly enforces that ONLY the counterparty (never the
 * requester) may approve or reject a pending deadline extension request.
 */
export function canActorRespondToExtension(params: {
  extension: RequestDeadlineExtensionItem;
  actorUserId: string;
  actorRole: RequestActorRole;
  hasActiveDispute: boolean;
}): boolean {
  const { extension, actorUserId, actorRole, hasActiveDispute } = params;
  if (hasActiveDispute) return false;
  if (extension.status !== "pending_approval") return false;
  if (extension.requestedBy === actorUserId) return false;
  return extension.requestedByRole !== actorRole;
}
