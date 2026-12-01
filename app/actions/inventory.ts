'use server';

import { getStore } from "@/lib/store";
import type { ProductInput } from "@/lib/domain/documents";
import type {
  ActionResult,
  Category,
  OpeningStockInput,
  Product,
  Unit,
  Voucher,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function saveProductAction(
  input: ProductInput | Record<string, unknown>,
): Promise<ActionResult<{ product: Product }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const product = await getStore().saveProduct(user, input as ProductInput);
    revalidateAll();
    return { ok: true, product };
  } catch (err) {
    return actionError(err);
  }
}

export async function deactivateProductAction(
  id: string,
): Promise<ActionResult<{ product: Product }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const product = await getStore().deactivateProduct(user, id);
    revalidateAll();
    return { ok: true, product };
  } catch (err) {
    return actionError(err);
  }
}

export async function saveCategoryAction(input: {
  id?: string;
  name: string;
  parent_id?: string | null;
  active?: boolean;
}): Promise<ActionResult<{ category: Category }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const category = await getStore().saveCategory(user, input);
    revalidateAll();
    return { ok: true, category };
  } catch (err) {
    return actionError(err);
  }
}

export async function saveUnitAction(input: {
  id?: string;
  name: string;
  active?: boolean;
}): Promise<ActionResult<{ unit: Unit }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const unit = await getStore().saveUnit(user, input);
    revalidateAll();
    return { ok: true, unit };
  } catch (err) {
    return actionError(err);
  }
}

export async function importProductsAction(
  rows: ProductInput[] | Record<string, unknown>[],
): Promise<ActionResult<{ created: number; updated: number; errors: string[] }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().importProducts(user, rows as ProductInput[]);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function openingStockAction(
  input: OpeningStockInput,
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const voucher = await getStore().openingStock(user, input);
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}
