'use server';

// Edit/Delete everywhere actions (2026-12-24).
import { getStore } from "@/lib/store";
import type { ActionResult, ChequeInput, ExpenseInput } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

async function run<T extends object>(fn: (user: never) => Promise<T>): Promise<ActionResult<T>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await fn(user as never);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function deleteMasterAction(table: string, id: string) {
  return run(async (user) => getStore().deleteMaster(user, table, id));
}
export async function saveFollowUpAction(input: {
  id?: string; party_id: string; date: string; promise_date?: string | null;
  next_followup_date?: string | null;
  status: "pending" | "promised" | "partially_paid" | "disputed" | "paid"; remarks: string;
}) {
  return run(async (user) => ({ followUp: await getStore().saveFollowUp(user, input) }));
}
export async function deleteFollowUpAction(id: string) {
  return run(async (user) => getStore().deleteFollowUp(user, id));
}
export async function updateChequeAction(id: string, input: Partial<ChequeInput>) {
  return run(async (user) => ({ cheque: await getStore().updateCheque(user, id, input) }));
}
export async function deleteChequeAction(id: string) {
  return run(async (user) => getStore().deleteCheque(user, id));
}
export async function editExpenseAction(id: string, input: ExpenseInput) {
  return run(async (user) => ({ expense: await getStore().editExpense(user, id, input) }));
}
export async function deleteSalaryAction(id: string) {
  return run(async (user) => getStore().deleteSalary(user, id));
}
export async function editAdvanceAction(id: string, input: {
  employee_id: string; date: string; amount: number; installment?: number;
  mode?: "cash" | "bank"; bank_account_id?: string | null; remarks?: string;
}) {
  return run(async (user) => ({ advance: await getStore().editAdvance(user, id, input) }));
}
export async function deleteAdvanceAction(id: string) {
  return run(async (user) => getStore().deleteAdvance(user, id));
}
export async function deleteDayClosingAction(date: string) {
  return run(async (user) => getStore().deleteDayClosing(user, date));
}
export async function deleteRoleAction(id: string) {
  return run(async (user) => getStore().deleteRole(user, id));
}
export async function deleteUserAction(id: string) {
  return run(async (user) => getStore().deleteUser(user, id));
}
export async function editChatMessageAction(id: string, text: string) {
  return run(async (user) => getStore().editChatMessage(user, id, text));
}
export async function deleteChatMessageAction(id: string) {
  return run(async (user) => getStore().deleteChatMessage(user, id));
}
export async function deleteCashEntryAction(voucherId: string, reason: string) {
  return run(async (user) => ({ voucher: await getStore().deleteCashEntry(user, voucherId, reason) }));
}
export async function editCashEntryAction(
  voucherId: string,
  input: { amount: number; date: string; narration?: string },
) {
  return run(async (user) => ({ voucher: await getStore().editCashEntry(user, voucherId, input) }));
}

export async function deleteStockEntryAction(docId: string) {
  return run(async (user) => getStore().deleteStockEntry(user, docId));
}
