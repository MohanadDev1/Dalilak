"use client";

import * as React from "react";

import { logFrontendError, resolveUserFacingErrorMessage } from "@/lib/errors";
import type { Locale } from "@/types";
import {
  removeProfileAvatarAction,
  uploadProfileAvatarAction,
} from "../actions";
import { validateAvatarFileMetadata } from "../schemas";

export interface UseAvatarUploadOptions {
  locale: Locale;
  initialAvatarUrl: string | null;
  messages: {
    avatarInvalidType: string;
    avatarTooLarge: string;
    uploadSuccess: string;
    removeSuccess: string;
    uploadFailed?: string;
  };
  onAvatarChange?: (newAvatarUrl: string | null) => void;
}

export interface UseAvatarUploadReturn {
  avatarUrl: string | null;
  isUploading: boolean;
  isRemoving: boolean;
  error: string | null;
  successMessage: string | null;
  handleFileSelect: (event: React.ChangeEvent<HTMLInputElement>) => Promise<void>;
  handleRemoveAvatar: () => Promise<void>;
  clearFeedback: () => void;
}

/**
 * Client hook managing profile image selection, client-side MIME/size validation,
 * instant preview, and server upload/removal via Supabase Storage Server Actions.
 */
export function useAvatarUpload({
  locale,
  initialAvatarUrl,
  messages,
  onAvatarChange,
}: UseAvatarUploadOptions): UseAvatarUploadReturn {
  const [avatarUrl, setAvatarUrl] = React.useState<string | null>(
    initialAvatarUrl,
  );
  const [isUploading, setIsUploading] = React.useState(false);
  const [isRemoving, setIsRemoving] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [successMessage, setSuccessMessage] = React.useState<string | null>(
    null,
  );

  const clearFeedback = React.useCallback(() => {
    setError(null);
    setSuccessMessage(null);
  }, []);

  const handleFileSelect = async (
    event: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const file = event.target.files?.[0];
    // Reset input value so selecting the same file again still triggers `onChange`
    event.target.value = "";

    if (!file) {
      return;
    }

    clearFeedback();

    const validation = validateAvatarFileMetadata(
      { type: file.type, size: file.size },
      {
        avatarInvalidType: messages.avatarInvalidType,
        avatarTooLarge: messages.avatarTooLarge,
      },
    );

    if (!validation.valid) {
      setError(validation.message);
      return;
    }

    const previousAvatarUrl = avatarUrl;
    const optimisticUrl = URL.createObjectURL(file);
    setAvatarUrl(optimisticUrl);
    setIsUploading(true);
    try {
      const formData = new FormData();
      formData.set("avatar", file);

      const result = await uploadProfileAvatarAction(formData, locale);

      if (!result.success) {
        setAvatarUrl(previousAvatarUrl);
        setError(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: messages.uploadFailed,
          }),
        );
        return;
      }

      setAvatarUrl(result.data.avatarUrl);
      setSuccessMessage(messages.uploadSuccess);
      onAvatarChange?.(result.data.avatarUrl);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "useAvatarUpload.upload",
      });
      setAvatarUrl(previousAvatarUrl);
      setError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: messages.uploadFailed,
        }),
      );
    } finally {
      URL.revokeObjectURL(optimisticUrl);
      setIsUploading(false);
    }
  };

  const handleRemoveAvatar = async () => {
    if (isRemoving || isUploading) return;
    clearFeedback();
    setIsRemoving(true);

    try {
      const result = await removeProfileAvatarAction(locale);
      if (!result.success) {
        setError(
          resolveUserFacingErrorMessage(result.error, locale, {
            domainMessage: result.error.message,
            fallback: messages.uploadFailed,
          }),
        );
        return;
      }

      setAvatarUrl(null);
      setSuccessMessage(messages.removeSuccess);
      onAvatarChange?.(null);
    } catch (err) {
      logFrontendError(err, {
        boundaryLevel: "async",
        component: "useAvatarUpload.remove",
      });
      setError(
        resolveUserFacingErrorMessage(err, locale, {
          fallback: messages.uploadFailed,
        }),
      );
    } finally {
      setIsRemoving(false);
    }
  };

  return {
    avatarUrl,
    isUploading,
    isRemoving,
    error,
    successMessage,
    handleFileSelect,
    handleRemoveAvatar,
    clearFeedback,
  };
}
