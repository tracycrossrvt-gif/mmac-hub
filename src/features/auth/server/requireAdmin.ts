import "server-only";

import { redirect } from "next/navigation";
import type { User } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/server";
import { getAdminUserIds } from "./adminAllowlist";
import { classifyAuthError, logAuthUnavailable } from "./authErrors";

type AdminAccess =
  | { allowed: true; user: User }
  | { allowed: false; reason: "configuration" | "unauthenticated" | "forbidden" | "unavailable" };

export async function getAdminAccess(): Promise<AdminAccess> {
  const adminIds = getAdminUserIds();
  if (!adminIds) return { allowed: false, reason: "configuration" };

  let user: User | null;
  try {
    const supabase = await createClient();
    // Verify with Supabase Auth. Never authorize from getSession(), form fields,
    // email, or editable user metadata.
    const { data, error } = await supabase.auth.getUser();
    if (error) {
      if (classifyAuthError(error) === "unauthenticated") return { allowed: false, reason: "unauthenticated" };
      logAuthUnavailable(error);
      return { allowed: false, reason: "unavailable" };
    }
    user = data.user;
  } catch (error) {
    // Connection/configuration/verification failures cannot grant access.
    logAuthUnavailable(error);
    return { allowed: false, reason: "unavailable" };
  }
  if (!user) return { allowed: false, reason: "unauthenticated" };
  if (!adminIds.has(user.id.toLowerCase())) {
    return { allowed: false, reason: "forbidden" };
  }
  return { allowed: true, user };
}

export const accessDestination = {
  unauthenticated: "/admin/login",
  unavailable: "/admin/unavailable",
  forbidden: "/admin/denied",
  configuration: "/admin/denied",
} as const;

export async function requireAdmin(): Promise<User> {
  const access = await getAdminAccess();
  if (!access.allowed) redirect(accessDestination[access.reason]);
  return access.user;
}
