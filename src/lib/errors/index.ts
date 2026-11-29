export {
  AppClientError,
  classifyClientError,
  getErrorTranslationKey,
  isSafeUserMessage,
  resolveUserFacingErrorMessage,
} from "./classify-error";
export {
  SENSITIVE_KEY_PATTERN,
  logFrontendError,
  registerErrorReporter,
  sanitizeSensitiveExtra,
  scrubSensitiveText,
  type ErrorReporterSink,
} from "./error-logger";
export { initClientErrorMonitoring } from "./sentry-client";
export {
  isValidSentryDsn,
  resolvePublicSentryDsn,
  resolveSentryEnvironment,
  resolveSentryRelease,
  resolveServerSentryDsn,
  scrubSentryEvent,
} from "./sentry-config";
export { safeFetchJson, type SafeFetchJsonOptions } from "./safe-fetch";
export type {
  AppErrorKind,
  ClassifiedClientError,
  ErrorBoundaryLevel,
  ErrorLogContext,
  SanitizedErrorRecord,
} from "./types";
