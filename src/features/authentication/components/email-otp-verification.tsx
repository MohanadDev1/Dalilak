"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Clock,
  MailCheck,
  RefreshCw,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { ActionLoadingBanner } from "@/components/shared/action-loading-banner";
import { FormFieldError } from "@/components/shared/form-field-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { focusInvalidElement } from "@/lib/form-validation";
import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import { startNavigationProgress } from "@/lib/navigation-progress";
import { useRouter } from "@/lib/i18n/navigation";
import { cn } from "@/lib/utils";
import type { Locale } from "@/types";
import { resendEmailOtpAction, verifyEmailOtpAction } from "../actions";
import {
  AUTH_ERROR_CODES,
  OTP_DEFAULT_EXPIRY_MINUTES,
  OTP_LENGTH,
  OTP_RESEND_COOLDOWN_SECONDS,
} from "../constants";
import type { EmailOtpFlowMode } from "../types";

export interface EmailOtpVerificationProps {
  email: string;
  mode: EmailOtpFlowMode;
  locale: Locale;
  nextPath?: string;
  initialSent?: boolean;
  onBack?: () => void;
}

type OtpDeliveryState =
  | "idle"
  | "sending"
  | "sent"
  | "send_failed"
  | "invalid_code"
  | "expired_code"
  | "verified";

const ARABIC_INDIC_DIGIT_MAP: Record<string, string> = {
  "٠": "0",
  "١": "1",
  "٢": "2",
  "٣": "3",
  "٤": "4",
  "٥": "5",
  "٦": "6",
  "٧": "7",
  "٨": "8",
  "٩": "9",
  "۰": "0",
  "۱": "1",
  "۲": "2",
  "۳": "3",
  "۴": "4",
  "۵": "5",
  "۶": "6",
  "۷": "7",
  "۸": "8",
  "۹": "9",
};

function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩۰-۹]/g, (ch) => ARABIC_INDIC_DIGIT_MAP[ch] ?? "")
    .replace(/\D/g, "");
}

