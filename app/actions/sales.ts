'use server';

import { getStore } from "@/lib/store";
import type {
  ActionResult,
  SaleInput,
  SaleInvoice,
  SaleReturn,
  SaleReturnInput,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function createSaleAction(
  input: SaleInput | Record<string, unknown>,
): Promise<ActionResult<{ invoice: SaleInvoice; warnings: string[] }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().createSale(user, input as SaleInput);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelSaleAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ invoice: SaleInvoice }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const invoice = await getStore().cancelSale(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, invoice };
  } catch (err) {
    return actionError(err);
  }
}

export async function createSaleReturnAction(
  input: Omit<SaleReturnInput, "lines"> & {
    lines: { sale_line_id: string; qty_base: number; action: string }[];
  },
): Promise<ActionResult<{ saleReturn: SaleReturn }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const normalized: SaleReturnInput = {
      ...input,
      lines: input.lines.map((l) => ({
        sale_line_id: l.sale_line_id,
        qty_base: l.qty_base,
        action: l.action === "damage" ? "damage" : "restock",
      })),
    };
    const saleReturn = await getStore().createSaleReturn(user, normalized);
    revalidateAll();
    return { ok: true, saleReturn };
  } catch (err) {
    return actionError(err);
  }
}

export async function cancelSaleReturnAction(
  id: string,
  reason?: string,
): Promise<ActionResult<{ saleReturn: SaleReturn }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const saleReturn = await getStore().cancelSaleReturn(user, id, reason?.trim() || "Cancelled by user");
    revalidateAll();
    return { ok: true, saleReturn };
  } catch (err) {
    return actionError(err);
  }
}
