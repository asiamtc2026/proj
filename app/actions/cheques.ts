'use server';

import { getStore } from "@/lib/store";
import { todayPKT } from "@/lib/format";
import type { ActionResult, Cheque, ChequeInput } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export async function createChequeAction(
  input: ChequeInput,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const cheque = await getStore().createCheque(user, input);
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}

export async function depositChequeAction(
  id: string,
  bankAccountId: string,
  date?: string,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const cheque = await getStore().depositCheque(user, id, bankAccountId, date ?? todayPKT());
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}

export async function clearChequeAction(
  id: string,
  date?: string,
  bankAccountId?: string,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const cheque = await getStore().clearCheque(user, id, date ?? todayPKT(), bankAccountId);
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}

export async function bounceChequeAction(
  id: string,
  dateOrCharges?: string | number,
  chargesArg?: number,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const date = typeof dateOrCharges === "string" ? dateOrCharges : todayPKT();
    const charges = typeof dateOrCharges === "number" ? dateOrCharges : (chargesArg ?? 0);
    const cheque = await getStore().bounceCheque(user, id, date, charges);
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelChequeAction(
  id: string,
  dateOrReason?: string,
  reasonArg?: string,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const isDate = dateOrReason !== undefined && DATE_RE.test(dateOrReason);
    const date = isDate ? dateOrReason : todayPKT();
    const reason = isDate ? reasonArg : dateOrReason;
    const cheque = await getStore().cancelCheque(user, id, date, reason);
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}

export async function endorseChequeAction(
  id: string,
  supplierId: string,
  allocations?: { invoice_id: string; amount: number }[],
  date?: string,
): Promise<ActionResult<{ cheque: Cheque }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const cheque = await getStore().endorseCheque(user, id, supplierId, allocations, date ?? todayPKT());
    revalidateAll();
    return { ok: true, cheque };
  } catch (err) {
    return actionError(err);
  }
}
