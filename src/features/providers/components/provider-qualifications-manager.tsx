"use client";

import * as React from "react";
import {
  AlertCircle,
  Award,
  CheckCircle2,
  FileLock2,
  Plus,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useTranslations } from "next-intl";

import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
  Input,
  Label,
  Text,
} from "@/components/ui";
import type { Locale, QualificationType } from "@/types";
import {
  addQualificationAction,
  deleteQualificationAction,
} from "../actions";
import {
  ALLOWED_DOCUMENT_MIME_TYPES,
  QUALIFICATION_TYPES,
} from "../constants";
import { validateSupportingDocumentMetadata } from "../schemas";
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

  const [items, setItems] = React.useState<readonly ProviderQualificationItem[]>(
    initialQualifications,
  );
  const [title, setTitle] = React.useState("");
  const [institutionName, setInstitutionName] = React.useState("");
  const [credentialType, setCredentialType] =
    React.useState<QualificationType>("academic_degree");
  const [issueYear, setIssueYear] = React.useState("");
  const [selectedFile, setSelectedFile] = React.useState<File | null>(null);
  const [isAdding, setIsAdding] = React.useState(false);
  const [deletingId, setDeletingId] = React.useState<string | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  const handleFileChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0] ?? null;
    setError(null);
    setSuccessMessage(null);

    if (!file) {
      setSelectedFile(null);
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
      setError(check.message);
      event.target.value = "";
      setSelectedFile(null);
      return;
    }

    setSelectedFile(file);
  };

  const handleAddQualification = async (event: React.FormEvent) => {
    event.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (title.trim().length < 2) {
      setError(tValidation("qualificationTitleRequired"));
      return;
    }
    if (institutionName.trim().length < 2) {
      setError(tValidation("institutionRequired"));
      return;
    }

    setIsAdding(true);
    try {
      const formData = new FormData();
      formData.set("title", title.trim());
      formData.set("institutionName", institutionName.trim());
      formData.set("credentialType", credentialType);
      formData.set("issueYear", issueYear.trim());
      if (selectedFile) {
        formData.set("document", selectedFile);
      }

      const result = await addQualificationAction(formData, locale);

      if (!result.success) {
        setError(result.error.message);
        return;
      }

      const nextItems = [result.data, ...items];
      setItems(nextItems);
      onQualificationsChange?.(nextItems);

      setTitle("");
      setInstitutionName("");
      setIssueYear("");
      setSelectedFile(null);
      if (fileInputRef.current) {
        fileInputRef.current.value = "";
      }
      setSuccessMessage(tProvider("feedback.qualificationAdded"));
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
      setSuccessMessage(tProvider("feedback.qualificationRemoved"));
    } finally {
      setDeletingId(null);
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
            {items.map((item) => (
              <div
                key={item.id}
                className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-lg border border-border bg-surface/60 p-4"
              >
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

                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  isLoading={deletingId === item.id}
                  disabled={Boolean(deletingId) || isAdding}
                  onClick={() => handleDeleteQualification(item.id)}
                  className="self-start sm:self-center text-destructive hover:text-destructive"
                >
                  {deletingId !== item.id && (
                    <Trash2 className="size-4" aria-hidden="true" />
                  )}
                  <span>
                    {tProvider("qualifications.deleteQualificationButton")}
                  </span>
                </Button>
              </div>
            ))}
          </div>
        )}

        {/* Add Qualification Form */}
        <form
          onSubmit={handleAddQualification}
          noValidate
          className="space-y-4 rounded-lg border border-border bg-card p-4"
        >
          <h4 className="text-sm font-semibold text-foreground">
            {tProvider("qualifications.addCardTitle")}
          </h4>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="qual-title">
                {tProvider("qualifications.titleLabel")}
              </Label>
              <Input
                id="qual-title"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={tProvider("qualifications.titlePlaceholder")}
                disabled={isAdding}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qual-institution">
                {tProvider("qualifications.institutionLabel")}
              </Label>
              <Input
                id="qual-institution"
                type="text"
                value={institutionName}
                onChange={(e) => setInstitutionName(e.target.value)}
                placeholder={tProvider("qualifications.institutionPlaceholder")}
                disabled={isAdding}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="qual-type">
                {tProvider("qualifications.typeLabel")}
              </Label>
              <select
                id="qual-type"
                value={credentialType}
                onChange={(e) =>
                  setCredentialType(e.target.value as QualificationType)
                }
                disabled={isAdding}
                className="flex h-10 w-full rounded-md border border-input bg-card px-3 py-2 text-sm text-foreground shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              >
                {QUALIFICATION_TYPES.map((typeOption) => (
                  <option key={typeOption} value={typeOption}>
                    {getTypeLabel(typeOption)}
                  </option>
                ))}
              </select>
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
                onChange={(e) => setIssueYear(e.target.value)}
                placeholder={tProvider("qualifications.issueYearPlaceholder")}
                disabled={isAdding}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="qual-document">
              {tProvider("qualifications.documentLabel")}
            </Label>
            <Input
              ref={fileInputRef}
              id="qual-document"
              type="file"
              accept={ALLOWED_DOCUMENT_MIME_TYPES.join(",")}
              onChange={handleFileChange}
              disabled={isAdding}
              className="cursor-pointer"
            />
            <p className="text-xs text-muted-foreground">
              {tProvider("qualifications.documentHint")}
            </p>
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
      </CardContent>
    </Card>
  );
}
