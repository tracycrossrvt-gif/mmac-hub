import "server-only";

import { isAuthError } from "@supabase/supabase-js";

// "unauthenticated": Auth answered and said no (no session, bad or expired token,
// wrong email or password). "unavailable": Auth could not answer (network failure,
// 5xx, 429 rate limit, an unreadable response, or anything thrown). Classified by
// auth-js type and HTTP status only, never by message text. Neither grants access.
export type AuthFailure = "unauthenticated" | "unavailable";

export function classifyAuthError(error: unknown): AuthFailure {
  if (!isAuthError(error)) return "unavailable";
  const status = error.status;
  return typeof status === "number" && status >= 400 && status < 500 && status !== 429
    ? "unauthenticated"
    : "unavailable";
}

// Error class name and HTTP status only, e.g. "AuthRetryableFetchError 503".
// Never the message, code, tokens, emails or user IDs.
export function authErrorLabel(error: unknown): string {
  const rawName = (error as { name?: unknown } | null)?.name;
  const name = typeof rawName === "string" && /^[A-Za-z]{1,64}$/.test(rawName) ? rawName : "UnrecognizedError";
  const status = isAuthError(error) ? error.status : undefined;
  return typeof status === "number" && Number.isInteger(status) ? `${name} ${status}` : name;
}

export function logAuthUnavailable(error: unknown) {
  console.error(authErrorLabel(error));
}