export function EmailOtpVerification({
  email,
  mode,
  locale,
  nextPath,
  initialSent = true,
  onBack,
}: EmailOtpVerificationProps) {
  const tAuth = useTranslations("Authentication");
  const tVal = useTranslations("Validation");
  const router = useRouter();

  const [digits, setDigits] = React.useState<string[]>(() =>
    Array.from({ length: OTP_LENGTH }, () => ""),
  );
  const inputRefs = React.useRef<Array<HTMLInputElement | null>>([]);

  const [deliveryState, setDeliveryState] = React.useState<OtpDeliveryState>(
    initialSent ? "sent" : "idle",
  );
  const [statusMessage, setStatusMessage] = React.useState<string | null>(null);
  const [fieldError, setFieldError] = React.useState<string | null>(null);
  const [isVerifying, setIsVerifying] = React.useState(false);

  const [sentAt, setSentAt] = React.useState<number | undefined>(() =>
    initialSent ? Date.now() : undefined,
  );
  const [cooldownLeft, setCooldownLeft] = React.useState<number>(() =>
    initialSent ? OTP_RESEND_COOLDOWN_SECONDS : 0,
  );
  const [expirySecondsLeft, setExpirySecondsLeft] = React.useState<number>(() =>
    initialSent ? OTP_DEFAULT_EXPIRY_MINUTES * 60 : 0,
  );

  // Focus first OTP box on mount when code has already been sent
  React.useEffect(() => {
    if (initialSent) {
      inputRefs.current[0]?.focus();
    }
  }, [initialSent]);

  // Cooldown timer for resend button
  React.useEffect(() => {
    if (cooldownLeft <= 0) return;
    const timer = window.setInterval(() => {
      setCooldownLeft((prev) => (prev <= 1 ? 0 : prev - 1));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [cooldownLeft]);

  // Validity window countdown so expired codes automatically surface the clear expired state
  React.useEffect(() => {
    if (!sentAt || expirySecondsLeft <= 0) return;
    const timer = window.setInterval(() => {
      setExpirySecondsLeft((prev) => {
        if (prev <= 1) {
          setDeliveryState((curr) =>
            curr === "verified" ? curr : "expired_code",
          );
          setStatusMessage(tAuth("errors.otpExpired"));
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sentAt, expirySecondsLeft, tAuth]);

  const clearDigits = React.useCallback(() => {
    setDigits(Array.from({ length: OTP_LENGTH }, () => ""));
  }, []);

  const focusBox = React.useCallback((index: number) => {
    const clamped = Math.max(0, Math.min(OTP_LENGTH - 1, index));
    inputRefs.current[clamped]?.focus();
    inputRefs.current[clamped]?.select();
  }, []);

  const isDisabled =
    isVerifying ||
    deliveryState === "sending" ||
    deliveryState === "verified";

  const handleDigitChange = (index: number, rawValue: string) => {
    if (isDisabled) return;
    const cleaned = normalizeDigits(rawValue);
    if (fieldError) setFieldError(null);

    if (!cleaned) {
      setDigits((prev) => {
        const next = [...prev];
        next[index] = "";
        return next;
      });
      return;
    }

    // Handle multi-digit input (e.g. mobile OS SMS/email OTP autofill or paste into a box)
    if (cleaned.length > 1) {
      const slice = cleaned.slice(0, OTP_LENGTH);
      setDigits((prev) => {
        const next = [...prev];
        if (slice.length === OTP_LENGTH) {
          for (let i = 0; i < OTP_LENGTH; i += 1) {
            next[i] = slice[i] ?? "";
          }
        } else {
          for (let i = 0; i < slice.length && index + i < OTP_LENGTH; i += 1) {
            next[index + i] = slice[i] ?? "";
          }
        }
        return next;
      });
      const nextFocus =
        slice.length === OTP_LENGTH
          ? OTP_LENGTH - 1
          : Math.min(OTP_LENGTH - 1, index + slice.length);
      focusBox(nextFocus);
      return;
    }

    setDigits((prev) => {
      const next = [...prev];
      next[index] = cleaned;
      return next;
    });

    if (index < OTP_LENGTH - 1) {
      focusBox(index + 1);
    }
  };

  const handleKeyDown = (
    index: number,
    e: React.KeyboardEvent<HTMLInputElement>,
  ) => {
    if (isDisabled) return;

    if (e.key === "Backspace") {
      if (digits[index]) {
        e.preventDefault();
        setDigits((prev) => {
          const next = [...prev];
          next[index] = "";
          return next;
        });
      } else if (index > 0) {
        e.preventDefault();
        setDigits((prev) => {
          const next = [...prev];
          next[index - 1] = "";
          return next;
        });
        focusBox(index - 1);
      }
      return;
    }

    if (e.key === "ArrowLeft") {
      e.preventDefault();
      focusBox(index - 1);
      return;
    }

    if (e.key === "ArrowRight") {
      e.preventDefault();
      focusBox(index + 1);
    }
  };

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    if (isDisabled) return;
    const pastedText = e.clipboardData.getData("text");
    const cleaned = normalizeDigits(pastedText).slice(0, OTP_LENGTH);
    if (!cleaned) return;

    e.preventDefault();
    if (fieldError) setFieldError(null);

    const next = Array.from({ length: OTP_LENGTH }, (_, i) => cleaned[i] ?? "");
    setDigits(next);
    focusBox(Math.min(OTP_LENGTH - 1, Math.max(0, cleaned.length - 1)));
  };

  const actionLockRef = React.useRef(false);

  const handleSendOrResend = async () => {
    if (
      actionLockRef.current ||
      cooldownLeft > 0 ||
      deliveryState === "sending" ||
      isVerifying
    ) {
      return;
    }

    actionLockRef.current = true;
    setFieldError(null);
    setStatusMessage(null);
    setDeliveryState("sending");

    try {
      const result = await resendEmailOtpAction(
        {
          email,
          mode,
          next: nextPath,
        },
        locale,
      );

      if (!result.success) {
        setDeliveryState("send_failed");
        setStatusMessage(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: tAuth("errors.otpSendFailed"),
          }),
        );
        return;
      }

      const now = Date.now();
      setSentAt(now);
      clearDigits();
      setCooldownLeft(result.data.cooldownSeconds);
      setExpirySecondsLeft(result.data.expiryMinutes * 60);
      setDeliveryState("sent");
      setStatusMessage(
        tAuth(
          mode === "recovery"
            ? "otp.recoverySentDescription"
            : "otp.sentDescription",
          {
            email: result.data.email,
            minutes: result.data.expiryMinutes,
          },
        ),
      );
      window.requestAnimationFrame(() => focusBox(0));
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "EmailOtpVerification.resend",
      });
      setDeliveryState("send_failed");
      setStatusMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tAuth("errors.otpSendFailed"),
        }),
      );
    } finally {
      actionLockRef.current = false;
    }
  };

  const handleVerifySubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (actionLockRef.current || isVerifying || deliveryState === "verified") {
      return;
    }
    setFieldError(null);

    const normalizedCode = normalizeDigits(digits.join(""));
    if (!normalizedCode) {
      setFieldError(tVal("otpRequired"));
      focusInvalidElement(inputRefs.current[0] ?? null);
      return;
    }
    if (normalizedCode.length !== OTP_LENGTH) {
      setFieldError(tVal("otpInvalidFormat"));
      const firstEmpty = digits.findIndex((d) => !d);
      const targetIdx = firstEmpty >= 0 ? firstEmpty : OTP_LENGTH - 1;
      focusInvalidElement(inputRefs.current[targetIdx] ?? null);
      return;
    }

    actionLockRef.current = true;
    setIsVerifying(true);
    try {
      const result = await verifyEmailOtpAction(
        {
          email,
          token: normalizedCode,
          mode,
          next: nextPath,
        },
        locale,
      );

      if (!result.success) {
        const safeMessage = resolveUserFacingErrorMessage(result.error, locale, {
          domainMessage: result.error.message,
          fallback: tAuth("errors.genericError"),
        });
        if (result.error.code === AUTH_ERROR_CODES.OTP_EXPIRED) {
          setDeliveryState("expired_code");
          setStatusMessage(safeMessage);
        } else if (result.error.code === AUTH_ERROR_CODES.OTP_INVALID) {
          setDeliveryState("invalid_code");
          setStatusMessage(safeMessage);
        } else {
          setDeliveryState("send_failed");
          setStatusMessage(safeMessage);
        }
        return;
      }

      setDeliveryState("verified");
      const redirectLabel =
        mode === "recovery"
          ? tAuth("loading.redirectingToReset")
          : tAuth("redirectingToAccount");
      setStatusMessage(
        mode === "recovery"
          ? tAuth("otp.verifiedRecoveryRedirecting")
          : tAuth("otp.verifiedRedirecting"),
      );
      startNavigationProgress(redirectLabel);
      router.push(result.data.redirectTo);
      router.refresh();
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "EmailOtpVerification.verify",
      });
      setDeliveryState("send_failed");
      setStatusMessage(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: tAuth("errors.genericError"),
        }),
      );
    } finally {
      actionLockRef.current = false;
      setIsVerifying(false);
    }
  };

  const BackIcon = locale === "ar" ? ArrowRight : ArrowLeft;
  const remainingMinutes = Math.max(1, Math.ceil(expirySecondsLeft / 60));
  const isCodeComplete = digits.every((d) => /^\d$/.test(d));
  const isOtpRedirecting = deliveryState === "verified";
  const isOtpProgressActive =
    deliveryState === "sending" || isVerifying || isOtpRedirecting;

  return (
    <div data-otp-verification="true" className="space-y-4">
      {/* Engaging Multi-Stage Progress Banner while Sending, Verifying, or Redirecting */}
      <ActionLoadingBanner
        active={isOtpProgressActive}
        phase={
          isOtpRedirecting
            ? "redirecting"
            : deliveryState === "sending"
              ? "sending"
              : "verifying"
        }
        title={
          isOtpRedirecting
            ? tAuth("otp.verifiedTitle")
            : deliveryState === "sending"
              ? tAuth("otp.sendingTitle")
              : tAuth("loading.otpVerifyingTitle")
        }
        description={
          isOtpRedirecting
            ? mode === "recovery"
              ? tAuth("otp.verifiedRecoveryRedirecting")
              : tAuth("otp.verifiedRedirecting")
            : deliveryState === "sending"
              ? tAuth("otp.sendingDescription", { email })
              : tAuth("loading.otpVerifyingDesc")
        }
        steps={
          deliveryState === "sending"
            ? undefined
            : [
                {
                  label: tAuth("loading.otpStepCheck"),
                  state: isOtpRedirecting ? "done" : "active",
                },
                {
                  label: tAuth("loading.otpStepSession"),
                  state: isOtpRedirecting ? "active" : "pending",
                },
              ]
        }
      />

      {/* Status Banner: Explicitly reflects Idle / Sent / Invalid / Expired / Send Failed */}
      {deliveryState === "idle" && !isVerifying && (
        <Alert variant="info" data-otp-state="idle">
          <MailCheck aria-hidden="true" />
          <AlertTitle>{tAuth("otp.unconfirmedPromptTitle")}</AlertTitle>
          <AlertDescription>
            {tAuth("otp.unconfirmedPromptDescription", { email })}
          </AlertDescription>
        </Alert>
      )}

      {deliveryState === "sent" && !isVerifying && (
        <Alert variant="success" data-otp-state="sent">
          <MailCheck aria-hidden="true" />
          <AlertTitle>{tAuth("otp.sentTitle")}</AlertTitle>
          <AlertDescription>
            {statusMessage ??
              tAuth(
                mode === "recovery"
                  ? "otp.recoverySentDescription"
                  : "otp.sentDescription",
                {
                  email,
                  minutes: OTP_DEFAULT_EXPIRY_MINUTES,
                },
              )}
          </AlertDescription>
        </Alert>
      )}

      {deliveryState === "invalid_code" && !isVerifying && (
        <Alert variant="destructive" data-otp-state="invalid">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>{tAuth("otp.invalidTitle")}</AlertTitle>
          <AlertDescription>
            {statusMessage ?? tAuth("errors.otpInvalid")}
          </AlertDescription>
        </Alert>
      )}

      {deliveryState === "expired_code" && !isVerifying && (
        <Alert variant="destructive" data-otp-state="expired">
          <Clock aria-hidden="true" />
          <AlertTitle>{tAuth("otp.expiredTitle")}</AlertTitle>
          <AlertDescription>
            {statusMessage ?? tAuth("errors.otpExpired")}
          </AlertDescription>
        </Alert>
      )}

      {deliveryState === "send_failed" && !isVerifying && (
        <Alert variant="destructive" data-otp-state="send_failed">
          <AlertCircle aria-hidden="true" />
          <AlertTitle>{tAuth("otp.sendFailedTitle")}</AlertTitle>
          <AlertDescription>
            {statusMessage ?? tAuth("errors.otpSendFailed")}
          </AlertDescription>
        </Alert>
      )}

      {/* 4-Digit Dedicated OTP Boxes Form */}
      <form onSubmit={handleVerifySubmit} noValidate className="space-y-4">
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="auth-otp-digit-0" required>
              {tAuth("otp.codeLabel")}
            </Label>
            {sentAt && expirySecondsLeft > 0 && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Clock className="size-3" aria-hidden="true" />
                <span>
                  {tAuth("otp.validityCountdown", {
                    minutes: remainingMinutes,
                  })}
                </span>
              </span>
            )}
          </div>

          <div
            dir="ltr"
            role="group"
            aria-label={tAuth("otp.codeLabel")}
            data-otp-digits-group="true"
            className="grid grid-cols-4 gap-3 sm:gap-3.5"
          >
            {digits.map((digit, idx) => (
              <input
                key={idx}
                ref={(el) => {
                  inputRefs.current[idx] = el;
                }}
                id={`auth-otp-digit-${idx}`}
                name={`otp-${idx}`}
                type="text"
                inputMode="numeric"
                pattern="[0-9]*"
                autoComplete={idx === 0 ? "one-time-code" : "off"}
                maxLength={OTP_LENGTH}
                value={digit}
                placeholder="•"
                disabled={isDisabled}
                aria-required="true"
                aria-label={tAuth("otp.digitLabel", {
                  index: idx + 1,
                  total: OTP_LENGTH,
                })}
                aria-invalid={
                  Boolean(fieldError) || deliveryState === "invalid_code"
                }
                aria-describedby={
                  fieldError ? "auth-otp-code-error" : "auth-otp-hint"
                }
                data-otp-digit-index={idx}
                onChange={(e) => handleDigitChange(idx, e.target.value)}
                onKeyDown={(e) => handleKeyDown(idx, e)}
                onPaste={handlePaste}
                onFocus={(e) => e.currentTarget.select()}
                className={cn(
                  "h-14 w-full scroll-mt-28 rounded-xl border bg-background text-center font-mono text-2xl font-bold text-foreground shadow-2xs transition-[border-color,box-shadow,background-color] duration-150 placeholder:text-muted-foreground/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50",
                  fieldError || deliveryState === "invalid_code"
                    ? "border-destructive focus-visible:ring-destructive/40"
                    : digit
                      ? "border-brand/60 bg-brand-subtle/25"
                      : "border-input hover:border-brand/40",
                )}
              />
            ))}
          </div>

          {fieldError ? (
            <FormFieldError id="auth-otp-code-error" message={fieldError} />
          ) : (
            <p id="auth-otp-hint" className="text-xs text-muted-foreground">
              {tAuth("otp.codeHint", {
                length: OTP_LENGTH,
                minutes: OTP_DEFAULT_EXPIRY_MINUTES,
              })}
            </p>
          )}
        </div>

        <Button
          type="submit"
          className="w-full"
          isLoading={isVerifying || isOtpRedirecting}
          disabled={isDisabled || !isCodeComplete}
        >
          {isOtpRedirecting
            ? mode === "recovery"
              ? tAuth("loading.redirectingToReset")
              : tAuth("redirectingToAccount")
            : isVerifying
              ? tAuth("otp.verifyingButton")
              : mode === "recovery"
                ? tAuth("otp.verifyRecoveryButton")
                : tAuth("otp.verifyButton")}
        </Button>
      </form>

      {/* Resend & Change Email Controls */}
      <div className="flex flex-col gap-2 pt-1">
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="w-full gap-1.5"
          onClick={handleSendOrResend}
          disabled={
            cooldownLeft > 0 ||
            deliveryState === "sending" ||
            isVerifying ||
            deliveryState === "verified"
          }
        >
          <RefreshCw
            className={`size-3.5 ${deliveryState === "sending" ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          <span>
            {deliveryState === "sending"
              ? tAuth("otp.sendingTitle")
              : cooldownLeft > 0
                ? tAuth("otp.resendCooldown", { seconds: cooldownLeft })
                : deliveryState === "idle"
                  ? tAuth("otp.sendCodeButton")
                  : tAuth("otp.resendButton")}
          </span>
        </Button>

        {onBack && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="w-full gap-1.5 text-muted-foreground hover:text-foreground"
            onClick={onBack}
            disabled={isVerifying || deliveryState === "sending"}
          >
            <BackIcon className="size-3.5" aria-hidden="true" />
            <span>{tAuth("tryDifferentEmail")}</span>
          </Button>
        )}
      </div>
    </div>
  );
}
