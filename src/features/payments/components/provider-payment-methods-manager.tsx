"use client";

import * as React from "react";
import {
  AlertCircle,
  ArrowLeftRight,
  Building2,
  CheckCircle2,
  Edit3,
  Landmark,
  Lock,
  Plus,
  Trash2,
  Wallet,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FormFieldError,
  RequiredFieldsLegend,
} from "@/components/shared/form-field-error";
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
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";
import { Text } from "@/components/ui/typography";
import { focusFirstInvalidField } from "@/lib/form-validation";
import type { Locale } from "@/types";
import {
  deleteProviderPaymentMethodAction,
  toggleProviderPaymentMethodActiveAction,
  upsertProviderPaymentMethodAction,
} from "../actions/payment-method-actions";
import {
  PAYMENT_CURRENCIES,
  PROVIDER_PAYMENT_METHOD_TYPES,
} from "../constants";
import { validatePaymentMethodIdentifier } from "../lib/payment-method-validation";
import type {
  PaymentCurrencyCode,
  ProviderPaymentMethodItem,
  ProviderPaymentMethodType,
} from "../types";

export interface ProviderPaymentMethodsManagerProps {
  locale: Locale;
  initialMethods: readonly ProviderPaymentMethodItem[];
  onMethodsChange?: (items: readonly ProviderPaymentMethodItem[]) => void;
}

function getMethodTypeIcon(methodType: ProviderPaymentMethodType) {
  switch (methodType) {
    case "kuraimi":
      return Landmark;
    case "yemeni_bank":
      return Building2;
    case "exchange_company":
      return ArrowLeftRight;
    case "local_network":
    default:
      return Wallet;
  }
}

