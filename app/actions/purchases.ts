'use server';

import { getStore } from "@/lib/store";
import type {
  ActionResult,
  PurchaseInput,
  PurchaseInvoice,
  PurchaseReturn,
  PurchaseReturnInput,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function createPurchaseAction(
  input: PurchaseInput | Record<string, unknown>,
): Promise<ActionResult<{ invoice: PurchaseInvoice; warnings: string[] }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().createPurchase(user, input as PurchaseInput);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelPurchaseAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ invoice: PurchaseInvoice }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const invoice = await getStore().cancelPurchase(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, invoice };
  } catch (err) {
    return actionError(err);
  }
}

export async function createPurchaseReturnAction(
  input: PurchaseReturnInput,
): Promise<ActionResult<{ purchaseReturn: PurchaseReturn }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const purchaseReturn = await getStore().createPurchaseReturn(user, input);
    revalidateAll();
    return { ok: true, purchaseReturn };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelPurchaseReturnAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ purchaseReturn: PurchaseReturn }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const purchaseReturn = await getStore().cancelPurchaseReturn(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, purchaseReturn };
  } catch (err) {
    return actionError(err);
  }
}
