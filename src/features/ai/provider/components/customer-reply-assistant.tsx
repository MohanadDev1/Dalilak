"use client";

import * as React from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Info,
  Loader2,
  MessageSquareText,
  Sparkles,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { postAiEndpoint } from "@/features/ai/lib/ai-client-fetch";
import type { ReplySuggestResult } from "@/features/ai/provider/schemas";
import type { Locale } from "@/types";

export interface ProviderReplyServiceOption {
  id: string;
  titleAr: string;
  titleEn?: string | null;
}

export interface CustomerReplyAssistantProps {
  locale: Locale;
  requestId?: string;
  serviceId?: string;
  services?: readonly ProviderReplyServiceOption[];
  initialCustomerMessage?: string;
}

/**
 * Provider Customer Reply Assistant.
 * Grounded strictly in the provider's real Dalilak service data.
 * Never auto-sends any reply; providers can edit and copy the drafted response.
 */
export function CustomerReplyAssistant({
  locale,
  requestId,
  serviceId: fixedServiceId,
  services = [],
  initialCustomerMessage = "",
}: CustomerReplyAssistantProps) {
  const tAi = useTranslations("Ai");

  const [selectedServiceId, setSelectedServiceId] = React.useState<string>(
    fixedServiceId ?? services[0]?.id ?? "",
  );
  const [customerMessage, setCustomerMessage] = React.useState(
    initialCustomerMessage,
  );
  const [tone, setTone] = React.useState<"professional" | "friendly" | "concise">(
    "professional",
  );
  const [isLoading, setIsLoading] = React.useState(false);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<ReplySuggestResult | null>(null);
  const [editableReply, setEditableReply] = React.useState("");
  const [copied, setCopied] = React.useState(false);

  const handleDraftReply = async () => {
    const trimmed = customerMessage.trim();
    if (trimmed.length < 3 || isLoading) return;

    setIsLoading(true);
    setErrorMessage(null);
    setCopied(false);

    const res = await postAiEndpoint<ReplySuggestResult>(
      "/api/ai/provider/suggest-reply",
      {
        locale,
        ...(requestId ? { requestId } : {}),
        ...(fixedServiceId || selectedServiceId
          ? { serviceId: fixedServiceId || selectedServiceId }
          : {}),
        customerMessage: trimmed,
        tone,
      },
      locale,
    );

    setIsLoading(false);

    if (!res.success) {
      setErrorMessage(res.error.message);
      return;
    }

    setResult(res.data);
    setEditableReply(res.data.suggestedReply);
  };

  const handleCopy = async () => {
    if (!editableReply.trim()) return;
    try {
      await navigator.clipboard.writeText(editableReply);
      setCopied(true);
      setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  return (
    <Card className="border-brand/25 bg-card shadow-xs">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2.5">
            <div className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-brand-subtle text-brand-text">
              <MessageSquareText className="size-4" aria-hidden="true" />
            </div>
            <div>
              <CardTitle className="text-sm sm:text-base">
                {tAi("provider.replyAssistant.title")}
              </CardTitle>
              <CardDescription className="text-xs">
                {tAi("provider.replyAssistant.subtitle")}
              </CardDescription>
            </div>
          </div>
          <Badge variant="brand" className="text-[11px]">
            {tAi("common.aiBadge")}
          </Badge>
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          {!fixedServiceId && services.length > 0 && (
            <div className="space-y-1.5">
              <Label htmlFor="ai-reply-service" className="text-xs">
                {tAi("provider.replyAssistant.serviceLabel")}
              </Label>
              <Select
                value={selectedServiceId}
                onValueChange={setSelectedServiceId}
              >
                <SelectTrigger id="ai-reply-service" className="h-9 text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {services.map((svc) => (
                    <SelectItem key={svc.id} value={svc.id}>
                      {locale === "ar"
                        ? svc.titleAr
                        : svc.titleEn || svc.titleAr}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="ai-reply-tone" className="text-xs">
              {tAi("provider.replyAssistant.toneLabel")}
            </Label>
            <Select
              value={tone}
              onValueChange={(v) =>
                setTone(v as "professional" | "friendly" | "concise")
              }
            >
              <SelectTrigger id="ai-reply-tone" className="h-9 text-xs">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="professional">
                  {tAi("provider.replyAssistant.tones.professional")}
                </SelectItem>
                <SelectItem value="friendly">
                  {tAi("provider.replyAssistant.tones.friendly")}
                </SelectItem>
                <SelectItem value="concise">
                  {tAi("provider.replyAssistant.tones.concise")}
                </SelectItem>
              </SelectContent>
            </Select>
          </div>
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="ai-customer-inquiry" className="text-xs">
            {tAi("provider.replyAssistant.inquiryLabel")}
          </Label>
          <Textarea
            id="ai-customer-inquiry"
            rows={3}
            value={customerMessage}
            onChange={(e) => setCustomerMessage(e.target.value)}
            placeholder={tAi("provider.replyAssistant.inquiryPlaceholder")}
            maxLength={1500}
          />
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[11px] text-muted-foreground">
            {tAi("provider.replyAssistant.manualSendNotice")}
          </span>

          <Button
            type="button"
            variant="brand"
            size="sm"
            disabled={isLoading || customerMessage.trim().length < 3}
            onClick={() => void handleDraftReply()}
            className="gap-1.5"
          >
            {isLoading ? (
              <>
                <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                <span>{tAi("states.analyzing")}</span>
              </>
            ) : (
              <>
                <Sparkles className="size-3.5" aria-hidden="true" />
                <span>{tAi("provider.replyAssistant.generateButton")}</span>
              </>
            )}
          </Button>
        </div>

        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription className="text-xs">{errorMessage}</AlertDescription>
          </Alert>
        )}

        {result && (
          <div className="space-y-3 rounded-xl border border-brand/25 bg-surface/75 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">
                {tAi("provider.replyAssistant.draftLabel")}
              </span>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => void handleCopy()}
                className="h-7 gap-1.5 text-xs"
              >
                {copied ? (
                  <>
                    <Check className="size-3.5 text-brand" aria-hidden="true" />
                    <span>{tAi("provider.replyAssistant.copiedButton")}</span>
                  </>
                ) : (
                  <>
                    <Copy className="size-3.5" aria-hidden="true" />
                    <span>{tAi("provider.replyAssistant.copyButton")}</span>
                  </>
                )}
              </Button>
            </div>

            <Textarea
              rows={4}
              value={editableReply}
              onChange={(e) => setEditableReply(e.target.value)}
              aria-label={tAi("provider.replyAssistant.draftLabel")}
            />

            {result.usedFacts.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-medium text-muted-foreground">
                  {tAi("provider.replyAssistant.usedFactsLabel")}:
                </span>
                {result.usedFacts.map((fact) => (
                  <Badge key={fact} variant="secondary" className="text-[10px]">
                    {fact}
                  </Badge>
                ))}
              </div>
            )}

            {result.missingDetailsNote && (
              <Alert variant="info" className="py-2.5">
                <Info className="size-4" aria-hidden="true" />
                <AlertDescription className="text-xs">
                  {result.missingDetailsNote}
                </AlertDescription>
              </Alert>
            )}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
