"use client";

import * as React from "react";
import { AlertCircle, Camera, CheckCircle2, Trash2 } from "lucide-react";
import { useTranslations } from "next-intl";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Text } from "@/components/ui/typography";
import type { Locale } from "@/types";
import { ALLOWED_AVATAR_MIME_TYPES } from "../constants";
import { useAvatarUpload } from "../hooks/use-avatar-upload";
import { getProfileInitials } from "../utils";

export interface AvatarUploadFieldProps {
  locale: Locale;
  fullName: string;
  initialAvatarUrl: string | null;
  disabled?: boolean;
  onAvatarChange?: (newAvatarUrl: string | null) => void;
}

export function AvatarUploadField({
  locale,
  fullName,
  initialAvatarUrl,
  disabled = false,
  onAvatarChange,
}: AvatarUploadFieldProps) {
  const tProfile = useTranslations("UserProfile");
  const tValidation = useTranslations("Validation");
  const tUpload = useTranslations("Common.fileUpload");
  const tCommon = useTranslations("Common");
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);
  const [isRemoveConfirmOpen, setIsRemoveConfirmOpen] = React.useState(false);

  const {
    avatarUrl,
    isUploading,
    isRemoving,
    error,
    successMessage,
    handleFileSelect,
    handleRemoveAvatar,
  } = useAvatarUpload({
    locale,
    initialAvatarUrl,
    messages: {
      avatarInvalidType: tValidation("avatarInvalidType"),
      avatarTooLarge: tValidation("avatarTooLarge"),
      uploadSuccess: tProfile("avatar.uploadSuccess"),
      removeSuccess: tProfile("avatar.removeSuccess"),
      uploadFailed: tUpload("stateUploadFailed"),
    },
    onAvatarChange,
  });

  const initials = getProfileInitials(fullName);
  const isBusy = disabled || isUploading || isRemoving;

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center gap-4">
        <Avatar size="xl" className="size-20 text-xl ring-2 ring-border">
          {avatarUrl ? (
            <AvatarImage src={avatarUrl} alt={fullName} />
          ) : null}
          <AvatarFallback>{initials}</AvatarFallback>
        </Avatar>

        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept={ALLOWED_AVATAR_MIME_TYPES.join(",")}
              onChange={handleFileSelect}
              disabled={isBusy}
              className="sr-only"
              aria-label={tProfile("avatar.uploadButton")}
            />

            <Button
              type="button"
              variant="secondary"
              size="sm"
              isLoading={isUploading}
              disabled={isBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              {!isUploading && <Camera className="size-4" aria-hidden="true" />}
              <span>
                {isUploading
                  ? tProfile("avatar.uploadingButton")
                  : tProfile("avatar.uploadButton")}
              </span>
            </Button>

            {avatarUrl && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                isLoading={isRemoving}
                disabled={isBusy}
                onClick={() => setIsRemoveConfirmOpen(true)}
              >
                {!isRemoving && (
                  <Trash2
                    className="size-4 text-destructive"
                    aria-hidden="true"
                  />
                )}
                <span>
                  {isRemoving
                    ? tProfile("avatar.removingButton")
                    : tProfile("avatar.removeButton")}
                </span>
              </Button>
            )}
          </div>

          <Text variant="muted" className="text-xs">
            {tProfile("avatar.allowedFormatsHint")}
          </Text>
        </div>
      </div>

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

      {/* Profile Image Removal Confirmation Dialog */}
      <Dialog
        open={isRemoveConfirmOpen}
        onOpenChange={(open) => {
          if (!open && !isRemoving) {
            setIsRemoveConfirmOpen(false);
          }
        }}
      >
        <DialogContent
          data-avatar-remove-dialog="true"
          className="max-w-md"
        >
          <DialogHeader>
            <DialogTitle>{tProfile("avatar.removeConfirmTitle")}</DialogTitle>
            <DialogDescription>
              {tProfile("avatar.removeConfirmDesc")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="gap-2">
            <Button
              type="button"
              variant="outline"
              disabled={isRemoving}
              onClick={() => setIsRemoveConfirmOpen(false)}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              isLoading={isRemoving}
              disabled={isRemoving}
              onClick={async () => {
                await handleRemoveAvatar();
                setIsRemoveConfirmOpen(false);
              }}
            >
              {tProfile("avatar.confirmRemoveButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
