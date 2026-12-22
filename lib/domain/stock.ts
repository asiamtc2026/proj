// Weighted-average stock replay (ARCHITECTURE.md §2).
//
// Avg cost is DERIVED by replaying a product's movements in (date, seq)
// order: IN adds qty x unit_cost to value; OUT removes qty x current avg
// (COGS). Reversal-OUT movements remove qty x their exact unit_cost (the
// original IN value) so cancelling a purchase restores the earlier average
// exactly. COGS is rounded to 2dp at each OUT boundary; when an OUT
// empties the stock, the remaining value is taken so value ends at 0.

import type { Db, PriceLevel, Product, StockMovement } from "../types";
import { round2 } from "./money";

export interface StockState {
  qty: number;
  avg_cost: number;
  value: number;
  min_qty: number;
}

export function productMovements(db: Db, productId: string): StockMovement[] {
  return db.stock_movements
    .filter((m) => m.product_id === productId)
    .slice()
    .sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
}

/**
 * Replay one product's movements, updating cogs + avg_cost_after in place.
 * Returns the closing state. When asOf is given, only movements up to that
 * date are replayed (read-only: pass a cloned db or accept cogs refresh).
 */
export function replayProduct(
  db: Db,
  productId: string,
  asOf?: string,
): StockState {
  const movements = productMovements(db, productId).filter(
    (m) => !asOf || m.date <= asOf,
  );
  const product = db.products.find((p) => p.id === productId);
  let qty = 0;
  let value = 0;
  let lastAvg = product?.cost_price ?? 0;
  let minQty = 0;
  for (const m of movements) {
    if (m.qty_in > 0) {
      value = round2(value + m.qty_in * m.unit_cost);
      qty += m.qty_in;
      if (qty > 0) lastAvg = value / qty;
    }
    if (m.qty_out > 0) {
      let removed: number;
      if (m.doc_type === "reversal" && m.unit_cost > 0) {
        removed = round2(m.qty_out * m.unit_cost);
      } else if (qty > 0 && m.qty_out === qty) {
        removed = round2(value);
      } else {
        const avg = qty > 0 ? value / qty : lastAvg;
        removed = round2(m.qty_out * avg);
      }
      m.cogs = removed;
      value = round2(value - removed);
      qty -= m.qty_out;
      if (qty > 0) lastAvg = value / qty;
      else if (qty === 0) value = 0;
    }
    m.avg_cost_after = qty > 0 ? value / qty : lastAvg;
    if (qty < minQty) minQty = qty;
  }
  return {
    qty,
    avg_cost: qty > 0 ? value / qty : lastAvg,
    value: round2(value),
    min_qty: minQty,
  };
}

/** Current stock state for a product (replays; cheap at demo scale). */
export function stockState(db: Db, productId: string, asOf?: string): StockState {
  return replayProduct(db, productId, asOf);
}

/** Conversion factor for a product+unit (base unit = 1). */
export function unitFactor(db: Db, product: Product, unitId: string): number {
  if (unitId === product.base_unit_id) return 1;
  const pu = db.product_units.find(
    (u) => u.product_id === product.id && u.unit_id === unitId,
  );
  if (!pu) {
    const unit = db.units.find((u) => u.id === unitId);
    throw new Error(
      `Unit ${unit?.name ?? unitId} is not defined for product ${product.name}.`,
    );
  }
  return pu.factor;
}

/** Sale price per BASE unit for a price level. */
export function priceForLevel(product: Product, level: PriceLevel): number {
  if (level === "wholesale") return product.price_wholesale;
  if (level === "dealer") return product.price_dealer;
  return product.price_retail;
}

/** Next global movement sequence number. */
export function nextSeq(db: Db): number {
  let max = 0;
  for (const m of db.stock_movements) if (m.seq > max) max = m.seq;
  return max + 1;
}

/** On-hand base qty for one batch, derived from its stock movements. */
export function batchQtyOnHand(db: Db, batchId: string): number {
  let qty = 0;
  for (const m of db.stock_movements)
    if (m.batch_id === batchId) qty += m.qty_in - m.qty_out;
  return qty;
}
