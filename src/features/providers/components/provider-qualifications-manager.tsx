"use client";

import * as React from "react";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  ExternalLink,
  Eye,
  EyeOff,
  FileLock2,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  FileAttachmentField,
  type FileUploadStatus,
} from "@/components/shared/file-attachment-field";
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Text } from "@/components/ui/typography";
import { focusFirstInvalidField } from "@/lib/form-validation";
import type { Locale, QualificationType } from "@/types";
import {
  addQualificationAction,
  deleteQualificationAction,
  getQualificationDocumentSignedUrlAction,
} from "../actions";
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  QUALIFICATION_TYPES,
} from "../constants";
import {
  createAddQualificationSchema,
  validateSupportingDocumentMetadata,
} from "../schemas";
import type { ProviderQualificationItem } from "../types";

export interface ProviderQualificationsManagerProps {
  locale: Locale;
  initialQualifications: readonly ProviderQualificationItem[];
  onQualificationsChange?: (items: readonly ProviderQualificationItem[]) => void;
}

export function ProviderQualificationsManager({
  locale,
  initialQualifications,
  onQualificationsChange,
}: ProviderQualificationsManagerProps) {
  const tProvider = useTranslations("ProviderProfile");
  const tValidation = useTranslations("Validation");
  const tCommon = useTranslations("Common");

  const [items, setItems] = React.useState<readonly ProviderQualificationItem[]>(
    initialQualifications,
  );
  const [title, setTitle] = React.useState("");
  const [institutionName, setInstitutionName] = React.useState("");
  const [credentialType, setCredentialType] =
    React.useState<QualificationType>("academic_degree");
  const [issueYear, setIssueYear] = React.useState("");
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [localPreviewUrl, setLocalPreviewUrl] = React.useState<string | null>(
    null,
  );
  const [fileUploadStatus, setFileUploadStatus] =
    React.useState<FileUploadStatus>("idle");
  const [fileUploadError, setFileUploadError] = React.useState<string | null>(
    null,
  );
  const [isAdding, setIsAdding] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [qualificationToDelete, setQualificationToDelete] =
    React.useState<ProviderQualificationItem | null>(null);
  const [loadingPreviewId, setLoadingPreviewId] = React.useState<string | null>(
    null,
  );
  const [previewState, setPreviewState] = React.useState<{
    qualificationId: string;
    signedUrl: string;
    fileName: string;
    mimeType: "application/pdf" | "image/jpeg" | "image/png" | "image/webp";
  } | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = React.useState<{
    title?: string;
    institutionName?: string;
    issueYear?: string;
  }>({});
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const formRef = React.useRef<HTMLFormElement | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const qualificationSchema = React.useMemo(
    () =>
      createAddQualificationSchema({
        qualificationTitleRequired: tValidation("qualificationTitleRequired"),
        institutionRequired: tValidation("institutionRequired"),
        issueYearRange: tValidation("issueYearRange"),
      }),
    [tValidation],
  );

  const clearFieldError = (
    field: "title" | "institutionName" | "issueYear",
  ) => {
    setFieldErrors((prev) => {
      if (!prev[field]) return prev;
      const next = { ...prev };
      delete next[field];
      return next;
    });
  };

  React.useEffect(() => {
    if (!selectedFile) {
      setLocalPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setLocalPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [selectedFile]);

  const handleFileSelect = (file: File | null) => {
    setError(null);
    setSuccessMessage(null);

    if (!file) {
      setSelectedFile(null);
      setFileUploadStatus("idle");
      setFileUploadError(null);
      return;
    }

    const check = validateSupportingDocumentMetadata(
      { type: file.type, size: file.size },
      {
        documentInvalidType: tValidation("documentInvalidType"),
        documentTooLarge: tValidation("documentTooLarge"),
      },
    );

    if (!check.valid) {
      const isTooLarge = check.message === tValidation("documentTooLarge");
      setSelectedFile(null);
      setFileUploadStatus(isTooLarge ? "error_too_large" : "error_invalid_type");
      setFileUploadError(check.message);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      return;
    }

    setSelectedFile(file);
    setFileUploadStatus("selected");
    setFileUploadError(null);
  };

  const handleRemoveSelectedFile = () => {
    setSelectedFile(null);
    setFileUploadStatus("idle");
    setFileUploadError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = "";
    }
  };

  const handleAddQualification = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setFieldErrors({});
    setSuccessMessage(null);

    const parsed = qualificationSchema.safeParse({
      title,
      institutionName,
      credentialType,
      issueYear,
    });

    if (!parsed.success) {
      const flattened = parsed.error.flatten().fieldErrors;
      const nextErrors: {
        title?: string;
        institutionName?: string;
        issueYear?: string;
      } = {};
      if (flattened.title?.[0]) nextErrors.title = flattened.title[0];
      if (flattened.institutionName?.[0]) {
        nextErrors.institutionName = flattened.institutionName[0];
      }
      if (flattened.issueYear?.[0]) {
        nextErrors.issueYear = flattened.issueYear[0];
      }
      setFieldErrors(nextErrors);
      focusFirstInvalidField(
        formRef.current,
        ["qual-title", "qual-institution", "qual-year"],
        { requireAriaInvalid: true },
      );
      return;
    }

    setIsAdding(true);
    if (selectedFile) {
      setFileUploadStatus("uploading");
      setFileUploadError(null);
    }
    try {
      const formData = new FormData();
      formData.set("title", parsed.data.title);
      formData.set("institutionName", parsed.data.institutionName);
      formData.set("credentialType", parsed.data.credentialType);
      formData.set("issueYear", parsed.data.issueYear);
      if (selectedFile) {
        formData.set("document", selectedFile);
      }

      const result = await addQualificationAction(formData, locale);

      if (!result.success) {
        if (result.error.fieldErrors) {
          const mapped: {
            title?: string;
            institutionName?: string;
            issueYear?: string;
          } = {};
          if (result.error.fieldErrors.title?.[0]) {
            mapped.title = result.error.fieldErrors.title[0];
          }
          if (result.error.fieldErrors.institutionName?.[0]) {
            mapped.institutionName =
              result.error.fieldErrors.institutionName[0];
          }
          if (result.error.fieldErrors.issueYear?.[0]) {
            mapped.issueYear = result.error.fieldErrors.issueYear[0];
          }
          if (Object.keys(mapped).length > 0) {
            setFieldErrors(mapped);
            focusFirstInvalidField(
              formRef.current,
              ["qual-title", "qual-institution", "qual-year"],
              { requireAriaInvalid: true },
            );
          }
        }
        setError(result.error.message);
        if (selectedFile) {
          setFileUploadStatus("error_upload_failed");
          setFileUploadError(result.error.message);
        }
        return;
      }

      const nextItems = [result.data, ...items];
      setItems(nextItems);
      onQualificationsChange?.(nextItems);

      setTitle("");
      setInstitutionName("");
      setIssueYear("");
      setSelectedFile(null);
      setFileUploadStatus("idle");
      setFileUploadError(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setSuccessMessage(tProvider("feedback.qualificationAdded"));
    } catch {
      const fallback = tProvider("qualifications.documentHint");
      setError(fallback);
      if (selectedFile) {
        setFileUploadStatus("error_upload_failed");
        setFileUploadError(fallback);
      }
    } finally {
      setIsAdding(false);
    }
  };

  const handleDeleteQualification = async (id: string) => {
    setError(null);
    setSuccessMessage(null);
    setDeletingId(id);

    try {
      const result = await deleteQualificationAction(id, locale);
      if (!result.success) {
        setError(result.error.message);
        return;
      }

      const nextItems = items.filter((item) => item.id !== id);
      setItems(nextItems);
      onQualificationsChange?.(nextItems);
      if (previewState?.qualificationId === id) {
        setPreviewState(null);
      }
      setSuccessMessage(tProvider("feedback.qualificationRemoved"));
    } finally {
      setDeletingId(null);
    }
  };

  const handleToggleDocumentPreview = async (qualificationId: string) => {
    if (previewState?.qualificationId === qualificationId) {
      setPreviewState(null);
      return;
    }

    setError(null);
    setLoadingPreviewId(qualificationId);
    try {
      const result = await getQualificationDocumentSignedUrlAction(
        qualificationId,
        locale,
      );
      if (!result.success) {
        setError(result.error.message);
        return;
      }

      setPreviewState({
        qualificationId,
        signedUrl: result.data.signedUrl,
        fileName: result.data.fileName,
        mimeType: result.data.mimeType,
      });
    } finally {
      setLoadingPreviewId(null);
    }
  };

  const getTypeLabel = (type: QualificationType) => {
    if (type === "academic_degree") {
      return tProvider("qualifications.type_academic_degree");
    }
    if (type === "professional_license") {
      return tProvider("qualifications.type_professional_license");
    }
    if (type === "training") {
      return tProvider("qualifications.type_training");
    }
    return tProvider("qualifications.type_certificate");
  };

  return (
    <Card>
      <CardHeader>
        <div className="flex items-center gap-2.5">
          <div className="flex size-9 items-center justify-center rounded-md bg-primary/10 text-primary">
            <Award className="size-5" aria-hidden="true" />
          </div>
          <div>
            <CardTitle>{tProvider("qualifications.sectionTitle")}</CardTitle>
            <CardDescription>
              {tProvider("qualifications.sectionDesc")}
            </CardDescription>
          </div>
        </div>
      </CardHeader>

      <CardContent className="space-y-6">
        {error && (
          <Alert variant="destructive">
            <AlertCircle aria-hidden="true" />
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        {successMessage && (
          <Alert variant="success">
            <CheckCircle2 aria-hidden="true" />
            <AlertDescription>{successMessage}</AlertDescription>
          </Alert>
        )}

        {/* Existing Qualifications List */}
        {items.length === 0 ? (
          <div className="rounded-lg border border-dashed border-border bg-surface/50 p-6 text-center">
            <Text variant="muted" className="text-sm">
              {tProvider("qualifications.emptyOwnerText")}
            </Text>
          </div>
        ) : (
          <div className="space-y-3">
            {items.map((item) => {
              const isPreviewOpen = previewState?.qualificationId === item.id;
              return (
                <div
                  key={item.id}
                  className="space-y-3 rounded-lg border border-border bg-surface/60 p-4"
                >
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold text-sm text-foreground">
                          {item.title}
                        </span>
                        <Badge variant="outline" className="text-[11px]">
                          {getTypeLabel(item.credentialType)}
                        </Badge>
                        <Badge
                          variant={
                            item.verificationStatus === "verified"
                              ? "success"
                              : item.verificationStatus === "rejected"
                                ? "destructive"
                                : "warning"
                          }
                          className="text-[11px]"
                        >
                          {item.verificationStatus === "verified"
                            ? tProvider("status.verified")
                            : item.verificationStatus === "rejected"
                              ? tProvider("status.rejected")
                              : tProvider("status.pending")}
                        </Badge>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{item.institutionName}</span>
                        {item.issueYear && (
                          <>
                            <span>·</span>
                            <span className="font-mono">{item.issueYear}</span>
                          </>
                        )}
                      </div>

                      {item.hasSupportingDocument && (
                        <div className="inline-flex items-center gap-1.5 text-xs text-primary font-medium pt-0.5">
                          <FileLock2 className="size-3.5" aria-hidden="true" />
                          <span>
                            {tProvider("qualifications.documentAttachedBadge")}
                          </span>
                          {item.documentFileName && (
                            <span className="font-mono text-muted-foreground">
                              ({item.documentFileName})
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 self-start sm:self-center">
                      {item.hasSupportingDocument && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          isLoading={loadingPreviewId === item.id}
                          disabled={
                            Boolean(loadingPreviewId) ||
                            Boolean(deletingId) ||
                            isAdding
                          }
                          onClick={() => handleToggleDocumentPreview(item.id)}
                        >
                          {loadingPreviewId !== item.id &&
                            (isPreviewOpen ? (
                              <EyeOff
                                className="size-4"
                                aria-hidden="true"
                              />
                            ) : (
                              <Eye className="size-4" aria-hidden="true" />
                            ))}
                          <span>
                            {isPreviewOpen
                              ? tProvider("qualifications.hidePreviewButton")
                              : tProvider(
                                  "qualifications.previewDocumentButton",
                                )}
                          </span>
                        </Button>
                      )}

                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        isLoading={deletingId === item.id}
                        disabled={Boolean(deletingId) || isAdding}
                        onClick={() => setQualificationToDelete(item)}
                        className="text-destructive hover:text-destructive"
                      >
                        {deletingId !== item.id && (
                          <Trash2 className="size-4" aria-hidden="true" />
                        )}
                        <span>
                          {tProvider(
                            "qualifications.deleteQualificationButton",
                          )}
                        </span>
                      </Button>
                    </div>
                  </div>

                  {isPreviewOpen && previewState && (
                    <div className="space-y-2.5 rounded-lg border border-border bg-card p-3">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-mono text-muted-foreground truncate">
                          {previewState.fileName}
                        </span>
                        <a
                          href={previewState.signedUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 font-semibold text-primary hover:underline"
                        >
                          <span>
                            {tProvider(
                              "qualifications.openFullDocumentButton",
                            )}
                          </span>
                          <ExternalLink
                            className="size-3.5"
                            aria-hidden="true"
                          />
                        </a>
                      </div>

                      {previewState.mimeType === "application/pdf" ? (
                        <iframe
                          src={previewState.signedUrl}
                          title={previewState.fileName}
                          className="h-72 sm:h-80 w-full rounded-lg border border-border bg-background"
                        />
                      ) : (
                        <div className="flex h-60 sm:h-72 w-full max-w-full items-center justify-center overflow-hidden rounded-lg border border-border bg-background/90 p-2">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={previewState.signedUrl}
                            alt={previewState.fileName}
                            className="max-h-full max-w-full h-auto w-auto rounded object-contain"
                          />
                        </div>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Add Qualification Form */}
        <form
          ref={formRef}
          onSubmit={handleAddQualification}
          noValidate
          className="space-y-4 rounded-lg border border-border bg-card p-4"
        >
          <div className="space-y-1">
            <h4 className="text-sm font-semibold text-foreground">
              {tProvider("qualifications.addCardTitle")}
            </h4>
            <RequiredFieldsLegend />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="qual-title" required>
                {tProvider("qualifications.titleLabel")}
              </Label>
              <Input
                id="qual-title"
                type="text"
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  clearFieldError("title");
                }}
                placeholder={tProvider("qualifications.titlePlaceholder")}
                disabled={isAdding}
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.title)}
                aria-describedby={
                  fieldErrors.title ? "qual-title-error" : undefined
                }
              />
              <FormFieldError
                id="qual-title-error"
                message={fieldErrors.title}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qual-institution" required>
                {tProvider("qualifications.institutionLabel")}
              </Label>
              <Input
                id="qual-institution"
                type="text"
                value={institutionName}
                onChange={(e) => {
                  setInstitutionName(e.target.value);
                  clearFieldError("institutionName");
                }}
                placeholder={tProvider("qualifications.institutionPlaceholder")}
                disabled={isAdding}
                aria-required="true"
                aria-invalid={Boolean(fieldErrors.institutionName)}
                aria-describedby={
                  fieldErrors.institutionName
                    ? "qual-institution-error"
                    : undefined
                }
              />
              <FormFieldError
                id="qual-institution-error"
                message={fieldErrors.institutionName}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qual-type" required>
                {tProvider("qualifications.typeLabel")}
              </Label>
              <Select
                value={credentialType}
                onValueChange={(value) =>
                  setCredentialType(value as QualificationType)
                }
                disabled={isAdding}
              >
                <SelectTrigger
                  id="qual-type"
                  aria-required="true"
                  className="min-h-11 sm:min-h-10"
                >
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {QUALIFICATION_TYPES.map((typeOption) => (
                    <SelectItem key={typeOption} value={typeOption}>
                      {getTypeLabel(typeOption)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qual-year">
                {tProvider("qualifications.issueYearLabel")}
              </Label>
              <Input
                id="qual-year"
                type="number"
                min={1950}
                max={2100}
                dir="ltr"
                value={issueYear}
                onChange={(e) => {
                  setIssueYear(e.target.value);
                  clearFieldError("issueYear");
                }}
                placeholder={tProvider("qualifications.issueYearPlaceholder")}
                disabled={isAdding}
                aria-invalid={Boolean(fieldErrors.issueYear)}
                aria-describedby={
                  fieldErrors.issueYear ? "qual-year-error" : undefined
                }
              />
              <FormFieldError
                id="qual-year-error"
                message={fieldErrors.issueYear}
              />
            </div>
          </div>

          <div className="min-w-0 space-y-2">
            <Label htmlFor="qual-document">
              {tProvider("qualifications.documentLabel")}
            </Label>
            <FileAttachmentField
              id="qual-document"
              inputRef={fileInputRef}
              accept={ALLOWED_DOCUMENT_MIME_TYPES.join(",")}
              selectedFile={selectedFile}
              previewUrl={localPreviewUrl}
              previewAlt={selectedFile?.name}
              status={fileUploadStatus}
              statusMessage={fileUploadError}
              hintText={tProvider("qualifications.documentHint")}
              disabled={isAdding}
              allowPdf
              onFileSelect={handleFileSelect}
              onRemove={handleRemoveSelectedFile}
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
              <ShieldCheck
                className="size-4 shrink-0 text-primary"
                aria-hidden="true"
              />
              <span>{tProvider("qualifications.privacyNotice")}</span>
            </div>

            <Button
              type="submit"
              size="sm"
              isLoading={isAdding}
              disabled={isAdding}
            >
              {!isAdding && <Plus className="size-4" aria-hidden="true" />}
              <span>
                {isAdding
                  ? tProvider("qualifications.addingQualificationButton")
                  : tProvider("qualifications.addQualificationButton")}
              </span>
            </Button>
          </div>
        </form>

        {/* Qualification Deletion Confirmation Dialog */}
        <Dialog
          open={Boolean(qualificationToDelete)}
          onOpenChange={(open) => {
            if (!open && !deletingId) {
              setQualificationToDelete(null);
            }
          }}
        >
          <DialogContent
            data-qualification-delete-dialog="true"
            className="max-w-md"
          >
            <DialogHeader>
              <DialogTitle>
                {tProvider("qualifications.deleteConfirmTitle")}
              </DialogTitle>
              <DialogDescription>
                {tProvider("qualifications.deleteConfirmDesc", {
                  title: qualificationToDelete?.title ?? "",
                })}
              </DialogDescription>
            </DialogHeader>
            <DialogFooter className="gap-2">
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(deletingId)}
                onClick={() => setQualificationToDelete(null)}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                type="button"
                variant="destructive"
                isLoading={Boolean(
                  qualificationToDelete &&
                    deletingId === qualificationToDelete.id,
                )}
                disabled={Boolean(deletingId)}
                onClick={async () => {
                  if (!qualificationToDelete) return;
                  const targetId = qualificationToDelete.id;
                  await handleDeleteQualification(targetId);
                  setQualificationToDelete(null);
                }}
              >
                {tProvider("qualifications.confirmDeleteButton")}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </CardContent>
    </Card>
  );
}
