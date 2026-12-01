'use server';

// Auth actions (ARCHITECTURE.md §8).

import { redirect } from "next/navigation";
import { signIn, signOut } from "@/lib/auth";
import type { ActionResult } from "@/lib/types";

export async function loginAction(
  email: string,
  password: string,
): Promise<ActionResult> {
  const result = await signIn(email, password);
  if (!result.ok)
    return { ok: false, error: result.error ?? "Wrong email or password." };
  return { ok: true };
}

/** Form-action friendly: usable directly as <form action={logoutAction}>. */
export async function logoutAction(formData?: FormData): Promise<void> {
  void formData;
  await signOut();
  redirect("/login");
}
