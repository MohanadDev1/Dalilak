export {
  removeProfileAvatarAction,
  updateUserProfileAction,
  uploadProfileAvatarAction,
} from "./actions";

export {
  ALLOWED_AVATAR_MIME_TYPES,
  AVATARS_STORAGE_BUCKET,
  MAX_AREA_LENGTH,
  MAX_AVATAR_SIZE_BYTES,
  MAX_BIO_LENGTH,
  MAX_CITY_LENGTH,
  MAX_FULL_NAME_LENGTH,
  MIN_AREA_LENGTH,
  MIN_CITY_LENGTH,
  MIN_FULL_NAME_LENGTH,
  PHONE_REGEX,
  USER_PROFILE_ERROR_CODES,
  YEMEN_CITIES_CATALOG,
} from "./constants";

export {
  getCitiesAndAreasCatalog,
  getCurrentPersonalProfile,
  requirePersonalProfile,
} from "./queries";

export {
  createUpdateUserProfileSchema,
  updateUserProfileSchema,
  type UpdateUserProfileFormValues,
  validateAvatarFileMetadata,
} from "./schemas";

export type {
  AllowedAvatarMimeType,
  AreaCatalogItem,
  CityCatalogItem,
  PersonalProfileViewModel,
  ProfileCompletionState,
  ProfileCompletionStep,
  ProfileCompletionStepKey,
  ProfileCompletionSummary,
  ProfileValidationMessages,
  UserProfileErrorCode,
} from "./types";

export {
  calculateProfileCompletion,
  formatProfileDate,
  formatProfileZodErrors,
  getProfileInitials,
  verifyImageMagicBytes,
} from "./utils";

export {
  useAvatarUpload,
  type UseAvatarUploadOptions,
  type UseAvatarUploadReturn,
} from "./hooks/use-avatar-upload";

export {
  AvatarUploadField,
  type AvatarUploadFieldProps,
} from "./components/avatar-upload-field";
export {
  ProfileCompletionCard,
  type ProfileCompletionCardProps,
} from "./components/profile-completion-card";
export {
  ProfileEditForm,
  type ProfileEditFormProps,
} from "./components/profile-edit-form";
export { ProfileView, type ProfileViewProps } from "./components/profile-view";
