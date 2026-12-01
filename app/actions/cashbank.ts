'use server';

import { getStore } from "@/lib/store";
import type {
  ActionResult,
  BankAccount,
  Expense,
  ExpenseInput,
  ReceiptInput,
  SupplierPaymentInput,
  TransferInput,
  Voucher,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function receivePaymentAction(
  input: ReceiptInput | Record<string, unknown>,
): Promise<ActionResult<{ voucher: Voucher | null; cheque: import("@/lib/types").Cheque | null }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().receivePayment(user, input as ReceiptInput);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function paySupplierAction(
  input: SupplierPaymentInput | Record<string, unknown>,
): Promise<ActionResult<{ voucher: Voucher | null; cheque: import("@/lib/types").Cheque | null }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().paySupplier(user, input as SupplierPaymentInput);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function addExpenseAction(
  input: ExpenseInput,
): Promise<ActionResult<{ expense: Expense }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const expense = await getStore().addExpense(user, input);
    revalidateAll();
    return { ok: true, expense };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelExpenseAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ expense: Expense }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const expense = await getStore().cancelExpense(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, expense };
  } catch (err) {
    return actionError(err);
  }
}

export async function transferAction(
  input: TransferInput,
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const voucher = await getStore().transfer(user, input);
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}

export async function saveBankAccountAction(input: {
  id?: string;
  bank_name: string;
  branch?: string | null;
  account_title: string;
  account_no: string;
  active?: boolean;
  opening_balance?: number;
}): Promise<ActionResult<{ bankAccount: BankAccount }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const bankAccount = await getStore().saveBankAccount(user, input);
    revalidateAll();
    return { ok: true, bankAccount };
  } catch (err) {
    return actionError(err);
  }
}

export async function markClearedAction(
  lineId: string,
  cleared: boolean,
): Promise<ActionResult> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    await getStore().markCleared(user, lineId, cleared);
    revalidateAll();
    return { ok: true };
  } catch (err) {
    return actionError(err);
  }
}

export async function dayClosingAction(
  input: number | { date?: string; counted?: number; counted_cash?: number },
  countedCashArg?: number,
): Promise<
  ActionResult<{ system_cash: number; counted_cash: number; difference: number }>
> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const { todayPKT } = await import("@/lib/format");
    const date = typeof input === "object" ? (input.date ?? todayPKT()) : todayPKT();
    const countedCash =
      typeof input === "object" ? (input.counted ?? input.counted_cash ?? countedCashArg ?? 0) : input;
    const record = await getStore().dayClosing(user, date, countedCash);
    revalidateAll();
    return {
      ok: true,
      system_cash: record.system_cash,
      counted_cash: record.counted_cash,
      difference: record.difference,
    };
  } catch (err) {
    return actionError(err);
  }
}