export function ProviderPaymentMethodsManager({
  locale,
  initialMethods,
  onMethodsChange,
}: ProviderPaymentMethodsManagerProps) {
  const tPay = useTranslations("Payments");

  const [methods, setMethods] =
    React.useState<readonly ProviderPaymentMethodItem[]>(initialMethods);
  const [editingId, setEditingId] = React.useState<string | null>(null);
  const [isFormOpen, setIsFormOpen] = React.useState<boolean>(
    initialMethods.length === 0,
  );

  // Form fields
  const [methodType, setMethodType] =
    React.useState<ProviderPaymentMethodType>("kuraimi");
  const [providerName, setProviderName] = React.useState("");
  const [beneficiaryName, setBeneficiaryName] = React.useState("");
  const [accountIdentifier, setAccountIdentifier] = React.useState("");
  const [accountLabel, setAccountLabel] = React.useState("");
  const [currencyCode, setCurrencyCode] =
    React.useState<PaymentCurrencyCode>("YER");
  const [instructions, setInstructions] = React.useState("");
  const [isActive, setIsActive] = React.useState(true);

  const [isSaving, setIsSaving] = React.useState(false);
  const [togglingId, setTogglingId] = React.useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = React.useState<string | null>(
    null,
  );
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [errorMessage, setErrorMessage] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<{
    providerName?: string;
    beneficiaryName?: string;
    accountIdentifier?: string;
  }>({});
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );
  const formRef = React.useRef<HTMLFormElement | null>(null);

  const clearFieldError = (
    field: "providerName" | "beneficiaryName" | "accountIdentifier",
  ) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  React.useEffect(() => {
    setMethods(initialMethods);
  }, [initialMethods]);

  const resetForm = () => {
    setEditingId(null);
    setMethodType("kuraimi");
    setProviderName("");
    setBeneficiaryName("");
    setAccountIdentifier("");
    setAccountLabel("");
    setCurrencyCode("YER");
    setInstructions("");
    setIsActive(true);
    setFieldErrors({});
  };

  const handleStartAdd = () => {
    resetForm();
    setErrorMessage(null);
    setSuccessMessage(null);
    setIsFormOpen(true);
  };

  const handleStartEdit = (item: ProviderPaymentMethodItem) => {
    setErrorMessage(null);
    setFieldErrors({});
    setSuccessMessage(null);
    setEditingId(item.id);
    setMethodType(item.methodType);
    setProviderName(item.providerName);
    setBeneficiaryName(item.beneficiaryName);
    setAccountIdentifier(item.accountIdentifier);
    setAccountLabel(item.accountLabel ?? "");
    setCurrencyCode(item.currencyCode);
    setInstructions(item.instructions ?? "");
    setIsActive(item.isActive);
    setIsFormOpen(true);
  };

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    setErrorMessage(null);
    setFieldErrors({});
    setSuccessMessage(null);

    const nextErrors: {
      providerName?: string;
      beneficiaryName?: string;
      accountIdentifier?: string;
    } = {};

    if (providerName.trim().length < 2) {
      nextErrors.providerName = tPay("feedback.providerNameRequired");
    }
    if (beneficiaryName.trim().length < 2) {
      nextErrors.beneficiaryName = tPay("feedback.beneficiaryNameRequired");
    }
    const trimmedIdentifier = accountIdentifier.trim();
    if (trimmedIdentifier.length < 4) {
      nextErrors.accountIdentifier = tPay(
        `feedback.invalidAccountFormat.${methodType}`,
      );
    } else if (
      !validatePaymentMethodIdentifier(methodType, trimmedIdentifier).valid
    ) {
      nextErrors.accountIdentifier = tPay(
        `feedback.invalidAccountFormat.${methodType}`,
      );
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      focusFirstInvalidField(
        formRef.current,
        ["pm-provider-name", "pm-beneficiary-name", "pm-account-identifier"],
        { requireAriaInvalid: true },
      );
      return;
    }

    setIsSaving(true);
    try {
      const result = await upsertProviderPaymentMethodAction(
        {
          id: editingId ?? undefined,
          methodType,
          providerName: providerName.trim(),
          beneficiaryName: beneficiaryName.trim(),
          accountIdentifier: accountIdentifier.trim(),
          accountLabel: accountLabel.trim() || null,
          currencyCode,
          instructions: instructions.trim() || null,
          isActive,
        },
        locale,
      );

      if (!result.success) {
        if (result.error.fieldErrors) {
          const mapped: {
            providerName?: string;
            beneficiaryName?: string;
            accountIdentifier?: string;
          } = {};
          if (result.error.fieldErrors.providerName?.[0]) {
            mapped.providerName = tPay("feedback.providerNameRequired");
          }
          if (result.error.fieldErrors.beneficiaryName?.[0]) {
            mapped.beneficiaryName = tPay("feedback.beneficiaryNameRequired");
          }
          if (result.error.fieldErrors.accountIdentifier?.[0]) {
            mapped.accountIdentifier =
              result.error.fieldErrors.accountIdentifier[0] ||
              tPay(`feedback.invalidAccountFormat.${methodType}`);
          }
          if (Object.keys(mapped).length > 0) {
            setFieldErrors(mapped);
            focusFirstInvalidField(
              formRef.current,
              [
                "pm-provider-name",
                "pm-beneficiary-name",
                "pm-account-identifier",
              ],
              { requireAriaInvalid: true },
            );
          }
        }
        setErrorMessage(result.error.message);
        return;
      }

      const nextMethods = editingId
        ? methods.map((m) => (m.id === editingId ? result.data : m))
        : [...methods, result.data];

      setMethods(nextMethods);
      onMethodsChange?.(nextMethods);
      setSuccessMessage(
        editingId
          ? tPay("feedback.methodUpdated")
          : tPay("feedback.methodAdded"),
      );
      resetForm();
      setIsFormOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleActive = async (
    item: ProviderPaymentMethodItem,
    checked: boolean,
  ) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setTogglingId(item.id);

    try {
      const result = await toggleProviderPaymentMethodActiveAction(
        item.id,
        checked,
        locale,
      );

      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      const nextMethods = methods.map((m) =>
        m.id === item.id ? result.data : m,
      );
      setMethods(nextMethods);
      onMethodsChange?.(nextMethods);
      setSuccessMessage(
        checked
          ? tPay("feedback.methodEnabled")
          : tPay("feedback.methodDisabled"),
      );
    } finally {
      setTogglingId(null);
    }
  };

  const handleDelete = async (id: string) => {
    setErrorMessage(null);
    setSuccessMessage(null);
    setDeletingId(id);

    try {
      const result = await deleteProviderPaymentMethodAction(id, locale);
      if (!result.success) {
        setErrorMessage(result.error.message);
        return;
      }

      const nextMethods = methods.filter((m) => m.id !== id);
      setMethods(nextMethods);
      onMethodsChange?.(nextMethods);
      setConfirmDeleteId(null);
      if (editingId === id) {
        resetForm();
        setIsFormOpen(false);
      }
      setSuccessMessage(tPay("feedback.methodDeleted"));
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <Card id="payment-methods" className="border border-border/85 bg-card">
      <CardHeader>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-2.5">
            <div className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-subtle text-brand-text">
              <Landmark className="size-5" aria-hidden="true" />
            </div>
            <div className="space-y-1">
              <CardTitle>{tPay("providerMethods.sectionTitle")}</CardTitle>
              <CardDescription>
                {tPay("providerMethods.sectionDesc")}
              </CardDescription>
            </div>
          </div>

          {!isFormOpen && (
            <Button
              type="button"
              size="sm"
              variant="brand"
              onClick={handleStartAdd}
              className="gap-1.5"
            >
              <Plus className="size-4" aria-hidden="true" />
              <span>{tPay("providerMethods.addMethodButton")}</span>
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-5">
        {/* Strict Privacy Assurance Banner */}
        <div className="flex items-start gap-2.5 rounded-lg border border-brand/25 bg-brand-subtle/40 p-3.5 text-xs leading-relaxed text-foreground/90">
          <Lock
            className="mt-0.5 size-4 shrink-0 text-brand"
            aria-hidden="true"
          />
          <span>{tPay("providerMethods.privacyCallout")}</span>
        </div>

        {errorMessage && (
          <Alert variant="destructive">
            <AlertCircle className="size-4" aria-hidden="true" />
            <AlertDescription>{errorMessage}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 className="size-4" aria-hidden="true" />
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        )}

        {/* Configured Payment Methods List */}
        {methods.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface/50 p-6 text-center space-y-2">
            <Text variant="muted" className="text-sm">
              {tPay("providerMethods.emptyState")}
            </Text>
          </div>
        ) : (
          <div className="space-y-3">
            {methods.map((item) => {
              const Icon = getMethodTypeIcon(item.methodType);
              const isConfirmingDelete = confirmDeleteId === item.id;

              return (
                <div
                  key={item.id}
                  data-payment-method-item="true"
                  className="rounded-xl border border-border/85 bg-surface/65 p-4 space-y-3"
                >
                  <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg border border-brand/20 bg-card text-brand">
                        <Icon className="size-4" aria-hidden="true" />
                      </div>

                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-foreground">
                            {item.providerName}
                          </span>
                          <Badge variant="secondary" className="text-[11px]">
                            {tPay(`methodTypes.${item.methodType}`)}
                          </Badge>
                          <Badge
                            variant="outline"
                            className="font-mono text-[11px]"
                          >
                            {item.currencyCode}
                          </Badge>
                          <Badge
                            variant={item.isActive ? "success" : "outline"}
                            className="text-[11px]"
                          >
                            {item.isActive
                              ? tPay("providerMethods.activeBadge")
                              : tPay("providerMethods.hiddenBadge")}
                          </Badge>
                        </div>

                        <div className="grid gap-x-6 gap-y-1 sm:grid-cols-2 text-xs">
                          <div>
                            <span className="text-muted-foreground">
                              {tPay("providerMethods.beneficiaryLabel")}:{" "}
                            </span>
                            <span className="font-semibold text-foreground">
                              {item.beneficiaryName}
                            </span>
                          </div>

                          <div>
                            <span className="text-muted-foreground">
                              {item.accountLabel ||
                                tPay("providerMethods.identifierDefaultLabel")}
                              :{" "}
                            </span>
                            <span
                              dir="ltr"
                              className="font-mono font-semibold text-foreground"
                            >
                              {item.accountIdentifier}
                            </span>
                          </div>
                        </div>

                        {item.instructions && (
                          <p className="text-xs text-muted-foreground leading-relaxed pt-0.5">
                            {item.instructions}
                          </p>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-end sm:self-start shrink-0">
                      <div className="flex items-center gap-2 rounded-md border border-border/75 bg-card px-2.5 py-1">
                        <span className="text-[11px] text-muted-foreground">
                          {tPay("providerMethods.showToCustomersToggle")}
                        </span>
                        <Switch
                          aria-label={`${tPay("providerMethods.showToCustomersToggle")}: ${item.beneficiaryName}`}
                          checked={item.isActive}
                          disabled={togglingId === item.id || isSaving}
                          onCheckedChange={(checked) =>
                            void handleToggleActive(item, checked)
                          }
                        />
                      </div>

                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSaving || Boolean(deletingId)}
                        onClick={() => handleStartEdit(item)}
                        className="h-8 gap-1 px-2.5 text-xs"
                      >
                        <Edit3 className="size-3.5" aria-hidden="true" />
                        <span>{tPay("providerMethods.editButton")}</span>
                      </Button>

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={isSaving || Boolean(deletingId)}
                        onClick={() => setConfirmDeleteId(item.id)}
                        className="h-8 gap-1 px-2.5 text-xs text-destructive hover:text-destructive"
                      >
                        <Trash2 className="size-3.5" aria-hidden="true" />
                        <span>{tPay("providerMethods.deleteButton")}</span>
                      </Button>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-destructive/40 bg-destructive-subtle p-3 text-xs">
                      <span className="font-medium text-destructive-subtle-foreground">
                        {tPay("providerMethods.confirmDeletePrompt")}
                      </span>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={deletingId === item.id}
                          onClick={() => setConfirmDeleteId(null)}
                        >
                          {tPay("common.cancel")}
                        </Button>
                        <Button
                          type="button"
                          variant="destructive"
                          size="sm"
                          isLoading={deletingId === item.id}
                          onClick={() => void handleDelete(item.id)}
                        >
                          {tPay("providerMethods.confirmDeleteAction")}
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Add / Edit Payment Method Form */}
        {isFormOpen && (
          <form
            ref={formRef}
            onSubmit={handleSubmit}
            noValidate
            className="space-y-4 rounded-xl border border-brand/30 bg-surface/50 p-4 sm:p-5"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="space-y-1">
                <h4 className="text-sm font-semibold text-foreground">
                  {editingId
                    ? tPay("providerMethods.editFormTitle")
                    : tPay("providerMethods.addFormTitle")}
                </h4>
                <RequiredFieldsLegend />
              </div>
              {methods.length > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  disabled={isSaving}
                  onClick={() => {
                    resetForm();
                    setIsFormOpen(false);
                  }}
                  aria-label={tPay("common.cancel")}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label htmlFor="pm-method-type" required>
                  {tPay("providerMethods.methodTypeLabel")}
                </Label>
                <Select
                  value={methodType}
                  onValueChange={(value) => {
                    const nextType = value as ProviderPaymentMethodType;
                    setMethodType(nextType);
                    if (nextType === "kuraimi" && !providerName.trim()) {
                      setProviderName(tPay("providerMethods.kuraimiDefaultName"));
                      clearFieldError("providerName");
                    }
                  }}
                  disabled={isSaving}
                >
                  <SelectTrigger
                    id="pm-method-type"
                    aria-required="true"
                    className="min-h-11 sm:min-h-10"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PROVIDER_PAYMENT_METHOD_TYPES.map((opt) => (
                      <SelectItem key={opt} value={opt}>
                        {tPay(`methodTypes.${opt}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pm-provider-name" required>
                  {tPay("providerMethods.providerNameLabel")}
                </Label>
                <Input
                  id="pm-provider-name"
                  type="text"
                  value={providerName}
                  onChange={(e) => {
                    setProviderName(e.target.value);
                    clearFieldError("providerName");
                  }}
                  placeholder={tPay("providerMethods.providerNamePlaceholder")}
                  disabled={isSaving}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.providerName)}
                  aria-describedby={
                    fieldErrors.providerName
                      ? "pm-provider-name-error"
                      : undefined
                  }
                />
                <FormFieldError
                  id="pm-provider-name-error"
                  message={fieldErrors.providerName}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pm-beneficiary-name" required>
                  {tPay("providerMethods.beneficiaryLabel")}
                </Label>
                <Input
                  id="pm-beneficiary-name"
                  type="text"
                  value={beneficiaryName}
                  onChange={(e) => {
                    setBeneficiaryName(e.target.value);
                    clearFieldError("beneficiaryName");
                  }}
                  placeholder={tPay("providerMethods.beneficiaryPlaceholder")}
                  disabled={isSaving}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.beneficiaryName)}
                  aria-describedby={
                    fieldErrors.beneficiaryName
                      ? "pm-beneficiary-name-error"
                      : undefined
                  }
                />
                <FormFieldError
                  id="pm-beneficiary-name-error"
                  message={fieldErrors.beneficiaryName}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pm-account-identifier" required>
                  {tPay("providerMethods.identifierLabel")}
                </Label>
                <Input
                  id="pm-account-identifier"
                  type="text"
                  dir="ltr"
                  value={accountIdentifier}
                  onChange={(e) => {
                    setAccountIdentifier(e.target.value);
                    clearFieldError("accountIdentifier");
                  }}
                  placeholder={tPay(
                    `providerMethods.identifierPlaceholderByType.${methodType}`,
                  )}
                  disabled={isSaving}
                  aria-required="true"
                  aria-invalid={Boolean(fieldErrors.accountIdentifier)}
                  aria-describedby={
                    fieldErrors.accountIdentifier
                      ? "pm-account-identifier-error"
                      : "pm-account-identifier-hint"
                  }
                />
                {fieldErrors.accountIdentifier ? (
                  <FormFieldError
                    id="pm-account-identifier-error"
                    message={fieldErrors.accountIdentifier}
                  />
                ) : (
                  <p
                    id="pm-account-identifier-hint"
                    className="text-[11px] leading-relaxed text-muted-foreground"
                  >
                    {tPay(`providerMethods.identifierHintByType.${methodType}`)}
                  </p>
                )}
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pm-account-label">
                  {tPay("providerMethods.accountLabelField")}
                </Label>
                <Input
                  id="pm-account-label"
                  type="text"
                  value={accountLabel}
                  onChange={(e) => setAccountLabel(e.target.value)}
                  placeholder={tPay("providerMethods.accountLabelPlaceholder")}
                  disabled={isSaving}
                />
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="pm-currency" required>
                  {tPay("providerMethods.currencyLabel")}
                </Label>
                <Select
                  value={currencyCode}
                  onValueChange={(value) =>
                    setCurrencyCode(value as PaymentCurrencyCode)
                  }
                  disabled={isSaving}
                >
                  <SelectTrigger
                    id="pm-currency"
                    aria-required="true"
                    className="min-h-11 sm:min-h-10"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {PAYMENT_CURRENCIES.map((cur) => (
                      <SelectItem key={cur} value={cur}>
                        {tPay(`currencies.${cur}`)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="pm-instructions">
                {tPay("providerMethods.instructionsLabel")}
              </Label>
              <Textarea
                id="pm-instructions"
                rows={2}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                placeholder={tPay("providerMethods.instructionsPlaceholder")}
                disabled={isSaving}
              />
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <label className="inline-flex items-center gap-2.5 text-xs font-medium text-foreground cursor-pointer">
                <Switch
                  aria-label={tPay("providerMethods.activeOnSaveLabel")}
                  checked={isActive}
                  disabled={isSaving}
                  onCheckedChange={setIsActive}
                />
                <span>{tPay("providerMethods.activeOnSaveLabel")}</span>
              </label>

              <div className="flex items-center gap-2">
                {methods.length > 0 && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={isSaving}
                    onClick={() => {
                      resetForm();
                      setIsFormOpen(false);
                    }}
                  >
                    {tPay("common.cancel")}
                  </Button>
                )}

                <Button
                  type="submit"
                  size="sm"
                  variant="brand"
                  isLoading={isSaving}
                  disabled={isSaving}
                  className="gap-1.5"
                >
                  <span>
                    {editingId
                      ? tPay("providerMethods.saveChangesButton")
                      : tPay("providerMethods.saveNewButton")}
                  </span>
                </Button>
              </div>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
