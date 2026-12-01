// Shared helpers for server actions (not a 'use server' module itself).

import { revalidatePath } from "next/cache";
import { getSession } from "@/lib/auth";
import { DomainError } from "@/lib/domain/money";
import type { SessionUser } from "@/lib/types";

export async function requireSession(): Promise<SessionUser | null> {
  return getSession();
}

export function actionError(err: unknown): { ok: false; error: string; code?: string } {
  if (err instanceof DomainError) {
    return { ok: false, error: err.message, code: err.code };
  }
  // Permission errors from assertCan are plain Errors with a clear message.
  if (err instanceof Error) return { ok: false, error: err.message };
  return { ok: false, error: "Something went wrong." };
}

export const SIGNED_OUT = {
  ok: false as const,
  error: "Please sign in to continue.",
  code: "signed_out",
};

export function revalidateAll(): void {
  revalidatePath("/", "layout");
}
