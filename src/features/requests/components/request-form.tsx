"use client";

import * as React from "react";
import { AlertCircle, MapPin, Send } from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Alert,
  AlertDescription,
  Button,
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
  Textarea,
} from "@/components/ui";
import type { Locale } from "@/types";
import type {
  ServiceRequest,
  ServiceRequestDeliveryType,
} from "@/types/service-request";
import { createServiceRequestAction } from "../actions/request-actions";
import {
  MAX_REQUEST_DESC_LENGTH,
  MIN_REQUEST_DESC_LENGTH,
} from "../lib/request-validation";
import { RequestConfirmation } from "./request-confirmation";

export interface RequestFormProps {
  serviceId: string;
  providerId: string;
  supportedDeliveryType?: ServiceRequestDeliveryType;
  defaultLocation?: string;
  locale?: Locale;
  onSuccess?: (request: ServiceRequest) => void;
  onCancel?: () => void;
}

export function RequestForm({
  serviceId,
  providerId,
  supportedDeliveryType = "in_person",
  defaultLocation = "",
  locale = "ar",
  onSuccess,
  onCancel,
}: RequestFormProps) {
  const tReq = useTranslations("Requests");

  const [submittedRequest, setSubmittedRequest] =
    React.useState<ServiceRequest | null>(null);
  const [description, setDescription] = React.useState("");
  const [deliveryType, setDeliveryType] =
    React.useState<ServiceRequestDeliveryType>(
      supportedDeliveryType === "both" ? "in_person" : supportedDeliveryType,
    );
  const [location, setLocation] = React.useState(defaultLocation);

  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [generalError, setGeneralError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<Record<string, string>>({});

  const isLocationRequired = deliveryType === "in_person" || deliveryType === "both";

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setGeneralError(null);
    setFieldErrors({});

    const errors: Record<string, string> = {};

    const trimmedDesc = description.trim();
    if (!trimmedDesc) {
      errors.description = tReq("validation.descriptionRequired");
    } else if (trimmedDesc.length < MIN_REQUEST_DESC_LENGTH) {
      errors.description = tReq("validation.descriptionMinLength", {
        min: MIN_REQUEST_DESC_LENGTH,
      });
    } else if (trimmedDesc.length > MAX_REQUEST_DESC_LENGTH) {
      errors.description = tReq("validation.descriptionMaxLength", {
        max: MAX_REQUEST_DESC_LENGTH,
      });
    }

    const trimmedLoc = location.trim();
    if (isLocationRequired && (!trimmedLoc || trimmedLoc.length < 2)) {
      errors.location = tReq("locationRequiredError");
    }

    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    try {
      setIsSubmitting(true);
      const res = await createServiceRequestAction(
        {
          service_id: serviceId,
          provider_id: providerId,
          description: trimmedDesc,
          delivery_type: deliveryType,
          location: trimmedLoc || null,
        },
        locale,
      );

      if (!res.success) {
        if (res.error.fieldErrors) {
          const map: Record<string, string> = {};
          for (const [key, msgs] of Object.entries(res.error.fieldErrors)) {
            const first = msgs[0];
            if (first) map[key] = first;
          }
          setFieldErrors(map);
        }
        setGeneralError(res.error.message || tReq("feedback.genericError"));
        return;
      }

      setSubmittedRequest(res.data);
      onSuccess?.(res.data);
    } catch (err: unknown) {
      setGeneralError(
        err instanceof Error ? err.message : tReq("feedback.genericError"),
      );
    } finally {
      setIsSubmitting(false);
    }
  };

  if (submittedRequest) {
    return (
      <RequestConfirmation
        request={submittedRequest}
        locale={locale}
      />
    );
  }

  return (
    <Card className="border border-border/80 bg-surface shadow-xs">
      <CardHeader className="pb-4">
        <CardTitle className="text-lg font-semibold text-foreground">
          {tReq("requestFormTitle")}
        </CardTitle>
      </CardHeader>

      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-6">
          {generalError && (
            <Alert variant="destructive">
              <AlertCircle className="size-4" />
              <AlertDescription>{generalError}</AlertDescription>
            </Alert>
          )}

          {/* 1. Preferred Delivery Mode */}
          <div className="space-y-3">
            <Label className="text-sm font-medium text-foreground">
              {tReq("deliveryModeLabel")} <span className="text-destructive">*</span>
            </Label>

            <RadioGroup
              value={deliveryType}
              onValueChange={(val) =>
                setDeliveryType(val as ServiceRequestDeliveryType)
              }
              className="grid gap-2.5 sm:grid-cols-2"
              disabled={isSubmitting}
            >
              {supportedDeliveryType !== "remote" && (
                <label
                  htmlFor="del-in-person"
                  className={`flex items-start gap-3 rounded-lg border p-3.5 transition-all cursor-pointer ${
                    deliveryType === "in_person"
                      ? "border-primary bg-primary/5 shadow-2xs"
                      : "border-border hover:bg-surface/60"
                  }`}
                >
                  <RadioGroupItem
                    value="in_person"
                    id="del-in-person"
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-sm font-medium text-foreground block">
                      {tReq("deliveryInPerson")}
                    </span>
                  </div>
                </label>
              )}

              {supportedDeliveryType !== "in_person" && (
                <label
                  htmlFor="del-remote"
                  className={`flex items-start gap-3 rounded-lg border p-3.5 transition-all cursor-pointer ${
                    deliveryType === "remote"
                      ? "border-primary bg-primary/5 shadow-2xs"
                      : "border-border hover:bg-surface/60"
                  }`}
                >
                  <RadioGroupItem
                    value="remote"
                    id="del-remote"
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5">
                    <span className="text-sm font-medium text-foreground block">
                      {tReq("deliveryRemote")}
                    </span>
                  </div>
                </label>
              )}
            </RadioGroup>
          </div>

          {/* 2. Service Location / Address (Required when in_person) */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label htmlFor="req-location" className="text-sm font-medium">
                {tReq("locationLabel")}{" "}
                {isLocationRequired && (
                  <span className="text-destructive">*</span>
                )}
              </Label>
              {defaultLocation && location === defaultLocation && (
                <span className="text-[11px] text-muted-foreground">
                  {tReq("prefilledNotice")}
                </span>
              )}
            </div>

            <div className="relative">
              <MapPin className="absolute start-3 top-3 size-4 text-muted-foreground/60" />
              <Input
                id="req-location"
                name="location"
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder={tReq("locationPlaceholder")}
                disabled={isSubmitting}
                className={`ps-9 ${fieldErrors.location ? "border-destructive" : ""}`}
                required={isLocationRequired}
              />
            </div>

            <div className="flex justify-between items-center text-xs">
              <span className="text-muted-foreground">
                {fieldErrors.location ? (
                  <span className="text-destructive">
                    {fieldErrors.location}
                  </span>
                ) : (
                  tReq("locationHint")
                )}
              </span>
            </div>
          </div>

          {/* 3. Description & Scope */}
          <div className="space-y-2">
            <Label htmlFor="req-description" className="text-sm font-medium">
              {tReq("descriptionLabel")}{" "}
              <span className="text-destructive">*</span>
            </Label>
            <Textarea
              id="req-description"
              name="description"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder={tReq("descriptionPlaceholder")}
              disabled={isSubmitting}
              rows={5}
              maxLength={MAX_REQUEST_DESC_LENGTH}
              className={fieldErrors.description ? "border-destructive" : ""}
              required
            />
            <div className="flex justify-between items-center text-xs text-muted-foreground">
              <span>
                {fieldErrors.description ? (
                  <span className="text-destructive">
                    {fieldErrors.description}
                  </span>
                ) : (
                  tReq("minCharactersHint", { min: MIN_REQUEST_DESC_LENGTH })
                )}
              </span>
              <span className="font-mono tabular-nums">
                {description.length}/{MAX_REQUEST_DESC_LENGTH}
              </span>
            </div>
          </div>

          {/* 4. Action Buttons */}
          <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
            {onCancel && (
              <Button
                type="button"
                variant="outline"
                onClick={onCancel}
                disabled={isSubmitting}
              >
                {tReq("cancelButton")}
              </Button>
            )}

            <Button
              type="submit"
              sheen
              isLoading={isSubmitting}
              className="gap-2 min-w-36"
            >
              {!isSubmitting && (
                <Send
                  className="size-4 transition-transform duration-150 group-hover/btn:translate-x-0.5 rtl:rotate-180 rtl:group-hover/btn:-translate-x-0.5 motion-reduce:transform-none"
                  aria-hidden="true"
                />
              )}
              <span>
                {isSubmitting ? tReq("submitting") : tReq("submitButton")}
              </span>
            </Button>
          </div>
        </form>
      </CardContent>
    </Card>
  );
}
