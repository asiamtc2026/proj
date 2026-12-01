'use server';

import { getStore } from "@/lib/store";
import type { SalesmanInput } from "@/lib/domain/documents";
import type { ActionResult, Salesman, Voucher } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function saveSalesmanAction(
  input: Omit<SalesmanInput, "commission_on" | "status"> & {
    commission_on?: string;
    status?: string;
  },
): Promise<ActionResult<{ salesman: Salesman }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const salesman = await getStore().saveSalesman(user, {
      ...input,
      commission_on: input.commission_on === "recovery" ? "recovery" : "sales",
      status: input.status === "inactive" ? "inactive" : "active",
    });
    revalidateAll();
    return { ok: true, salesman };
  } catch (err) {
    return actionError(err);
  }
}

export async function payCommissionAction(
  salesmanId: string,
  amount: number,
  mode: "cash" | "bank",
  bankAccountId?: string | null,
  date?: string,
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const voucher = await getStore().payCommission(user, salesmanId, amount, mode, bankAccountId, date);
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}
