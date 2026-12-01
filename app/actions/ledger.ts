'use server';

import { getStore } from "@/lib/store";
import type {
  Account,
  ActionResult,
  JournalInput,
  Voucher,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function createJournalAction(
  input: Omit<JournalInput, "type"> & { type: string },
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const allowed = ["journal", "contra", "cash_receipt", "cash_payment", "bank_receipt", "bank_payment"] as const;
    const type = (allowed as readonly string[]).includes(input.type)
      ? (input.type as JournalInput["type"])
      : "journal";
    const voucher = await getStore().createJournal(user, { ...input, type });
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelVoucherAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const voucher = await getStore().cancelVoucher(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}

export async function saveAccountAction(input: {
  id?: string;
  code?: string;
  name: string;
  type: string;
  group_name?: string | null;
  active?: boolean;
}): Promise<ActionResult<{ account: Account }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const allowed: Account["type"][] = ["asset", "liability", "equity", "income", "expense"];
    const type = allowed.includes(input.type as Account["type"])
      ? (input.type as Account["type"])
      : "expense";
    const account = await getStore().saveAccount(user, {
      ...input,
      type,
      group_name: input.group_name ?? undefined,
    });
    revalidateAll();
    return { ok: true, account };
  } catch (err) {
    return actionError(err);
  }
}
