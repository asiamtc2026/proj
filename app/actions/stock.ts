'use server';

import { getStore } from "@/lib/store";
import type {
  ActionResult,
  PhysicalCountInput,
  StockAdjustmentInput,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function stockAdjustmentAction(
  input: StockAdjustmentInput,
): Promise<ActionResult<{ number: string }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().stockAdjustment(user, input);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function physicalCountAction(
  input: PhysicalCountInput,
): Promise<
  ActionResult<{
    number: string;
    differences: { product_id: string; system_qty: number; counted_qty: number; diff: number }[];
  }>
> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().physicalCount(user, input);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}
