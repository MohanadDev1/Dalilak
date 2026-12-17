export type LaravelLocale = "ar" | "en";

export type LaravelFieldErrors = Record<string, string[]>;

export interface LaravelApiError {
  code: string;
  message: string;
  status: number;
  requestId: string;
  fieldErrors?: LaravelFieldErrors;
  retryAfterSeconds?: number;
}

export interface LaravelApiSuccess<T> {
  ok: true;
  status: number;
  data: T;
  requestId: string;
  headers: Headers;
}

export interface LaravelApiFailure {
  ok: false;
  status: number;
  error: LaravelApiError;
  requestId: string;
  headers?: Headers;
}

export type LaravelApiResult<T> = LaravelApiSuccess<T> | LaravelApiFailure;

export interface LaravelFetchOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  headers?: Record<string, string | undefined>;
  /** Server-side HttpOnly session token forwarded as Authorization: Bearer <token>. */
  bearerToken?: string | null;
  /** Optional internal probe token forwarded as X-Internal-Token. */
  internalToken?: string | null;
  locale?: LaravelLocale | string | null;
  requestId?: string | null;
  timeoutMs?: number;
  maxBodyBytes?: number;
  baseUrlOverride?: string;
  signal?: AbortSignal;
  /** Optional fetch implementation override for deterministic unit testing. */
  fetchImpl?: typeof fetch;
}
