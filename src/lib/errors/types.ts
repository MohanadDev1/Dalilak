export type AppErrorKind =
  | "network"
  | "timeout"
  | "session_expired"
  | "forbidden"
  | "not_found"
  | "validation"
  | "chunk_load"
  | "server"
  | "unexpected";

export type ErrorBoundaryLevel =
  | "global"
  | "route"
  | "component"
  | "async"
  | "window";

export interface ClassifiedClientError {
  kind: AppErrorKind;
  statusCode?: number;
  code?: string;
  digest?: string;
  isRetryable: boolean;
  requiresReload: boolean;
  requiresReauth: boolean;
}

export interface ErrorLogContext {
  boundaryLevel: ErrorBoundaryLevel;
  component?: string;
  action?: string;
  route?: string;
  statusCode?: number;
  extra?: Record<string, unknown>;
}

export interface SanitizedErrorRecord {
  errorId: string;
  kind: AppErrorKind;
  boundaryLevel: ErrorBoundaryLevel;
  name: string;
  message: string;
  digest?: string;
  statusCode?: number;
  route: string;
  component?: string;
  action?: string;
  timestamp: string;
  environment: string;
  appVersion: string;
  stack?: string;
  extra?: Record<string, unknown>;
}
