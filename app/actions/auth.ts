'use server';

// Auth actions (ARCHITECTURE.md §8).

import { redirect } from "next/navigation";
import { signOut } from "@/lib/auth";

/** Form-action friendly: usable directly as <form action={logoutAction}>. */
export async function logoutAction(formData?: FormData): Promise<void> {
  void formData;
  await signOut();
  redirect("/login");
}
