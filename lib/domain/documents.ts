// Document mutations: every posting path in ARCHITECTURE.md §4 + §8.
// Each function takes a Db snapshot (already cloned by the store), the
// acting user and a typed input; it validates fully, mutates the snapshot
// and returns the created entity. Throwing DomainError aborts the store
// write, so a failed mutation changes nothing (atomic).

import type {
  Category,
  Cheque,
  ChequeInput,
  Db,
  Employee,
  Expense,
  ExpenseInput,
  JournalInput,
  OpeningBalancesInput,
  OpeningStockInput,
  Party,
  PhysicalCountInput,
  PriceLevel,
  Product,
  ProductBatch,
  ProductFlow,
  PurchaseInput,
  PurchaseInvoice,
  PurchaseReturn,
  PurchaseReturnInput,
  ReceiptInput,
  Salary,
  SaleInput,
  SaleLineInput,
  SaleInvoice,
  SaleReturn,
  SaleReturnInput,
  Salesman,
  SessionUser,
  StockAdjustmentInput,
  SupplierPaymentInput,
  TransferInput,
  Unit,
  Voucher,
} from "../types";
import { assertCan } from "../permissions";
import {
  assertDate,
  assertNonNegative,
  assertPeriodOpen,
  monthEnd,
  assertPositive,
  fail,
  fyLabel,
  newId,
  nextNumber,
  nowISO,
  round2,
} from "./money";
import { batchQtyOnHand, priceForLevel, replayProduct, unitFactor } from "./stock";
import {
  ACCT,
  acctByCode,
  acctById,
  addAllocations,
  addMovement,
  allocateOldestFirst,
  assertFunds,
  audit,
  bankGlId,
  cr,
  dr,
  partyPayable,
  partyReceivable,
  postVoucher,
  purchasePending,
  replayAndSync,
  reverseVoucher,
  salePending,
  syncCogsAdjustments,
  validateAllocations,
  voucherCounterType,
} from "./ledger";

// ---------------------------------------------------------------------------
// Small lookups
// ---------------------------------------------------------------------------

function getParty(db: Db, id: string): Party {
  const p = db.parties.find((x) => x.id === id);
  if (!p) fail("Party not found.");
  return p;
}

function getProduct(db: Db, id: string): Product {
  const p = db.products.find((x) => x.id === id);
  if (!p) fail("Product not found.");
  return p;
}

function getBankGl(db: Db, bankAccountId: string | null | undefined): string {
  if (!bankAccountId) fail("Select a bank account.");
  return bankGlId(db, bankAccountId);
}

function cashId(db: Db): string {
  return acctByCode(db, ACCT.CASH).id;
}

function moneyAccountId(
  db: Db,
  mode: "cash" | "bank",
  bankAccountId?: string | null,
): string {
  return mode === "cash" ? cashId(db) : getBankGl(db, bankAccountId);
}

/** Refresh sale-line cogs from movements using creation-order matching. */
function refreshSaleLineCogs(db: Db, invoiceId: string): void {
  const lines = db.sale_lines.filter((l) => l.invoice_id === invoiceId);
  const byProduct = new Map<string, typeof lines>();
  for (const l of lines) {
    const arr = byProduct.get(l.product_id) ?? [];
    arr.push(l);
    byProduct.set(l.product_id, arr);
  }
  for (const [productId, productLines] of byProduct) {
    const movements = db.stock_movements
      .filter((m) => m.doc_id === invoiceId && m.product_id === productId && m.qty_out > 0 && m.doc_type === "sale")
      .sort((a, b) => a.seq - b.seq);
    productLines.forEach((line, i) => {
      if (movements[i]) line.cogs = movements[i].cogs;
    });
  }
}

// ---------------------------------------------------------------------------
// Masters: categories, units, products, parties, accounts, banks, salesmen,
// employees
// ---------------------------------------------------------------------------

export function saveCategory(
  db: Db,
  user: SessionUser,
  input: { id?: string; name: string; parent_id?: string | null; active?: boolean },
): Category {
  assertCan(user, "inventory", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Category name is required.");
  if (input.id) {
    const cat = db.categories.find((c) => c.id === input.id);
    if (!cat) fail("Category not found.");
    const old = { ...cat };
    cat.name = input.name.trim();
    cat.parent_id = input.parent_id ?? null;
    if (input.active !== undefined) cat.active = input.active;
    audit(db, user, "update", "category", cat.id, `Category ${cat.name} updated`, old, cat);
    return cat;
  }
  const cat: Category = {
    id: newId(),
    name: input.name.trim(),
    parent_id: input.parent_id ?? null,
    active: input.active ?? true,
  };
  db.categories.push(cat);
  audit(db, user, "create", "category", cat.id, `Category ${cat.name} created`, undefined, cat);
  return cat;
}

export function saveUnit(
  db: Db,
  user: SessionUser,
  input: { id?: string; name: string; active?: boolean },
): Unit {
  assertCan(user, "inventory", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Unit name is required.");
  if (input.id) {
    const unit = db.units.find((u) => u.id === input.id);
    if (!unit) fail("Unit not found.");
    const old = { ...unit };
    unit.name = input.name.trim();
    if (input.active !== undefined) unit.active = input.active;
    audit(db, user, "update", "unit", unit.id, `Unit ${unit.name} updated`, old, unit);
    return unit;
  }
  const unit: Unit = { id: newId(), name: input.name.trim(), active: input.active ?? true };
  db.units.push(unit);
  audit(db, user, "create", "unit", unit.id, `Unit ${unit.name} created`, undefined, unit);
  return unit;
}

export interface ProductInput {
  id?: string;
  code?: string;
  barcode?: string | null;
  name: string;
  category_id?: string;
  subcategory_id?: string | null;
  brand?: string | null;
  size?: string | null;
  colour?: string | null;
  description?: string | null;
  image_url?: string | null;
  base_unit_id: string;
  cost_price?: number;
  price_retail?: number;
  price_wholesale?: number;
  price_dealer?: number;
  min_price?: number;
  reorder_level?: number;
  max_level?: number;
  active?: boolean;
  units?: { unit_id: string; factor: number }[];
}

function recordPriceChange(
  db: Db,
  user: SessionUser,
  productId: string,
  field: "cost" | "retail" | "wholesale" | "dealer" | "min",
  oldValue: number,
  newValue: number,
  source: string,
): void {
  if (round2(oldValue) === round2(newValue)) return;
  db.price_history.push({
    id: newId(),
    product_id: productId,
    field,
    old_value: round2(oldValue),
    new_value: round2(newValue),
    changed_by: user.id,
    changed_at: nowISO(),
    source,
  });
}

export function saveProduct(db: Db, user: SessionUser, input: ProductInput): Product {
  assertCan(user, "inventory", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Product name is required.");
  // Category is no longer part of the product flow (Product -> Flow ->
  // Batch). Keep the column for data compatibility: existing products keep
  // theirs, new ones fall back to a hidden "General" category.
  if (input.category_id && !db.categories.some((c) => c.id === input.category_id)) fail("Category not found.");
  if (!input.category_id && !input.id) {
    let general = db.categories.find((c) => c.name.trim().toLowerCase() === "general" && !c.parent_id);
    if (!general) {
      general = { id: newId(), name: "General", parent_id: null, active: true };
      db.categories.push(general);
    }
    input = { ...input, category_id: general.id };
  }
  if (!db.units.some((u) => u.id === input.base_unit_id)) fail("Base unit not found.");
  for (const u of input.units ?? []) {
    if (!Number.isInteger(u.factor) || u.factor < 1)
      fail("Unit conversion factor must be a whole number of 1 or more.");
    if (u.unit_id === input.base_unit_id)
      fail("The base unit cannot also be an alternate unit.");
  }
  const code = (input.code ?? "").trim();
  if (input.id) {
    const product = getProduct(db, input.id);
    const hasTx = db.stock_movements.some((m) => m.product_id === product.id);
    if (hasTx && input.base_unit_id !== product.base_unit_id)
      fail("Base unit cannot be changed after stock transactions exist.");
    if (code && code !== product.code) {
      if (db.products.some((p) => p.code === code && p.id !== product.id))
        fail(`Product code ${code} already exists.`, "duplicate_code");
      product.code = code;
    }
    const old = { ...product };
    product.barcode = input.barcode ?? product.barcode;
    product.name = input.name.trim();
    if (input.category_id) product.category_id = input.category_id;
    product.subcategory_id = input.subcategory_id ?? null;
    product.brand = input.brand ?? null;
    product.size = input.size ?? null;
    product.colour = input.colour ?? null;
    product.description = input.description ?? null;
    product.image_url = input.image_url ?? null;
    product.base_unit_id = input.base_unit_id;
    const priceFields: [keyof Product, "cost" | "retail" | "wholesale" | "dealer" | "min", number | undefined][] = [
      ["cost_price", "cost", input.cost_price],
      ["price_retail", "retail", input.price_retail],
      ["price_wholesale", "wholesale", input.price_wholesale],
      ["price_dealer", "dealer", input.price_dealer],
      ["min_price", "min", input.min_price],
    ];
    for (const [key, field, value] of priceFields) {
      if (value !== undefined) {
        assertNonNegative(value, "Price");
        recordPriceChange(db, user, product.id, field, product[key] as number, value, "manual");
        (product[key] as number) = round2(value);
      }
    }
    if (input.reorder_level !== undefined) product.reorder_level = input.reorder_level;
    if (input.max_level !== undefined) product.max_level = input.max_level;
    if (input.active !== undefined) product.active = input.active;
    if (input.units) {
      db.product_units = db.product_units.filter((u) => u.product_id !== product.id);
      for (const u of input.units)
        db.product_units.push({ id: newId(), product_id: product.id, unit_id: u.unit_id, factor: u.factor });
    }
    audit(db, user, "update", "product", product.id, `Product ${product.name} updated`, old, product);
    return product;
  }
  let finalCode = code;
  if (!finalCode) {
    let n = db.products.length + 1;
    finalCode = `P-${String(n).padStart(4, "0")}`;
    while (db.products.some((p) => p.code === finalCode)) {
      n += 1;
      finalCode = `P-${String(n).padStart(4, "0")}`;
    }
  } else if (db.products.some((p) => p.code === finalCode)) {
    fail(`Product code ${finalCode} already exists.`, "duplicate_code");
  }
  const product: Product = {
    id: newId(),
    code: finalCode,
    barcode: input.barcode ?? null,
    name: input.name.trim(),
    category_id: input.category_id as string,
    subcategory_id: input.subcategory_id ?? null,
    brand: input.brand ?? null,
    size: input.size ?? null,
    colour: input.colour ?? null,
    description: input.description ?? null,
    image_url: input.image_url ?? null,
    base_unit_id: input.base_unit_id,
    cost_price: round2(input.cost_price ?? 0),
    price_retail: round2(input.price_retail ?? 0),
    price_wholesale: round2(input.price_wholesale ?? 0),
    price_dealer: round2(input.price_dealer ?? 0),
    min_price: round2(input.min_price ?? 0),
    reorder_level: input.reorder_level ?? 0,
    max_level: input.max_level ?? 0,
    active: input.active ?? true,
    created_at: nowISO(),
  };
  db.products.push(product);
  for (const u of input.units ?? [])
    db.product_units.push({ id: newId(), product_id: product.id, unit_id: u.unit_id, factor: u.factor });
  audit(db, user, "create", "product", product.id, `Product ${product.name} created`, undefined, product);
  return product;
}

export function deactivateProduct(db: Db, user: SessionUser, id: string): Product {
  assertCan(user, "inventory", "edit");
  const product = getProduct(db, id);
  product.active = false;
  audit(db, user, "deactivate", "product", id, `Product ${product.name} deactivated`);
  return product;
}

/** Old local db.json / backups predate flows+batches; normalize in place. */
function ensureFlowTables(db: Db): void {
  if (!Array.isArray(db.product_flows)) db.product_flows = [];
  if (!Array.isArray(db.product_batches)) db.product_batches = [];
}

/**
 * Hard-delete a product that has never been used. Any sale/purchase/return
 * line or stock movement referencing it blocks the delete (deactivate
 * instead); otherwise the product, its units, price history, flows and
 * batches are removed and the delete is audited.
 */
export function deleteProduct(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "inventory", "edit");
  ensureFlowTables(db);
  const product = getProduct(db, id);
  const counts: [string, number][] = [
    ["sale line(s)", db.sale_lines.filter((l) => l.product_id === id).length],
    ["purchase line(s)", db.purchase_lines.filter((l) => l.product_id === id).length],
    ["sale return line(s)", db.sale_return_lines.filter((l) => l.product_id === id).length],
    ["purchase return line(s)", db.purchase_return_lines.filter((l) => l.product_id === id).length],
    ["stock movement(s)", db.stock_movements.filter((m) => m.product_id === id).length],
  ];
  const used = counts.filter(([, n]) => n > 0);
  if (used.length)
    fail(
      `Product ${product.name} cannot be deleted: it is used in ${used
        .map(([label, n]) => `${n} ${label}`)
        .join(", ")}. Deactivate it instead.`,
      "product_in_use",
    );
  const old = { ...product };
  db.product_batches = db.product_batches.filter((b) => b.product_id !== id);
  db.product_flows = db.product_flows.filter((f) => f.product_id !== id);
  db.product_units = db.product_units.filter((u) => u.product_id !== id);
  db.price_history = db.price_history.filter((h) => h.product_id !== id);
  db.products = db.products.filter((x) => x.id !== id);
  audit(db, user, "delete", "product", id, `Product ${product.name} (${product.code}) deleted`, old, undefined);
  return { id };
}

export interface ProductFlowInput {
  id?: string;
  product_id: string;
  name: string;
  active?: boolean;
}

export function saveProductFlow(db: Db, user: SessionUser, input: ProductFlowInput): ProductFlow {
  assertCan(user, "inventory", input.id ? "edit" : "add");
  ensureFlowTables(db);
  const product = getProduct(db, input.product_id);
  const name = input.name?.trim();
  if (!name) fail("Flow name is required.");
  const duplicate = db.product_flows.some(
    (f) => f.product_id === product.id && f.id !== input.id && f.name.toLowerCase() === name.toLowerCase(),
  );
  if (duplicate) fail(`Flow ${name} already exists for ${product.name}.`, "duplicate_flow");
  if (input.id) {
    const flow = db.product_flows.find((f) => f.id === input.id);
    if (!flow) fail("Flow not found.");
    if (flow.product_id !== product.id) fail("A flow cannot be moved to another product.");
    const old = { ...flow };
    flow.name = name;
    if (input.active !== undefined) flow.active = input.active;
    audit(db, user, "update", "product_flow", flow.id, `Flow ${flow.name} updated for ${product.name}`, old, flow);
    return flow;
  }
  const flow: ProductFlow = {
    id: newId(),
    product_id: product.id,
    name,
    active: input.active ?? true,
    created_at: nowISO(),
  };
  db.product_flows.push(flow);
  audit(db, user, "create", "product_flow", flow.id, `Flow ${flow.name} created for ${product.name}`, undefined, flow);
  return flow;
}

export function deleteProductFlow(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "inventory", "edit");
  ensureFlowTables(db);
  const flow = db.product_flows.find((f) => f.id === id);
  if (!flow) fail("Flow not found.");
  const lineRefs =
    db.sale_lines.filter((l) => l.flow_id === id).length +
    db.purchase_lines.filter((l) => l.flow_id === id).length;
  const movementRefs = db.stock_movements.filter((m) => m.flow_id === id).length;
  if (lineRefs > 0 || movementRefs > 0)
    fail(
      `Flow ${flow.name} cannot be deleted: it is used in ${lineRefs} invoice line(s) and ${movementRefs} stock movement(s). Deactivate it instead.`,
      "flow_in_use",
    );
  // Unreferenced batches under the flow go with it.
  const batches = db.product_batches.filter((b) => b.flow_id === id);
  for (const b of batches) {
    const batchRefs =
      db.sale_lines.filter((l) => l.batch_id === b.id).length +
      db.purchase_lines.filter((l) => l.batch_id === b.id).length +
      db.stock_movements.filter((m) => m.batch_id === b.id).length;
    if (batchRefs > 0)
      fail(`Flow ${flow.name} cannot be deleted: batch ${b.batch_no} is in use. Deactivate it instead.`, "flow_in_use");
  }
  const old = { ...flow };
  db.product_batches = db.product_batches.filter((b) => b.flow_id !== id);
  db.product_flows = db.product_flows.filter((f) => f.id !== id);
  audit(db, user, "delete", "product_flow", id, `Flow ${flow.name} deleted (${batches.length} batch(es) removed)`, old, undefined);
  return { id };
}

export interface ProductBatchInput {
  id?: string;
  product_id: string;
  flow_id: string;
  batch_no: string;
  expiry_date?: string | null;
  active?: boolean;
}

export function saveProductBatch(db: Db, user: SessionUser, input: ProductBatchInput): ProductBatch {
  assertCan(user, "inventory", input.id ? "edit" : "add");
  ensureFlowTables(db);
  const product = getProduct(db, input.product_id);
  const flow = db.product_flows.find((f) => f.id === input.flow_id);
  if (!flow) fail("Flow not found.");
  if (flow.product_id !== product.id) fail(`Flow ${flow.name} does not belong to ${product.name}.`);
  const batchNo = input.batch_no?.trim();
  if (!batchNo) fail("Batch number is required.");
  if (input.expiry_date) assertDate(input.expiry_date, "Expiry date");
  const duplicate = db.product_batches.some(
    (b) => b.flow_id === flow.id && b.id !== input.id && b.batch_no.toLowerCase() === batchNo.toLowerCase(),
  );
  if (duplicate) fail(`Batch ${batchNo} already exists in flow ${flow.name}.`, "duplicate_batch");
  if (input.id) {
    const batch = db.product_batches.find((b) => b.id === input.id);
    if (!batch) fail("Batch not found.");
    if (batch.product_id !== product.id || batch.flow_id !== flow.id)
      fail("A batch cannot be moved to another product or flow.");
    const old = { ...batch };
    batch.batch_no = batchNo;
    if (input.expiry_date !== undefined) batch.expiry_date = input.expiry_date;
    if (input.active !== undefined) batch.active = input.active;
    audit(db, user, "update", "product_batch", batch.id, `Batch ${batch.batch_no} updated in flow ${flow.name}`, old, batch);
    return batch;
  }
  const batch: ProductBatch = {
    id: newId(),
    product_id: product.id,
    flow_id: flow.id,
    batch_no: batchNo,
    expiry_date: input.expiry_date ?? null,
    active: input.active ?? true,
    created_at: nowISO(),
  };
  db.product_batches.push(batch);
  audit(db, user, "create", "product_batch", batch.id, `Batch ${batch.batch_no} created in flow ${flow.name} for ${product.name}`, undefined, batch);
  return batch;
}

export function deleteProductBatch(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "inventory", "edit");
  ensureFlowTables(db);
  const batch = db.product_batches.find((b) => b.id === id);
  if (!batch) fail("Batch not found.");
  const lineRefs =
    db.sale_lines.filter((l) => l.batch_id === id).length +
    db.purchase_lines.filter((l) => l.batch_id === id).length;
  const movementRefs = db.stock_movements.filter((m) => m.batch_id === id).length;
  if (lineRefs > 0 || movementRefs > 0)
    fail(
      `Batch ${batch.batch_no} cannot be deleted: it is used in ${lineRefs} invoice line(s) and ${movementRefs} stock movement(s). Deactivate it instead.`,
      "batch_in_use",
    );
  const old = { ...batch };
  db.product_batches = db.product_batches.filter((b) => b.id !== id);
  audit(db, user, "delete", "product_batch", id, `Batch ${batch.batch_no} deleted`, old, undefined);
  return { id };
}

interface ResolvedFlowBatch {
  flow_id: string | null;
  batch_id: string | null;
  batch_no: string | null;
  expiry_date: string | null;
}

/**
 * Batch is COMPULSORY on every purchase and sale line (client order
 * 2026-12-30: bina batch kaam nahi chalega). A batch_no typed without a
 * batch_id (client types the batch himself instead of picking from the
 * dropdown) first matches an existing batch of this product by name
 * (selected flow preferred, then any flow, so the flow does not have to
 * be picked first). On purchase an unknown typed batch is created inline
 * (under the selected/typed flow, or a reused "General" flow) so it shows
 * in Inventory/Stock with its bags qty. On sale the batch must already
 * exist in inventory — selling from it deducts that batch's qty.
 */
function resolveFlowBatch(
  db: Db,
  product: Product,
  line: SaleLineInput,
  mode: "sale" | "purchase",
): ResolvedFlowBatch {
  ensureFlowTables(db);
  let flowId = line.flow_id?.trim() || null;
  let batchId = line.batch_id?.trim() || null;
  const batchNo = line.batch_no?.trim() || null;
  if (!batchId && !batchNo)
    fail(`Batch number is required for ${product.name}. Type the batch number in the Batch column — bina batch invoice save nahi hogi.`, "batch_required");
  if (line.expiry_date) assertDate(line.expiry_date, "Expiry date");
  let batch: ProductBatch | undefined;
  if (batchId) {
    batch = db.product_batches.find((b) => b.id === batchId);
    if (!batch) fail(`Batch not found for ${product.name}.`);
    if (batch.product_id !== product.id) fail(`Batch ${batch.batch_no} does not belong to ${product.name}.`);
    if (flowId && batch.flow_id !== flowId) fail(`Batch ${batch.batch_no} does not belong to the selected flow.`);
    flowId = batch.flow_id;
  }
  let flow: ProductFlow | undefined;
  if (flowId) {
    flow = db.product_flows.find((f) => f.id === flowId);
    if (!flow) fail(`Flow not found for ${product.name}.`);
    if (flow.product_id !== product.id) fail(`Flow ${flow.name} does not belong to ${product.name}.`);
    if (!flow.active) fail(`Flow ${flow.name} is inactive.`);
  }
  // Typed batch: match an existing batch of this product by name first,
  // whichever flow it sits under — the user typed the batch, he should not
  // also have to hunt for its flow before the invoice will save.
  if (!batch && batchNo) {
    const named = db.product_batches.filter(
      (b) => b.product_id === product.id && b.batch_no.toLowerCase() === batchNo.toLowerCase(),
    );
    batch = named.find((b) => flow && b.flow_id === flow.id) ?? named[0];
    if (batch) {
      batchId = batch.id;
      flowId = batch.flow_id;
      flow = db.product_flows.find((f) => f.id === batch!.flow_id) ?? flow;
      if (flow && !flow.active && mode === "purchase") flow.active = true;
    }
  }
  // Purchase inline create: a product with no flow (e.g. UFMC WN-111) must
  // not get stuck on "Select flow first". Typing the compulsory batch (and
  // optionally a flow name) creates/reuses the flow here.
  if (mode === "purchase" && !batch && !flow && (batchNo || line.flow_name?.trim())) {
    const flowName = line.flow_name?.trim() || "General";
    flow = db.product_flows.find(
      (f) => f.product_id === product.id && f.name.toLowerCase() === flowName.toLowerCase(),
    );
    if (flow && !flow.active) flow.active = true;
    if (!flow) {
      flow = {
        id: newId(), product_id: product.id, name: flowName,
        active: true, created_at: nowISO(),
      };
      db.product_flows.push(flow);
    }
    flowId = flow.id;
  }
  if (!batch && batchNo) {
    if (mode === "sale")
      fail(`Batch ${batchNo} is not in inventory for ${product.name}. Pehle purchase mein ye batch add karo, phir sale mein use hoga.`, "batch_not_found");
    if (!flow) fail(`Batch ${batchNo} could not be created for ${product.name}. Type a flow name or select a flow, then save again.`);
    batch = {
      id: newId(),
      product_id: product.id,
      flow_id: flow.id,
      batch_no: batchNo,
      expiry_date: line.expiry_date ?? null,
      active: true,
      created_at: nowISO(),
    };
    db.product_batches.push(batch);
    batchId = batch.id;
  }
  if (batch) {
    if (!batch.active && mode === "purchase") batch.active = true;
    if (!batch.active) fail(`Batch ${batch.batch_no} is inactive.`);
    if (mode === "purchase" && line.expiry_date && !batch.expiry_date)
      batch.expiry_date = line.expiry_date;
    return {
      flow_id: batch.flow_id,
      batch_id: batch.id,
      batch_no: batch.batch_no,
      expiry_date: line.expiry_date ?? batch.expiry_date,
    };
  }
  return { flow_id: flowId, batch_id: null, batch_no: null, expiry_date: line.expiry_date ?? null };
}

/** Bonus/trade-offer line maths shared by sale and purchase preparation. */
function bonusAndTrade(
  product: Product,
  line: SaleLineInput,
  factor: number,
  gross: number,
  discountAmount: number,
): { bonus_qty: number; trade_offer: number; qty_base: number; amount: number } {
  const bonusQty = line.bonus_qty ?? 0;
  if (!Number.isFinite(bonusQty) || bonusQty < 0)
    fail(`Bonus quantity for ${product.name} cannot be negative.`);
  const qtyBase = (line.qty + bonusQty) * factor;
  if (!Number.isInteger(qtyBase))
    fail(`Quantity plus bonus for ${product.name} must convert to whole base units.`);
  const tradeOffer = round2(line.trade_offer ?? 0);
  assertNonNegative(tradeOffer, "Trade offer");
  const amount = round2(gross - discountAmount - tradeOffer);
  if (amount < 0)
    fail(`Discount plus trade offer exceeds the line amount for ${product.name}.`);
  return { bonus_qty: bonusQty, trade_offer: tradeOffer, qty_base: qtyBase, amount };
}

export function importProducts(
  db: Db,
  user: SessionUser,
  rows: ProductInput[],
): { created: number; updated: number; errors: string[] } {
  assertCan(user, "inventory", "add");
  let created = 0;
  let updated = 0;
  const errors: string[] = [];
  rows.forEach((row, i) => {
    try {
      const existing = row.code ? db.products.find((p) => p.code === row.code) : undefined;
      saveProduct(db, user, { ...row, id: existing?.id });
      if (existing) updated += 1;
      else created += 1;
    } catch (err) {
      errors.push(`Row ${i + 1}: ${err instanceof Error ? err.message : "failed"}`);
    }
  });
  return { created, updated, errors };
}

export interface PartyInput {
  id?: string;
  code?: string;
  name: string;
  business_name?: string | null;
  type: Party["type"];
  city?: string | null;
  area?: string | null;
  address?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  contact_person?: string | null;
  cnic_ntn?: string | null;
  credit_limit?: number;
  credit_days?: number;
  price_level?: PriceLevel;
  salesman_id?: string | null;
  active?: boolean;
  notes?: string | null;
  /** Create-only: opening balance posted against Capital. */
  opening_balance?: number;
  opening_type?: string;
}

export function saveParty(db: Db, user: SessionUser, input: PartyInput): Party {
  assertCan(user, "parties", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Party name is required.");
  const code = (input.code ?? "").trim();
  if (input.id) {
    const party = getParty(db, input.id);
    if (party.is_walkin) fail("The walk-in customer cannot be edited.");
    if (code && code !== party.code) {
      if (db.parties.some((p) => p.code === code && p.id !== party.id))
        fail(`Party code ${code} already exists.`, "duplicate_code");
      party.code = code;
    }
    const old = { ...party };
    party.name = input.name.trim();
    party.business_name = input.business_name ?? null;
    party.type = input.type;
    party.city = input.city ?? null;
    party.area = input.area ?? null;
    party.address = input.address ?? null;
    party.phone = input.phone ?? null;
    party.whatsapp = input.whatsapp ?? null;
    party.contact_person = input.contact_person ?? null;
    party.cnic_ntn = input.cnic_ntn ?? null;
    party.credit_limit = round2(input.credit_limit ?? party.credit_limit);
    party.credit_days = input.credit_days ?? party.credit_days;
    party.price_level = input.price_level ?? party.price_level;
    party.salesman_id = input.salesman_id ?? null;
    if (input.active !== undefined) party.active = input.active;
    party.notes = input.notes ?? null;
    audit(db, user, "update", "party", party.id, `Party ${party.name} updated`, old, party);
    return party;
  }
  let finalCode = code;
  if (!finalCode) {
    let n = db.parties.length + 1;
    finalCode = `PTY-${String(n).padStart(4, "0")}`;
    while (db.parties.some((p) => p.code === finalCode)) {
      n += 1;
      finalCode = `PTY-${String(n).padStart(4, "0")}`;
    }
  } else if (db.parties.some((p) => p.code === finalCode)) {
    fail(`Party code ${finalCode} already exists.`, "duplicate_code");
  }
  const party: Party = {
    id: newId(),
    code: finalCode,
    name: input.name.trim(),
    business_name: input.business_name ?? null,
    type: input.type,
    city: input.city ?? null,
    area: input.area ?? null,
    address: input.address ?? null,
    phone: input.phone ?? null,
    whatsapp: input.whatsapp ?? null,
    contact_person: input.contact_person ?? null,
    cnic_ntn: input.cnic_ntn ?? null,
    credit_limit: round2(input.credit_limit ?? 0),
    credit_days: input.credit_days ?? 0,
    price_level: input.price_level ?? "retail",
    salesman_id: input.salesman_id ?? null,
    active: input.active ?? true,
    notes: input.notes ?? null,
    is_walkin: false,
  };
  db.parties.push(party);
  audit(db, user, "create", "party", party.id, `Party ${party.name} created`, undefined, party);
  if (input.opening_balance && input.opening_balance > 0) {
    const amount = round2(input.opening_balance);
    const openingType = (input.opening_type ?? "").toLowerCase();
    const isCreditSide = openingType.includes("credit") || openingType.includes("payable") || openingType.includes("advance");
    const date = nowISO().slice(0, 10);
    if (party.type === "supplier") {
      postVoucher(db, user, {
        type: "journal",
        date,
        source_type: "opening",
        source_id: party.id,
        narration: `Opening balance — ${party.name}`,
        lines: isCreditSide
          ? [dr(acctByCode(db, ACCT.CAPITAL).id, amount), cr(acctByCode(db, ACCT.AP).id, amount, party.id)]
          : [dr(acctByCode(db, ACCT.AP).id, amount, party.id), cr(acctByCode(db, ACCT.CAPITAL).id, amount)],
      });
    } else {
      postVoucher(db, user, {
        type: "journal",
        date,
        source_type: "opening",
        source_id: party.id,
        narration: `Opening balance — ${party.name}`,
        lines: isCreditSide
          ? [dr(acctByCode(db, ACCT.CAPITAL).id, amount), cr(acctByCode(db, ACCT.AR).id, amount, party.id)]
          : [dr(acctByCode(db, ACCT.AR).id, amount, party.id), cr(acctByCode(db, ACCT.CAPITAL).id, amount)],
      });
    }
  }
  return party;
}

export function deactivateParty(db: Db, user: SessionUser, id: string): Party {
  assertCan(user, "parties", "edit");
  const party = getParty(db, id);
  if (party.is_walkin) fail("The walk-in customer cannot be deactivated.");
  party.active = false;
  audit(db, user, "deactivate", "party", id, `Party ${party.name} deactivated`);
  return party;
}

export function saveAccount(
  db: Db,
  user: SessionUser,
  input: { id?: string; code?: string; name: string; type: import("../types").AccountType; group_name?: string; active?: boolean },
) {
  assertCan(user, "ledger", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Account name is required.");
  if (input.id) {
    const account = acctById(db, input.id);
    const old = { ...account };
    account.name = input.name.trim();
    if (input.group_name !== undefined) account.group_name = input.group_name;
    if (input.active !== undefined) account.active = input.active;
    audit(db, user, "update", "account", account.id, `Account ${account.name} updated`, old, account);
    return account;
  }
  const code = (input.code ?? "").trim();
  if (!code) fail("Account code is required.");
  if (db.accounts.some((a) => a.code === code)) fail(`Account code ${code} already exists.`, "duplicate_code");
  const account = {
    id: newId(),
    code,
    name: input.name.trim(),
    type: input.type,
    group_name: input.group_name ?? "",
    is_system: false,
    active: input.active ?? true,
  };
  db.accounts.push(account);
  audit(db, user, "create", "account", account.id, `Account ${account.name} created`, undefined, account);
  return account;
}

export function saveBankAccount(
  db: Db,
  user: SessionUser,
  input: { id?: string; bank_name: string; branch?: string | null; account_title: string; account_no: string; active?: boolean; opening_balance?: number },
) {
  assertCan(user, "cashbank", input.id ? "edit" : "add");
  if (!input.bank_name?.trim() || !input.account_title?.trim() || !input.account_no?.trim())
    fail("Bank name, account title and account number are required.");
  if (input.id) {
    const bank = db.bank_accounts.find((b) => b.id === input.id);
    if (!bank) fail("Bank account not found.");
    const old = { ...bank };
    bank.bank_name = input.bank_name.trim();
    bank.branch = input.branch ?? null;
    bank.account_title = input.account_title.trim();
    bank.account_no = input.account_no.trim();
    if (input.active !== undefined) bank.active = input.active;
    const gl = acctById(db, bank.gl_account_id);
    gl.name = `Bank — ${bank.bank_name} (${bank.account_no})`;
    audit(db, user, "update", "bank_account", bank.id, `Bank account ${bank.bank_name} updated`, old, bank);
    return bank;
  }
  const existing = db.bank_accounts.length;
  const code = `1002-${String(existing + 1).padStart(2, "0")}`;
  const gl = {
    id: newId(),
    code,
    name: `Bank — ${input.bank_name.trim()} (${input.account_no.trim()})`,
    type: "asset" as const,
    group_name: "Bank",
    is_system: false,
    active: true,
  };
  db.accounts.push(gl);
  const bank = {
    id: newId(),
    bank_name: input.bank_name.trim(),
    branch: input.branch ?? null,
    account_title: input.account_title.trim(),
    account_no: input.account_no.trim(),
    gl_account_id: gl.id,
    active: input.active ?? true,
  };
  db.bank_accounts.push(bank);
  audit(db, user, "create", "bank_account", bank.id, `Bank account ${bank.bank_name} created`, undefined, bank);
  if (input.opening_balance && input.opening_balance > 0) {
    postVoucher(db, user, {
      type: "journal",
      date: nowISO().slice(0, 10),
      source_type: "opening",
      source_id: bank.id,
      narration: `Opening balance — ${bank.bank_name}`,
      lines: [dr(gl.id, round2(input.opening_balance)), cr(acctByCode(db, ACCT.CAPITAL).id, round2(input.opening_balance))],
    });
  }
  return bank;
}

export interface SalesmanInput {
  id?: string;
  code?: string;
  name: string;
  employee_id?: string | null;
  phone?: string | null;
  areas?: string | null;
  sales_target?: number;
  recovery_target?: number;
  commission_pct?: number;
  commission_on?: "sales" | "recovery";
  status?: "active" | "inactive";
}

export function saveSalesman(db: Db, user: SessionUser, input: SalesmanInput): Salesman {
  assertCan(user, "salesmen", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Salesman name is required.");
  if (input.id) {
    const s = db.salesmen.find((x) => x.id === input.id);
    if (!s) fail("Salesman not found.");
    const old = { ...s };
    s.name = input.name.trim();
    s.employee_id = input.employee_id ?? null;
    s.phone = input.phone ?? null;
    s.areas = input.areas ?? null;
    if (input.sales_target !== undefined) s.sales_target = round2(input.sales_target);
    if (input.recovery_target !== undefined) s.recovery_target = round2(input.recovery_target);
    if (input.commission_pct !== undefined) s.commission_pct = input.commission_pct;
    if (input.commission_on) s.commission_on = input.commission_on;
    if (input.status) s.status = input.status;
    audit(db, user, "update", "salesman", s.id, `Salesman ${s.name} updated`, old, s);
    return s;
  }
  let code = (input.code ?? "").trim();
  if (!code) {
    let n = db.salesmen.length + 1;
    code = `S${n}`;
    while (db.salesmen.some((s) => s.code === code)) {
      n += 1;
      code = `S${n}`;
    }
  } else if (db.salesmen.some((s) => s.code === code)) {
    fail(`Salesman code ${code} already exists.`, "duplicate_code");
  }
  const s: Salesman = {
    id: newId(),
    code,
    name: input.name.trim(),
    employee_id: input.employee_id ?? null,
    phone: input.phone ?? null,
    areas: input.areas ?? null,
    sales_target: round2(input.sales_target ?? 0),
    recovery_target: round2(input.recovery_target ?? 0),
    commission_pct: input.commission_pct ?? 0,
    commission_on: input.commission_on ?? "sales",
    status: input.status ?? "active",
  };
  db.salesmen.push(s);
  audit(db, user, "create", "salesman", s.id, `Salesman ${s.name} created`, undefined, s);
  return s;
}

export interface EmployeeInput {
  id?: string;
  code?: string;
  name: string;
  cnic?: string | null;
  phone?: string | null;
  address?: string | null;
  designation?: string | null;
  department?: string | null;
  joining_date?: string | null;
  salary_type?: "monthly" | "daily";
  basic?: number;
  allowances?: number;
  emergency_contact?: string | null;
  documents?: string | null;
  status?: "active" | "inactive";
  salesman_id?: string | null;
}

export function saveEmployee(db: Db, user: SessionUser, input: EmployeeInput): Employee {
  assertCan(user, "employees", input.id ? "edit" : "add");
  if (!input.name?.trim()) fail("Employee name is required.");
  if (input.id) {
    const e = db.employees.find((x) => x.id === input.id);
    if (!e) fail("Employee not found.");
    const old = { ...e };
    e.name = input.name.trim();
    e.cnic = input.cnic ?? null;
    e.phone = input.phone ?? null;
    e.address = input.address ?? null;
    e.designation = input.designation ?? null;
    e.department = input.department ?? null;
    e.joining_date = input.joining_date ?? null;
    if (input.salary_type) e.salary_type = input.salary_type;
    if (input.basic !== undefined) e.basic = round2(input.basic);
    if (input.allowances !== undefined) e.allowances = round2(input.allowances);
    e.emergency_contact = input.emergency_contact ?? null;
    e.documents = input.documents ?? null;
    if (input.status) e.status = input.status;
    e.salesman_id = input.salesman_id ?? null;
    audit(db, user, "update", "employee", e.id, `Employee ${e.name} updated`, old, e);
    return e;
  }
  let code = (input.code ?? "").trim();
  if (!code) {
    let n = db.employees.length + 1;
    code = `EMP-${String(n).padStart(3, "0")}`;
    while (db.employees.some((e) => e.code === code)) {
      n += 1;
      code = `EMP-${String(n).padStart(3, "0")}`;
    }
  } else if (db.employees.some((e) => e.code === code)) {
    fail(`Employee code ${code} already exists.`, "duplicate_code");
  }
  const e: Employee = {
    id: newId(),
    code,
    name: input.name.trim(),
    cnic: input.cnic ?? null,
    phone: input.phone ?? null,
    address: input.address ?? null,
    designation: input.designation ?? null,
    department: input.department ?? null,
    joining_date: input.joining_date ?? null,
    salary_type: input.salary_type ?? "monthly",
    basic: round2(input.basic ?? 0),
    allowances: round2(input.allowances ?? 0),
    emergency_contact: input.emergency_contact ?? null,
    documents: input.documents ?? null,
    status: input.status ?? "active",
    salesman_id: input.salesman_id ?? null,
  };
  db.employees.push(e);
  audit(db, user, "create", "employee", e.id, `Employee ${e.name} created`, undefined, e);
  return e;
}

// ---------------------------------------------------------------------------
// Opening balances & opening stock
// ---------------------------------------------------------------------------

export function openingBalances(db: Db, user: SessionUser, input: OpeningBalancesInput): Voucher {
  assertCan(user, "settings", "add");
  assertDate(input.date, "Opening date");
  assertPeriodOpen(db, input.date);
  const lines: ReturnType<typeof dr>[] = [];
  let assets = 0;
  let payables = 0;
  if (input.cash > 0) {
    lines.push(dr(cashId(db), input.cash));
    assets += input.cash;
  }
  for (const b of input.banks) {
    if (b.amount > 0) {
      lines.push(dr(getBankGl(db, b.bank_account_id), b.amount));
      assets += b.amount;
    }
  }
  for (const r of input.receivables) {
    if (r.amount > 0) {
      getParty(db, r.party_id);
      lines.push(dr(acctByCode(db, ACCT.AR).id, r.amount, r.party_id));
      assets += r.amount;
    }
  }
  for (const p of input.payables) {
    if (p.amount > 0) {
      getParty(db, p.party_id);
      lines.push(cr(acctByCode(db, ACCT.AP).id, p.amount, p.party_id));
      payables += p.amount;
    }
  }
  assets = round2(assets);
  payables = round2(payables);
  if (assets <= 0 && payables <= 0) fail("Enter at least one opening balance.");
  if (assets > 0) lines.push(cr(acctByCode(db, ACCT.CAPITAL).id, assets));
  if (payables > 0) lines.push(dr(acctByCode(db, ACCT.CAPITAL).id, payables));
  const voucher = postVoucher(db, user, {
    type: "journal",
    date: input.date,
    source_type: "opening",
    source_id: "opening",
    narration: "Opening balances",
    lines: lines as ReturnType<typeof dr>[],
  });
  audit(db, user, "create", "opening_balances", voucher.id, `Opening balances posted (${voucher.number})`);
  return voucher;
}

export function openingStock(db: Db, user: SessionUser, input: OpeningStockInput): Voucher {
  assertCan(user, "stock", "add");
  assertDate(input.date, "Opening stock date");
  assertPeriodOpen(db, input.date);
  if (!input.lines.length) fail("Add at least one opening stock line.");
  let total = 0;
  const prepared = input.lines.map((l) => {
    const product = getProduct(db, l.product_id);
    const qtyBase = l.qty_base ?? l.qty ?? 0;
    if (!Number.isInteger(qtyBase) || qtyBase <= 0)
      fail(`Opening quantity for ${product.name} must be a positive whole number.`);
    assertNonNegative(l.unit_cost, "Unit cost");
    total += round2(qtyBase * l.unit_cost);
    return { product, qty_base: qtyBase, unit_cost: l.unit_cost };
  });
  total = round2(total);
  const voucher = postVoucher(db, user, {
    type: "journal",
    date: input.date,
    source_type: "opening_stock",
    source_id: "opening_stock",
    narration: "Opening stock",
    lines: [
      dr(acctByCode(db, ACCT.INVENTORY).id, total),
      cr(acctByCode(db, ACCT.CAPITAL).id, total),
    ],
  });
  for (const l of prepared) {
    addMovement(db, user, {
      product_id: l.product.id,
      date: input.date,
      doc_type: "opening",
      doc_id: voucher.id,
      doc_number: voucher.number,
      qty_in: l.qty_base,
      qty_out: 0,
      unit_cost: l.unit_cost,
      reason: "Opening stock",
    });
    replayAndSync(db, user, l.product.id, input.date);
  }
  audit(db, user, "create", "opening_stock", voucher.id, `Opening stock posted (${voucher.number})`);
  return voucher;
}

// ---------------------------------------------------------------------------
// Stock adjustment & physical count
// ---------------------------------------------------------------------------

export function stockAdjustment(
  db: Db,
  user: SessionUser,
  input: StockAdjustmentInput,
): { number: string; voucher: Voucher } {
  assertCan(user, "stock", "add");
  assertDate(input.date);
  assertPeriodOpen(db, input.date);
  // Normalize single-line and multi-line input shapes.
  const rawLines = input.lines?.length
    ? input.lines.map((l) => {
        const signed = l.qty_change ?? (l.type === "shortage" ? -(l.qty_base ?? l.qty ?? 0) : (l.qty_base ?? l.qty ?? 0));
        return {
          product_id: l.product_id,
          type: (signed < 0 ? "shortage" : "excess") as "shortage" | "excess",
          qty_base: Math.abs(signed),
          unit_cost: l.unit_cost,
          reason: l.reason ?? input.reason,
        };
      })
    : [
        {
          product_id: input.product_id ?? "",
          type: (input.type ?? "shortage") as "shortage" | "excess",
          qty_base: input.qty_base ?? 0,
          unit_cost: input.unit_cost,
          reason: input.reason,
        },
      ];
  const reason = (input.reason ?? rawLines[0]?.reason ?? "").trim();
  if (!reason) fail("A reason is required for a stock adjustment.");
  const prepared = rawLines.map((l) => {
    const product = getProduct(db, l.product_id);
    if (!Number.isInteger(l.qty_base) || l.qty_base <= 0)
      fail(`Adjustment quantity for ${product.name} must be a positive whole number.`);
    return { product, ...l };
  });
  const number = nextNumber(db, "ADJ", input.date);
  const movements = prepared.map((l) =>
    addMovement(db, user, {
      product_id: l.product.id,
      date: input.date,
      doc_type: "adjustment",
      doc_id: number,
      doc_number: number,
      qty_in: l.type === "excess" ? l.qty_base : 0,
      qty_out: l.type === "shortage" ? l.qty_base : 0,
      unit_cost: l.type === "excess" ? (l.unit_cost ?? l.product.cost_price) : 0,
      reason: (l.reason ?? reason).trim(),
    }),
  );
  const glLines: ReturnType<typeof dr>[] = [];
  prepared.forEach((l, i) => {
    const state = replayProduct(db, l.product.id);
    if (!db.settings.allow_negative_stock && state.min_qty < 0)
      fail(`Insufficient stock for ${l.product.name}: adjustment would make stock negative.`, "negative_stock");
    const movement = movements[i];
    if (l.type === "shortage") {
      movement.gl_value = movement.cogs;
      glLines.push(dr(acctByCode(db, ACCT.STOCK_LOSS).id, movement.cogs));
      glLines.push(cr(acctByCode(db, ACCT.INVENTORY).id, movement.cogs));
    } else {
      const value = round2(l.qty_base * movement.unit_cost);
      glLines.push(dr(acctByCode(db, ACCT.INVENTORY).id, value));
      glLines.push(cr(acctByCode(db, ACCT.STOCK_GAIN).id, value));
    }
  });
  const voucher = postVoucher(db, user, {
    type: "journal",
    date: input.date,
    source_type: "adjustment",
    source_id: number,
    narration: `Stock adjustment ${number}: ${reason}`,
    number,
    lines: glLines,
  });
  for (const m of movements) m.doc_id = voucher.id;
  for (const pid of [...new Set(prepared.map((l) => l.product.id))])
    syncCogsAdjustments(db, user, pid, input.date);
  audit(db, user, "create", "stock_adjustment", voucher.id, `Stock adjustment ${number} posted`);
  return { number, voucher };
}

export function physicalCount(
  db: Db,
  user: SessionUser,
  input: PhysicalCountInput,
): { number: string; voucher: Voucher | null; differences: { product_id: string; system_qty: number; counted_qty: number; diff: number }[] } {
  assertCan(user, "stock", "add");
  assertDate(input.date);
  assertPeriodOpen(db, input.date);
  const differences: { product_id: string; system_qty: number; counted_qty: number; diff: number }[] = [];
  const prepared: { product: Product; diff: number; avg: number }[] = [];
  for (const c of input.counts ?? input.lines ?? []) {
    const product = getProduct(db, c.product_id);
    if (!Number.isInteger(c.counted_qty) || c.counted_qty < 0)
      fail(`Counted quantity for ${product.name} must be a whole number of 0 or more.`);
    const state = replayProduct(db, product.id);
    const diff = c.counted_qty - state.qty;
    differences.push({ product_id: product.id, system_qty: state.qty, counted_qty: c.counted_qty, diff });
    if (diff !== 0) prepared.push({ product, diff, avg: state.avg_cost });
  }
  if (!prepared.length) return { number: "", voucher: null, differences };
  const number = nextNumber(db, "ADJ", input.date);
  const reason = input.reason?.trim() || "Physical count adjustment";
  const movements = prepared.map((p) =>
    addMovement(db, user, {
      product_id: p.product.id,
      date: input.date,
      doc_type: "adjustment",
      doc_id: number,
      doc_number: number,
      qty_in: p.diff > 0 ? p.diff : 0,
      qty_out: p.diff < 0 ? -p.diff : 0,
      unit_cost: p.diff > 0 ? p.avg : 0,
      reason,
    }),
  );
  const lines: ReturnType<typeof dr>[] = [];
  prepared.forEach((p, i) => {
    const state = replayProduct(db, p.product.id);
    if (!db.settings.allow_negative_stock && state.min_qty < 0)
      fail(`Count for ${p.product.name} would make stock negative.`, "negative_stock");
    const m = movements[i];
    if (p.diff < 0) {
      m.gl_value = m.cogs;
      lines.push(dr(acctByCode(db, ACCT.STOCK_LOSS).id, m.cogs));
      lines.push(cr(acctByCode(db, ACCT.INVENTORY).id, m.cogs));
    } else {
      const value = round2(p.diff * p.avg);
      lines.push(dr(acctByCode(db, ACCT.INVENTORY).id, value));
      lines.push(cr(acctByCode(db, ACCT.STOCK_GAIN).id, value));
    }
  });
  const voucher = postVoucher(db, user, {
    type: "journal",
    date: input.date,
    source_type: "adjustment",
    source_id: number,
    narration: `Physical count ${number}: ${reason}`,
    number,
    lines,
  });
  for (const m of movements) m.doc_id = voucher.id;
  for (const p of prepared) syncCogsAdjustments(db, user, p.product.id, input.date);
  audit(db, user, "create", "physical_count", voucher.id, `Physical count ${number} posted`);
  return { number, voucher, differences };
}

// ---------------------------------------------------------------------------
// Sales
// ---------------------------------------------------------------------------

interface PreparedLine {
  product: Product;
  qty: number;
  unit_id: string;
  factor: number;
  qty_base: number;
  rate: number;
  discount_pct: number;
  discount_amount: number;
  amount: number;
  gross: number;
  flow_id: string | null;
  batch_id: string | null;
  batch_no: string | null;
  expiry_date: string | null;
  bonus_qty: number;
  trade_offer: number;
}

function prepareSaleLines(db: Db, user: SessionUser, party: Party, input: SaleInput): PreparedLine[] {
  if (!input.lines?.length) fail("Add at least one sale line.");
  const prepared = input.lines.map((l) => {
    const product = getProduct(db, l.product_id);
    if (!product.active) fail(`Product ${product.name} is inactive and cannot be sold.`);
    if (!(l.qty > 0)) fail(`Quantity for ${product.name} must be more than zero.`);
    const factor = unitFactor(db, product, l.unit_id);
    const levelPrice = round2(priceForLevel(product, party.price_level) * factor);
    let rate = levelPrice;
    if (l.rate !== undefined) {
      rate = round2(l.rate);
      if (rate !== levelPrice && user.role.key !== "admin" && !user.role.perms.rate_edit)
        fail(`Your role cannot edit the rate for ${product.name}.`, "rate_edit");
    }
    assertNonNegative(rate, "Rate");
    if (round2(rate / factor) < round2(product.min_price) && user.role.key !== "admin")
      fail(`Rate for ${product.name} is below the minimum selling price ${product.min_price.toFixed(2)}.`, "min_price");
    const discountPct = l.discount_pct ?? 0;
    if (discountPct < 0 || discountPct > 100) fail("Line discount must be between 0 and 100%.");
    const gross = round2(l.qty * rate);
    const discountAmount = round2((gross * discountPct) / 100);
    const bt = bonusAndTrade(product, l, factor, gross, discountAmount);
    const fb = resolveFlowBatch(db, product, l, "sale");
    return {
      product,
      qty: l.qty,
      unit_id: l.unit_id,
      factor,
      qty_base: bt.qty_base,
      rate,
      discount_pct: discountPct,
      discount_amount: discountAmount,
      amount: bt.amount,
      gross,
      ...fb,
      bonus_qty: bt.bonus_qty,
      trade_offer: bt.trade_offer,
    };
  });
  // Batch-level stock guard: a selected batch cannot go below zero even
  // when the product as a whole has stock in other batches.
  if (!db.settings.allow_negative_stock) {
    const needByBatch = new Map<string, { batch_no: string | null; product: Product; need: number }>();
    for (const l of prepared) {
      if (!l.batch_id) continue;
      const entry = needByBatch.get(l.batch_id) ?? { batch_no: l.batch_no, product: l.product, need: 0 };
      entry.need += l.qty_base;
      needByBatch.set(l.batch_id, entry);
    }
    for (const [batchId, entry] of needByBatch) {
      const available = batchQtyOnHand(db, batchId);
      if (entry.need > available)
        fail(
          `Insufficient stock in batch ${entry.batch_no ?? ""} of ${entry.product.name}: only ${available} available.`,
          "negative_stock",
        );
    }
  }
  return prepared;
}

function invoiceDiscountAmount(
  netAfterLineDiscounts: number,
  pct?: number,
  amount?: number,
): number {
  if (amount !== undefined && amount !== null) {
    assertNonNegative(amount, "Invoice discount");
    return round2(amount);
  }
  if (pct !== undefined && pct !== null) {
    if (pct < 0 || pct > 100) fail("Invoice discount must be between 0 and 100%.");
    return round2((netAfterLineDiscounts * pct) / 100);
  }
  return 0;
}

export function createSale(
  db: Db,
  user: SessionUser,
  input: SaleInput,
): { invoice: SaleInvoice; warnings: string[] } {
  assertCan(user, "sales", "add");
  assertDate(input.date, "Invoice date");
  assertPeriodOpen(db, input.date);
  const party = getParty(db, input.party_id);
  if (!party.active) fail(`Party ${party.name} is inactive.`);
  if (party.type === "supplier") fail(`${party.name} is a supplier and cannot be sold to.`);
  const salesmanId = input.salesman_id ?? party.salesman_id ?? null;
  if (salesmanId && !db.salesmen.some((s) => s.id === salesmanId)) fail("Salesman not found.");

  const prepared = prepareSaleLines(db, user, party, input);
  const grossTotal = round2(prepared.reduce((s, l) => s + l.gross, 0));
  const lineDiscounts = round2(prepared.reduce((s, l) => s + l.discount_amount + l.trade_offer, 0));
  const netLines = round2(grossTotal - lineDiscounts);
  const invDiscount = invoiceDiscountAmount(netLines, input.invoice_discount_pct, input.invoice_discount_amount);
  if (invDiscount > netLines) fail("Invoice discount exceeds the line total.");
  const discountTotal = round2(lineDiscounts + invDiscount);
  const otherCharges = round2(input.other_charges ?? 0);
  assertNonNegative(otherCharges, "Other charges");
  const taxable = round2(netLines - invDiscount + otherCharges);
  const gst = db.settings.gst_enabled ? round2((taxable * db.settings.gst_rate) / 100) : 0;
  const grandTotal = round2(taxable + gst);
  if (grandTotal <= 0) fail("Invoice total must be more than zero.");

  // Discount limit by role.
  const effectivePct = grossTotal > 0 ? (discountTotal / grossTotal) * 100 : 0;
  if (user.role.key !== "admin" && effectivePct > user.role.perms.max_discount_pct) {
    fail(
      `Discount ${effectivePct.toFixed(2)}% exceeds your role limit of ${user.role.perms.max_discount_pct}%.`,
      "discount_limit",
    );
  }

  const paidCash = round2(input.paid_cash ?? 0);
  const paidBank = round2(input.paid_bank ?? 0);
  assertNonNegative(paidCash, "Paid cash");
  assertNonNegative(paidBank, "Paid bank");
  const chequeAmount = input.cheque ? round2(input.cheque.amount) : 0;
  if (input.cheque) assertPositive(chequeAmount, "Cheque amount");
  const paidTotal = round2(paidCash + paidBank + chequeAmount);
  if (paidTotal > grandTotal) fail("Paid amount exceeds the invoice total.");
  if (paidBank > 0) getBankGl(db, input.bank_account_id);
  if (party.is_walkin && paidTotal < grandTotal)
    fail("Walk-in customers must pay the full invoice amount.", "walkin_credit");

  // Credit limit (balance after this invoice, net of cash/bank paid now).
  const warnings: string[] = [];
  if (!party.is_walkin && party.credit_limit > 0) {
    const balanceAfter = round2(partyReceivable(db, party.id) + grandTotal - paidCash - paidBank);
    if (balanceAfter > party.credit_limit) {
      const msg = `Credit limit exceeded for ${party.name}: balance would be ${balanceAfter.toFixed(2)} against a limit of ${party.credit_limit.toFixed(2)}.`;
      if (db.settings.credit_limit_mode === "block") fail(msg, "credit_limit_blocked");
      if (!input.confirm_credit) fail(msg, "credit_limit");
      warnings.push(msg);
    }
  }

  const number = nextNumber(db, "SI", input.date);
  const invoice: SaleInvoice = {
    id: newId(),
    number,
    fy: fyLabel(input.date, db.settings.fy_start_month),
    date: input.date,
    party_id: party.id,
    salesman_id: salesmanId,
    status: "posted",
    gross_total: grossTotal,
    discount_total: discountTotal,
    other_charges: otherCharges,
    gst_amount: gst,
    grand_total: grandTotal,
    paid_amount: round2(paidCash + paidBank),
    remarks: input.remarks?.trim() || null,
    cancel_reason: null,
    created_by: user.id,
    created_at: nowISO(),
  };
  db.sale_invoices.push(invoice);
  const movements = prepared.map((l) => {
    const line = {
      id: newId(),
      invoice_id: invoice.id,
      product_id: l.product.id,
      qty: l.qty,
      unit_id: l.unit_id,
      factor: l.factor,
      qty_base: l.qty_base,
      rate: l.rate,
      discount_pct: l.discount_pct,
      discount_amount: l.discount_amount,
      amount: l.amount,
      cogs: 0,
      flow_id: l.flow_id,
      batch_id: l.batch_id,
      batch_no: l.batch_no,
      expiry_date: l.expiry_date,
      bonus_qty: l.bonus_qty,
      trade_offer: l.trade_offer,
    };
    db.sale_lines.push(line);
    return addMovement(db, user, {
      product_id: l.product.id,
      date: input.date,
      doc_type: "sale",
      doc_id: invoice.id,
      doc_number: number,
      qty_in: 0,
      qty_out: l.qty_base,
      unit_cost: 0,
      reason: null,
      flow_id: l.flow_id,
      batch_id: l.batch_id,
    });
  });
  // Replay each affected product; guard negative stock before posting GL.
  const productIds = [...new Set(prepared.map((l) => l.product.id))];
  for (const pid of productIds) {
    const state = replayProduct(db, pid);
    if (!db.settings.allow_negative_stock && state.min_qty < 0) {
      const product = getProduct(db, pid);
      fail(`Insufficient stock for ${product.name}: only ${state.qty + prepared.filter((l) => l.product.id === pid).reduce((s, l) => s + l.qty_base, 0)} available.`, "negative_stock");
    }
  }
  for (const m of movements) m.gl_value = m.cogs;
  refreshSaleLineCogs(db, invoice.id);
  const totalCogs = round2(movements.reduce((s, m) => s + m.cogs, 0));

  const lines = [
    dr(acctByCode(db, ACCT.AR).id, grandTotal, party.id),
    cr(acctByCode(db, ACCT.SALES).id, grossTotal),
  ];
  if (discountTotal > 0) lines.push(dr(acctByCode(db, ACCT.DISCOUNTS_ALLOWED).id, discountTotal));
  if (otherCharges > 0) lines.push(cr(acctByCode(db, ACCT.FREIGHT_INCOME).id, otherCharges));
  if (gst > 0) lines.push(cr(acctByCode(db, ACCT.GST_PAYABLE).id, gst));
  if (totalCogs > 0) {
    lines.push(dr(acctByCode(db, ACCT.COGS).id, totalCogs));
    lines.push(cr(acctByCode(db, ACCT.INVENTORY).id, totalCogs));
  }
  postVoucher(db, user, {
    type: "sales",
    date: input.date,
    source_type: "sale",
    source_id: invoice.id,
    narration: `Sale invoice ${number} — ${party.name}`,
    number,
    lines,
    salesman_id: salesmanId,
  });
  for (const pid of productIds) syncCogsAdjustments(db, user, pid, input.date);

  // Payment on invoice: cash/bank receipts allocated to this invoice.
  if (paidCash > 0) {
    const v = postVoucher(db, user, {
      type: "cash_receipt",
      date: input.date,
      source_type: "receipt",
      source_id: invoice.id,
      narration: `Cash received on ${number}`,
      lines: [dr(cashId(db), paidCash), cr(acctByCode(db, ACCT.AR).id, paidCash, party.id)],
      salesman_id: salesmanId,
    });
    addAllocations(db, { voucher_id: v.id, invoice_type: "sale", allocations: [{ invoice_id: invoice.id, amount: paidCash }], status: "active" });
  }
  if (paidBank > 0) {
    const v = postVoucher(db, user, {
      type: "bank_receipt",
      date: input.date,
      source_type: "receipt",
      source_id: invoice.id,
      narration: `Bank received on ${number}`,
      lines: [dr(getBankGl(db, input.bank_account_id), paidBank), cr(acctByCode(db, ACCT.AR).id, paidBank, party.id)],
      salesman_id: salesmanId,
    });
    addAllocations(db, { voucher_id: v.id, invoice_type: "sale", allocations: [{ invoice_id: invoice.id, amount: paidBank }], status: "active" });
  }
  if (input.cheque) {
    createCheque(db, user, {
      direction: "received",
      cheque_no: input.cheque.cheque_no,
      bank: input.cheque.bank,
      branch: input.cheque.branch,
      amount: chequeAmount,
      cheque_date: input.cheque.cheque_date,
      entry_date: input.date,
      due_date: input.cheque.due_date,
      party_id: party.id,
      deposit_bank_account_id: input.bank_account_id ?? null,
      allocations: [{ invoice_id: invoice.id, amount: chequeAmount }],
      confirm_duplicate: input.confirm_duplicate_cheque,
    });
  }
  audit(db, user, "create", "sale_invoice", invoice.id, `Sale ${number} posted for ${party.name} (${grandTotal.toFixed(2)})`, undefined, invoice);
  return { invoice, warnings };
}

export function cancelSale(db: Db, user: SessionUser, id: string, reason: string): SaleInvoice {
  assertCan(user, "sales", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const invoice = db.sale_invoices.find((i) => i.id === id);
  if (!invoice) fail("Sale invoice not found.");
  if (invoice.status === "cancelled") fail(`Sale ${invoice.number} is already cancelled.`);
  if (db.sale_returns.some((r) => r.invoice_id === id && r.status === "posted"))
    fail("This invoice has posted returns. Cancel the returns first.");
  const party = getParty(db, invoice.party_id);
  const reversalDate = reversalDateFor(invoice.date);
  assertPeriodOpen(db, reversalDate);
  // Reverse sale voucher + receipt vouchers tied to this invoice's allocations.
  const saleVoucher = db.vouchers.find((v) => v.source_type === "sale" && v.source_id === id && v.status === "posted" && !v.reversed_by);
  if (saleVoucher) reverseVoucher(db, user, saleVoucher, reversalDate, `Reversal of sale ${invoice.number}: ${reason.trim()}`);
  const allocs = db.payment_allocations.filter((a) => a.invoice_type === "sale" && a.invoice_id === id && a.status !== "reversed");
  const voucherIds = [...new Set(allocs.map((a) => a.voucher_id).filter(Boolean))] as string[];
  for (const vid of voucherIds) {
    const v = db.vouchers.find((x) => x.id === vid);
    if (v && v.source_type === "receipt" && v.source_id === id && !v.reversed_by)
      reverseVoucher(db, user, v, reversalDate, `Reversal of receipt on ${invoice.number}`);
  }
  for (const a of allocs) a.status = "reversed";
  // Reversal stock movements (IN at original cogs per unit).
  const originalMovements = db.stock_movements.filter((m) => m.doc_id === id && m.doc_type === "sale");
  const productIds = new Set<string>();
  for (const m of originalMovements) {
    productIds.add(m.product_id);
    addMovement(db, user, {
      product_id: m.product_id,
      date: reversalDate,
      doc_type: "reversal",
      doc_id: id,
      doc_number: invoice.number,
      qty_in: m.qty_out,
      qty_out: 0,
      unit_cost: m.qty_out > 0 ? m.cogs / m.qty_out : 0,
      reason: `Cancel ${invoice.number}`,
      flow_id: m.flow_id ?? null,
      batch_id: m.batch_id ?? null,
    });
  }
  invoice.status = "cancelled";
  invoice.cancel_reason = reason.trim();
  for (const pid of productIds) replayAndSync(db, user, pid, reversalDate);
  audit(db, user, "cancel", "sale_invoice", id, `Sale ${invoice.number} cancelled for ${party.name}: ${reason.trim()}`);
  return invoice;
}

export function createSaleReturn(
  db: Db,
  user: SessionUser,
  input: SaleReturnInput,
): SaleReturn {
  assertCan(user, "sales", "add");
  assertDate(input.date, "Return date");
  assertPeriodOpen(db, input.date);
  if (!input.reason?.trim()) fail("A return reason is required.");
  const invoice = db.sale_invoices.find((i) => i.id === input.invoice_id);
  if (!invoice || invoice.status !== "posted") fail("Sale invoice not found.");
  if (!input.lines?.length) fail("Add at least one return line.");
  const invoiceLines = db.sale_lines.filter((l) => l.invoice_id === invoice.id);
  const netLinesTotal = round2(invoiceLines.reduce((s, l) => s + l.amount, 0));
  const lineDiscounts = round2(
    invoiceLines.reduce((s, l) => s + l.discount_amount + (l.trade_offer ?? 0), 0),
  );
  const invoiceDiscount = round2(invoice.discount_total - lineDiscounts);

  interface Prep { line: (typeof invoiceLines)[number]; qty_base: number; action: "restock" | "damage"; unit_value: number; amount: number; unit_cogs: number; cogs: number }
  const prepared: Prep[] = input.lines.map((l) => {
    const line = invoiceLines.find((x) => x.id === l.sale_line_id);
    if (!line) fail("Sale line not found on this invoice.");
    if (!Number.isInteger(l.qty_base) || l.qty_base <= 0) fail("Return quantity must be a positive whole number.");
    const already = db.sale_return_lines
      .filter((r) => r.sale_line_id === line.id)
      .filter((r) => db.sale_returns.find((x) => x.id === r.return_id)?.status === "posted")
      .reduce((s, r) => s + r.qty_base, 0);
    if (already + l.qty_base > line.qty_base)
      fail(`Return quantity exceeds the invoiced quantity for ${getProduct(db, line.product_id).name} (invoiced ${line.qty_base}, already returned ${already}).`, "return_qty");
    const share = netLinesTotal > 0 ? (invoiceDiscount * line.amount) / netLinesTotal : 0;
    const unitValue = line.qty_base > 0 ? (line.amount - share) / line.qty_base : 0;
    const unitCogs = line.qty_base > 0 ? line.cogs / line.qty_base : 0;
    return {
      line,
      qty_base: l.qty_base,
      action: l.action,
      unit_value: unitValue,
      amount: round2(l.qty_base * unitValue),
      unit_cogs: unitCogs,
      cogs: round2(l.qty_base * unitCogs),
    };
  });
  const total = round2(prepared.reduce((s, p) => s + p.amount, 0));
  if (total <= 0) fail("Return total must be more than zero.");
  const number = nextNumber(db, "SR", input.date);
  const ret: SaleReturn = {
    id: newId(),
    number,
    date: input.date,
    invoice_id: invoice.id,
    party_id: invoice.party_id,
    reason: input.reason.trim(),
    total,
    status: "posted",
    created_by: user.id,
  };
  db.sale_returns.push(ret);
  const glLines = [
    dr(acctByCode(db, ACCT.SALES_RETURNS).id, total),
    cr(acctByCode(db, ACCT.AR).id, total, invoice.party_id),
  ];
  const productIds = new Set<string>();
  for (const p of prepared) {
    db.sale_return_lines.push({
      id: newId(),
      return_id: ret.id,
      sale_line_id: p.line.id,
      product_id: p.line.product_id,
      qty_base: p.qty_base,
      rate: round2(p.unit_value),
      amount: p.amount,
      action: p.action,
      cogs: p.cogs,
    });
    productIds.add(p.line.product_id);
    if (p.action === "restock") {
      addMovement(db, user, {
        product_id: p.line.product_id,
        date: input.date,
        doc_type: "sale_return",
        doc_id: ret.id,
        doc_number: number,
        qty_in: p.qty_base,
        qty_out: 0,
        unit_cost: p.unit_cogs,
        reason: input.reason.trim(),
        flow_id: p.line.flow_id ?? null,
        batch_id: p.line.batch_id ?? null,
      });
      glLines.push(dr(acctByCode(db, ACCT.INVENTORY).id, p.cogs));
      glLines.push(cr(acctByCode(db, ACCT.COGS).id, p.cogs));
    } else {
      glLines.push(dr(acctByCode(db, ACCT.STOCK_LOSS).id, p.cogs));
      glLines.push(cr(acctByCode(db, ACCT.COGS).id, p.cogs));
    }
  }
  postVoucher(db, user, {
    type: "sales",
    date: input.date,
    source_type: "sale_return",
    source_id: ret.id,
    narration: `Sales return ${number} against ${invoice.number}`,
    number,
    lines: glLines,
    salesman_id: invoice.salesman_id,
  });
  for (const pid of productIds) replayAndSync(db, user, pid, input.date);
  audit(db, user, "create", "sale_return", ret.id, `Sales return ${number} posted against ${invoice.number} (${total.toFixed(2)})`, undefined, ret);
  return ret;
}

export function cancelSaleReturn(db: Db, user: SessionUser, id: string, reason: string): SaleReturn {
  assertCan(user, "sales", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const ret = db.sale_returns.find((r) => r.id === id);
  if (!ret) fail("Sales return not found.");
  if (ret.status === "cancelled") fail(`Return ${ret.number} is already cancelled.`);
  const reversalDate = reversalDateFor(ret.date);
  assertPeriodOpen(db, reversalDate);
  const voucher = db.vouchers.find((v) => v.source_type === "sale_return" && v.source_id === id && !v.reversed_by);
  if (voucher) reverseVoucher(db, user, voucher, reversalDate, `Reversal of sales return ${ret.number}: ${reason.trim()}`);
  const productIds = new Set<string>();
  for (const m of db.stock_movements.filter((x) => x.doc_id === id && x.doc_type === "sale_return")) {
    productIds.add(m.product_id);
    addMovement(db, user, {
      product_id: m.product_id,
      date: reversalDate,
      doc_type: "reversal",
      doc_id: id,
      doc_number: ret.number,
      qty_in: 0,
      qty_out: m.qty_in,
      unit_cost: m.unit_cost,
      reason: `Cancel ${ret.number}`,
      flow_id: m.flow_id ?? null,
      batch_id: m.batch_id ?? null,
    });
  }
  ret.status = "cancelled";
  for (const pid of productIds) {
    const state = replayProduct(db, pid);
    if (!db.settings.allow_negative_stock && state.min_qty < 0)
      fail("Cancelling this return would make stock negative (returned stock was already sold).", "negative_stock");
    // Reversal-OUT movements carry exact value; their GL was reversed above.
    for (const m of db.stock_movements.filter((x) => x.doc_id === id && x.doc_type === "reversal"))
      m.gl_value = m.cogs;
    syncCogsAdjustments(db, user, pid, reversalDate);
  }
  audit(db, user, "cancel", "sale_return", id, `Sales return ${ret.number} cancelled: ${reason.trim()}`);
  return ret;
}

// ---------------------------------------------------------------------------
// Purchases
// ---------------------------------------------------------------------------

export function createPurchase(
  db: Db,
  user: SessionUser,
  input: PurchaseInput,
): { invoice: PurchaseInvoice; warnings: string[] } {
  assertCan(user, "purchase", "add");
  assertDate(input.date, "Invoice date");
  assertPeriodOpen(db, input.date);
  const party = getParty(db, input.party_id);
  if (!party.active) fail(`Party ${party.name} is inactive.`);
  if (party.type === "customer" || party.type === "dealer")
    fail(`${party.name} is not a supplier.`);
  if (!input.lines?.length) fail("Add at least one purchase line.");

  const billNo = input.supplier_bill_no?.trim() || null;
  if (billNo && !input.confirm_duplicate) {
    const dup = db.purchase_invoices.some(
      (i) => i.party_id === party.id && i.supplier_bill_no === billNo && i.status === "posted",
    );
    if (dup)
      fail(`Supplier bill ${billNo} already exists for ${party.name}. Confirm to post anyway.`, "duplicate_bill");
  }

  const prepared = input.lines.map((l) => {
    const product = getProduct(db, l.product_id);
    if (!product.active) fail(`Product ${product.name} is inactive.`);
    if (!(l.qty > 0)) fail(`Quantity for ${product.name} must be more than zero.`);
    const factor = unitFactor(db, product, l.unit_id);
    const rate = round2(l.rate ?? round2(product.cost_price * factor));
    assertNonNegative(rate, "Rate");
    const discountPct = l.discount_pct ?? 0;
    if (discountPct < 0 || discountPct > 100) fail("Line discount must be between 0 and 100%.");
    const gross = round2(l.qty * rate);
    const discountAmount = round2((gross * discountPct) / 100);
    const bt = bonusAndTrade(product, l, factor, gross, discountAmount);
    const fb = resolveFlowBatch(db, product, l, "purchase");
    return { product, qty: l.qty, unit_id: l.unit_id, factor, qty_base: bt.qty_base, rate, discount_pct: discountPct, discount_amount: discountAmount, amount: bt.amount, gross, ...fb, bonus_qty: bt.bonus_qty, trade_offer: bt.trade_offer };
  });
  const grossTotal = round2(prepared.reduce((s, l) => s + l.gross, 0));
  const lineDiscounts = round2(prepared.reduce((s, l) => s + l.discount_amount + l.trade_offer, 0));
  const netLines = round2(grossTotal - lineDiscounts);
  const invDiscount = invoiceDiscountAmount(netLines, input.invoice_discount_pct, input.invoice_discount_amount);
  if (invDiscount > netLines) fail("Invoice discount exceeds the line total.");
  const discountTotal = round2(lineDiscounts + invDiscount);
  const netAfterDiscount = round2(netLines - invDiscount);

  let landedTotal = 0;
  let nonLandedTotal = 0;
  const otherCharges = round2(input.other_charges ?? 0);
  assertNonNegative(otherCharges, "Other charges");
  if (otherCharges > 0) {
    if (input.landed) landedTotal += otherCharges;
    else nonLandedTotal += otherCharges;
  }
  for (const c of input.additional_costs ?? []) {
    assertNonNegative(c.amount, "Additional cost");
    if (c.landed) landedTotal += round2(c.amount);
    else nonLandedTotal += round2(c.amount);
  }
  landedTotal = round2(landedTotal);
  nonLandedTotal = round2(nonLandedTotal);
  const chargesTotal = round2(landedTotal + nonLandedTotal);
  // Footer deductions (old-software Less Unloading/Freight/Leakage +
  // Consumer/Trade Offer): reduce the payable, credited to Discounts
  // Received so the voucher stays balanced; inventory keeps its landed
  // value. Their breakdown is stored on the invoice header.
  const footer = {
    less_unloading: round2(input.less_unloading ?? 0),
    less_freight: round2(input.less_freight ?? 0),
    less_leakage: round2(input.less_leakage ?? 0),
    consumer_offer: round2(input.consumer_offer ?? 0),
    trade_offer: round2(input.trade_offer ?? 0),
  };
  for (const [label, value] of Object.entries(footer))
    assertNonNegative(value, label.replace(/_/g, " "));
  const footerTotal = round2(Object.values(footer).reduce((sum, v) => sum + v, 0));
  if (footerTotal > round2(netAfterDiscount + chargesTotal))
    fail("Footer deductions (less unloading/freight/leakage, offers) exceed the invoice amount.");
  const purchaseType = input.purchase_type ?? "credit";
  if (purchaseType !== "credit" && purchaseType !== "cash")
    fail("Purchase type must be credit or cash.");
  const gst = db.settings.gst_enabled
    ? round2(input.gst_amount ?? ((netAfterDiscount + chargesTotal - footerTotal) * db.settings.gst_rate) / 100)
    : 0;
  const grandTotal = round2(netAfterDiscount + chargesTotal - footerTotal + gst);
  if (grandTotal <= 0) fail("Invoice total must be more than zero.");

  const paidCash = round2(input.paid_cash ?? 0);
  const paidBank = round2(input.paid_bank ?? 0);
  const chequeAmount = input.cheque ? round2(input.cheque.amount) : 0;
  assertNonNegative(paidCash, "Paid cash");
  assertNonNegative(paidBank, "Paid bank");
  if (input.cheque) assertPositive(chequeAmount, "Cheque amount");
  if (paidCash > 0) assertFunds(db, "cash", null, paidCash, input.date);
  if (paidBank > 0) assertFunds(db, "bank", input.bank_account_id, paidBank, input.date);
  const paidTotal = round2(paidCash + paidBank + chequeAmount);
  if (paidTotal > grandTotal) fail("Paid amount exceeds the invoice total.");
  if (purchaseType === "cash" && paidTotal < grandTotal)
    fail("Cash purchase must be paid in full: paid amount is less than the invoice total.", "cash_purchase_unpaid");

  // Landed unit costs (pro-rata by line net value, invoice discount shared too).
  const warnings: string[] = [];
  const inventoryValue = round2(netAfterDiscount + landedTotal);
  const landedLines = prepared.map((l) => {
    const shareOfNet = netLines > 0 ? l.amount / netLines : 0;
    const lineNet = round2(l.amount - invDiscount * shareOfNet);
    const landedShare = netAfterDiscount > 0 ? (landedTotal * lineNet) / netAfterDiscount : 0;
    const lineValue = round2(lineNet + landedShare);
    return { ...l, line_net: lineNet, line_value: lineValue, landed_unit_cost: 0 };
  });
  // Plug rounding into the last line so line values sum to the GL total.
  const linesSum = round2(landedLines.reduce((s, l) => s + l.line_value, 0));
  if (landedLines.length && linesSum !== inventoryValue) {
    const last = landedLines[landedLines.length - 1];
    last.line_value = round2(last.line_value + (inventoryValue - linesSum));
  }
  for (const l of landedLines) {
    l.landed_unit_cost = l.qty_base > 0 ? l.line_value / l.qty_base : 0;
    if (l.product.cost_price > 0) {
      const change = Math.abs(l.landed_unit_cost - l.product.cost_price) / l.product.cost_price;
      if (change > 0.2)
        warnings.push(`Cost of ${l.product.name} changed by ${(change * 100).toFixed(1)}% vs last cost ${l.product.cost_price.toFixed(2)}.`);
    }
  }

  const number = nextNumber(db, "PI", input.date);
  const invoice: PurchaseInvoice = {
    id: newId(),
    number,
    fy: fyLabel(input.date, db.settings.fy_start_month),
    date: input.date,
    party_id: party.id,
    supplier_bill_no: billNo,
    supplier_bill_date: input.supplier_bill_date ?? null,
    status: "posted",
    gross_total: grossTotal,
    discount_total: discountTotal,
    other_charges: chargesTotal,
    landed: landedTotal > 0,
    grand_total: grandTotal,
    paid_amount: round2(paidCash + paidBank),
    remarks: input.remarks?.trim() || null,
    cancel_reason: null,
    created_by: user.id,
    purchase_type: purchaseType,
    store_name: input.store_name?.trim() || null,
    despatch: input.despatch?.trim() || null,
    ...footer,
  };
  db.purchase_invoices.push(invoice);
  for (const l of landedLines) {
    db.purchase_lines.push({
      id: newId(),
      invoice_id: invoice.id,
      product_id: l.product.id,
      qty: l.qty,
      unit_id: l.unit_id,
      factor: l.factor,
      qty_base: l.qty_base,
      rate: l.rate,
      discount_pct: l.discount_pct,
      discount_amount: l.discount_amount,
      amount: l.amount,
      landed_unit_cost: round2(l.landed_unit_cost * 10000) / 10000,
      flow_id: l.flow_id,
      batch_id: l.batch_id,
      batch_no: l.batch_no,
      expiry_date: l.expiry_date,
      bonus_qty: l.bonus_qty,
      trade_offer: l.trade_offer,
    });
    addMovement(db, user, {
      product_id: l.product.id,
      date: input.date,
      doc_type: "purchase",
      doc_id: invoice.id,
      doc_number: number,
      qty_in: l.qty_base,
      qty_out: 0,
      unit_cost: l.landed_unit_cost,
      reason: null,
      flow_id: l.flow_id,
      batch_id: l.batch_id,
    });
    recordPriceChange(db, user, l.product.id, "cost", l.product.cost_price, round2(l.landed_unit_cost), "purchase");
    l.product.cost_price = round2(l.landed_unit_cost);
  }
  const glLines = [dr(acctByCode(db, ACCT.INVENTORY).id, inventoryValue)];
  if (nonLandedTotal > 0) glLines.push(dr(acctByCode(db, ACCT.FREIGHT_INWARD).id, nonLandedTotal));
  if (gst > 0) glLines.push(dr(acctByCode(db, ACCT.GST_INPUT).id, gst));
  if (footerTotal > 0) glLines.push(cr(acctByCode(db, ACCT.DISCOUNTS_RECEIVED).id, footerTotal));
  glLines.push(cr(acctByCode(db, ACCT.AP).id, grandTotal, party.id));
  postVoucher(db, user, {
    type: "purchase",
    date: input.date,
    source_type: "purchase",
    source_id: invoice.id,
    narration: `Purchase invoice ${number} — ${party.name}`,
    number,
    lines: glLines,
  });
  for (const pid of [...new Set(landedLines.map((l) => l.product.id))])
    replayAndSync(db, user, pid, input.date);

  if (paidCash > 0) {
    const v = postVoucher(db, user, {
      type: "cash_payment",
      date: input.date,
      source_type: "payment",
      source_id: invoice.id,
      narration: `Cash paid on ${number}`,
      lines: [dr(acctByCode(db, ACCT.AP).id, paidCash, party.id), cr(cashId(db), paidCash)],
    });
    addAllocations(db, { voucher_id: v.id, invoice_type: "purchase", allocations: [{ invoice_id: invoice.id, amount: paidCash }], status: "active" });
  }
  if (paidBank > 0) {
    const v = postVoucher(db, user, {
      type: "bank_payment",
      date: input.date,
      source_type: "payment",
      source_id: invoice.id,
      narration: `Bank paid on ${number}`,
      lines: [dr(acctByCode(db, ACCT.AP).id, paidBank, party.id), cr(getBankGl(db, input.bank_account_id), paidBank)],
    });
    addAllocations(db, { voucher_id: v.id, invoice_type: "purchase", allocations: [{ invoice_id: invoice.id, amount: paidBank }], status: "active" });
  }
  if (input.cheque) {
    createCheque(db, user, {
      direction: "issued",
      cheque_no: input.cheque.cheque_no,
      bank: input.cheque.bank,
      branch: input.cheque.branch,
      amount: chequeAmount,
      cheque_date: input.cheque.cheque_date,
      entry_date: input.date,
      due_date: input.cheque.due_date,
      party_id: party.id,
      deposit_bank_account_id: input.bank_account_id ?? null,
      allocations: [{ invoice_id: invoice.id, amount: chequeAmount }],
      confirm_duplicate: input.confirm_duplicate_cheque,
    });
  }
  audit(db, user, "create", "purchase_invoice", invoice.id, `Purchase ${number} posted from ${party.name} (${grandTotal.toFixed(2)})`, undefined, invoice);
  return { invoice, warnings };
}

export function cancelPurchase(db: Db, user: SessionUser, id: string, reason: string): PurchaseInvoice {
  assertCan(user, "purchase", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const invoice = db.purchase_invoices.find((i) => i.id === id);
  if (!invoice) fail("Purchase invoice not found.");
  if (invoice.status === "cancelled") fail(`Purchase ${invoice.number} is already cancelled.`);
  if (db.purchase_returns.some((r) => r.invoice_id === id && r.status === "posted"))
    fail("This invoice has posted returns. Cancel the returns first.");
  const reversalDate = reversalDateFor(invoice.date);
  assertPeriodOpen(db, reversalDate);
  const voucher = db.vouchers.find((v) => v.source_type === "purchase" && v.source_id === id && !v.reversed_by);
  if (voucher) reverseVoucher(db, user, voucher, reversalDate, `Reversal of purchase ${invoice.number}: ${reason.trim()}`);
  const allocs = db.payment_allocations.filter((a) => a.invoice_type === "purchase" && a.invoice_id === id && a.status !== "reversed");
  const voucherIds = [...new Set(allocs.map((a) => a.voucher_id).filter(Boolean))] as string[];
  for (const vid of voucherIds) {
    const v = db.vouchers.find((x) => x.id === vid);
    if (v && v.source_type === "payment" && v.source_id === id && !v.reversed_by)
      reverseVoucher(db, user, v, reversalDate, `Reversal of payment on ${invoice.number}`);
  }
  for (const a of allocs) a.status = "reversed";
  const productIds = new Set<string>();
  for (const m of db.stock_movements.filter((x) => x.doc_id === id && x.doc_type === "purchase")) {
    productIds.add(m.product_id);
    addMovement(db, user, {
      product_id: m.product_id,
      date: reversalDate,
      doc_type: "reversal",
      doc_id: id,
      doc_number: invoice.number,
      qty_in: 0,
      qty_out: m.qty_in,
      unit_cost: m.unit_cost,
      reason: `Cancel ${invoice.number}`,
      flow_id: m.flow_id ?? null,
      batch_id: m.batch_id ?? null,
    });
  }
  invoice.status = "cancelled";
  invoice.cancel_reason = reason.trim();
  for (const pid of productIds) {
    const state = replayProduct(db, pid);
    if (!db.settings.allow_negative_stock && state.min_qty < 0)
      fail("Cannot cancel this purchase: its stock has already been sold.", "negative_stock");
    for (const m of db.stock_movements.filter((x) => x.doc_id === id && x.doc_type === "reversal"))
      m.gl_value = m.cogs;
    syncCogsAdjustments(db, user, pid, reversalDate);
    refreshSaleLineCogsAll(db, pid);
  }
  audit(db, user, "cancel", "purchase_invoice", id, `Purchase ${invoice.number} cancelled: ${reason.trim()}`);
  return invoice;
}

function refreshSaleLineCogsAll(db: Db, productId: string): void {
  const invoiceIds = [...new Set(db.sale_lines.filter((l) => l.product_id === productId).map((l) => l.invoice_id))];
  for (const invId of invoiceIds) refreshSaleLineCogs(db, invId);
}

export function createPurchaseReturn(
  db: Db,
  user: SessionUser,
  input: PurchaseReturnInput,
): PurchaseReturn {
  assertCan(user, "purchase", "add");
  assertDate(input.date, "Return date");
  assertPeriodOpen(db, input.date);
  if (!input.reason?.trim()) fail("A return reason is required.");
  const invoice = db.purchase_invoices.find((i) => i.id === input.invoice_id);
  if (!invoice || invoice.status !== "posted") fail("Purchase invoice not found.");
  if (!input.lines?.length) fail("Add at least one return line.");
  const invoiceLines = db.purchase_lines.filter((l) => l.invoice_id === invoice.id);
  const prepared = input.lines.map((l) => {
    const line = invoiceLines.find((x) => x.id === l.purchase_line_id);
    if (!line) fail("Purchase line not found on this invoice.");
    if (!Number.isInteger(l.qty_base) || l.qty_base <= 0) fail("Return quantity must be a positive whole number.");
    const already = db.purchase_return_lines
      .filter((r) => r.purchase_line_id === line.id)
      .filter((r) => db.purchase_returns.find((x) => x.id === r.return_id)?.status === "posted")
      .reduce((s, r) => s + r.qty_base, 0);
    if (already + l.qty_base > line.qty_base)
      fail(`Return quantity exceeds the purchased quantity for ${getProduct(db, line.product_id).name}.`, "return_qty");
    const unitValue = line.qty_base > 0 ? line.amount / line.qty_base : 0;
    return { line, qty_base: l.qty_base, unit_value: unitValue, amount: round2(l.qty_base * unitValue) };
  });
  const total = round2(prepared.reduce((s, p) => s + p.amount, 0));
  if (total <= 0) fail("Return total must be more than zero.");
  const number = nextNumber(db, "PR", input.date);
  const ret: PurchaseReturn = {
    id: newId(),
    number,
    date: input.date,
    invoice_id: invoice.id,
    party_id: invoice.party_id,
    reason: input.reason.trim(),
    total,
    status: "posted",
    created_by: user.id,
  };
  db.purchase_returns.push(ret);
  const movements = prepared.map((p) => {
    const lineRow = {
      id: newId(),
      return_id: ret.id,
      purchase_line_id: p.line.id,
      product_id: p.line.product_id,
      qty_base: p.qty_base,
      rate: round2(p.unit_value),
      amount: p.amount,
      cogs: 0,
    };
    db.purchase_return_lines.push(lineRow);
    const m = addMovement(db, user, {
      product_id: p.line.product_id,
      date: input.date,
      doc_type: "purchase_return",
      doc_id: ret.id,
      doc_number: number,
      qty_in: 0,
      qty_out: p.qty_base,
      unit_cost: 0,
      reason: input.reason.trim(),
      flow_id: p.line.flow_id ?? null,
      batch_id: p.line.batch_id ?? null,
    });
    return { p, lineRow, m };
  });
  for (const pid of [...new Set(prepared.map((p) => p.line.product_id))]) {
    const state = replayProduct(db, pid);
    if (!db.settings.allow_negative_stock && state.min_qty < 0)
      fail(`Insufficient stock to return ${getProduct(db, pid).name} to the supplier.`, "negative_stock");
  }
  const glLines = [dr(acctByCode(db, ACCT.AP).id, total, invoice.party_id)];
  let avgTotal = 0;
  for (const { p, lineRow, m } of movements) {
    m.gl_value = m.cogs;
    lineRow.cogs = m.cogs;
    avgTotal += m.cogs;
    void p;
  }
  avgTotal = round2(avgTotal);
  glLines.push(cr(acctByCode(db, ACCT.INVENTORY).id, avgTotal));
  const diff = round2(total - avgTotal);
  if (diff > 0) glLines.push(cr(acctByCode(db, ACCT.COGS).id, diff));
  else if (diff < 0) glLines.push(dr(acctByCode(db, ACCT.COGS).id, -diff));
  postVoucher(db, user, {
    type: "purchase",
    date: input.date,
    source_type: "purchase_return",
    source_id: ret.id,
    narration: `Purchase return ${number} against ${invoice.number}`,
    number,
    lines: glLines,
  });
  for (const pid of [...new Set(prepared.map((p) => p.line.product_id))])
    syncCogsAdjustments(db, user, pid, input.date);
  audit(db, user, "create", "purchase_return", ret.id, `Purchase return ${number} posted against ${invoice.number} (${total.toFixed(2)})`, undefined, ret);
  return ret;
}

export function cancelPurchaseReturn(db: Db, user: SessionUser, id: string, reason: string): PurchaseReturn {
  assertCan(user, "purchase", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const ret = db.purchase_returns.find((r) => r.id === id);
  if (!ret) fail("Purchase return not found.");
  if (ret.status === "cancelled") fail(`Return ${ret.number} is already cancelled.`);
  const reversalDate = reversalDateFor(ret.date);
  assertPeriodOpen(db, reversalDate);
  const voucher = db.vouchers.find((v) => v.source_type === "purchase_return" && v.source_id === id && !v.reversed_by);
  if (voucher) reverseVoucher(db, user, voucher, reversalDate, `Reversal of purchase return ${ret.number}: ${reason.trim()}`);
  const productIds = new Set<string>();
  for (const m of db.stock_movements.filter((x) => x.doc_id === id && x.doc_type === "purchase_return")) {
    productIds.add(m.product_id);
    addMovement(db, user, {
      product_id: m.product_id,
      date: reversalDate,
      doc_type: "reversal",
      doc_id: id,
      doc_number: ret.number,
      qty_in: m.qty_out,
      qty_out: 0,
      unit_cost: m.qty_out > 0 ? m.cogs / m.qty_out : 0,
      reason: `Cancel ${ret.number}`,
      flow_id: m.flow_id ?? null,
      batch_id: m.batch_id ?? null,
    });
  }
  ret.status = "cancelled";
  for (const pid of productIds) replayAndSync(db, user, pid, reversalDate);
  audit(db, user, "cancel", "purchase_return", id, `Purchase return ${ret.number} cancelled: ${reason.trim()}`);
  return ret;
}

// ---------------------------------------------------------------------------
// Receipts, supplier payments, expenses, transfers, journals
// ---------------------------------------------------------------------------

export function receivePayment(
  db: Db,
  user: SessionUser,
  input: ReceiptInput,
): { voucher: Voucher | null; cheque: Cheque | null } {
  assertCan(user, "cashbank", "add");
  assertDate(input.date, "Receipt date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Receipt amount");
  const party = getParty(db, input.party_id);
  if (party.type === "supplier") fail(`${party.name} is a supplier; use a supplier payment instead.`);
  const amount = round2(input.amount);
  if (input.mode === "cheque" || input.cheque) {
    if (!input.cheque) fail("Cheque details are required for a cheque receipt.");
    const cheque = createCheque(db, user, {
      direction: "received",
      cheque_no: input.cheque.cheque_no,
      bank: input.cheque.bank,
      branch: input.cheque.branch,
      amount,
      cheque_date: input.cheque.cheque_date,
      entry_date: input.date,
      due_date: input.cheque.due_date,
      party_id: party.id,
      deposit_bank_account_id: input.bank_account_id ?? null,
      allocations: input.allocations,
      remarks: input.narration ?? undefined,
    });
    return { voucher: null, cheque };
  }
  const allocations =
    input.allocations && input.allocations.length
      ? input.allocations
      : input.as_advance
        ? []
        : allocateOldestFirst(db, "sale", party.id, amount);
  validateAllocations(db, "sale", party.id, allocations, amount);
  const salesmanId = input.salesman_id ?? party.salesman_id ?? null;
  const voucher = postVoucher(db, user, {
    type: input.mode === "cash" ? "cash_receipt" : "bank_receipt",
    date: input.date,
    source_type: "receipt",
    source_id: party.id,
    narration: input.narration?.trim() || `Receipt from ${party.name}`,
    lines: [
      dr(moneyAccountId(db, input.mode, input.bank_account_id), amount),
      cr(acctByCode(db, ACCT.AR).id, amount, party.id),
    ],
    salesman_id: salesmanId,
  });
  addAllocations(db, { voucher_id: voucher.id, invoice_type: "sale", allocations, status: "active" });
  audit(db, user, "create", "receipt", voucher.id, `Receipt ${voucher.number} from ${party.name} (${amount.toFixed(2)})`);
  return { voucher, cheque: null };
}

export function paySupplier(
  db: Db,
  user: SessionUser,
  input: SupplierPaymentInput,
): { voucher: Voucher | null; cheque: Cheque | null } {
  assertCan(user, "cashbank", "add");
  assertDate(input.date, "Payment date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Payment amount");
  const party = getParty(db, input.party_id);
  if (party.type === "customer" || party.type === "dealer")
    fail(`${party.name} is not a supplier.`);
  const amount = round2(input.amount);
  if (input.mode === "cheque" || input.cheque) {
    if (!input.cheque) fail("Cheque details are required for a cheque payment.");
    const cheque = createCheque(db, user, {
      direction: "issued",
      cheque_no: input.cheque.cheque_no,
      bank: input.cheque.bank,
      branch: input.cheque.branch,
      amount,
      cheque_date: input.cheque.cheque_date,
      entry_date: input.date,
      due_date: input.cheque.due_date,
      party_id: party.id,
      deposit_bank_account_id: input.bank_account_id ?? null,
      allocations: input.allocations,
      remarks: input.narration ?? undefined,
    });
    return { voucher: null, cheque };
  }
  assertFunds(db, input.mode, input.bank_account_id, amount, input.date);
  const allocations =
    input.allocations && input.allocations.length
      ? input.allocations
      : input.as_advance
        ? []
        : allocateOldestFirst(db, "purchase", party.id, amount);
  validateAllocations(db, "purchase", party.id, allocations, amount);
  const voucher = postVoucher(db, user, {
    type: input.mode === "cash" ? "cash_payment" : "bank_payment",
    date: input.date,
    source_type: "payment",
    source_id: party.id,
    narration: input.narration?.trim() || `Payment to ${party.name}`,
    lines: [
      dr(acctByCode(db, ACCT.AP).id, amount, party.id),
      cr(moneyAccountId(db, input.mode, input.bank_account_id), amount),
    ],
  });
  addAllocations(db, { voucher_id: voucher.id, invoice_type: "purchase", allocations, status: "active" });
  audit(db, user, "create", "payment", voucher.id, `Payment ${voucher.number} to ${party.name} (${amount.toFixed(2)})`);
  return { voucher, cheque: null };
}

export function addExpense(db: Db, user: SessionUser, input: ExpenseInput): Expense {
  assertCan(user, "cashbank", "add");
  assertDate(input.date, "Expense date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Expense amount");
  const head = acctById(db, input.head_account_id);
  if (head.type !== "expense") fail("Expense head must be an expense account.");
  const amount = round2(input.amount);
  assertFunds(db, input.mode, input.bank_account_id, amount, input.date);
  const voucher = postVoucher(db, user, {
    type: input.mode === "cash" ? "cash_payment" : "bank_payment",
    date: input.date,
    source_type: "expense",
    source_id: head.id,
    narration: input.remarks?.trim() || head.name,
    lines: [dr(head.id, amount), cr(moneyAccountId(db, input.mode, input.bank_account_id), amount)],
  });
  const expense: Expense = {
    id: newId(),
    voucher_id: voucher.id,
    date: input.date,
    head_account_id: head.id,
    amount,
    mode: input.mode,
    bank_account_id: input.bank_account_id ?? null,
    remarks: input.remarks?.trim() || null,
    attachment_name: input.attachment_name?.trim() || null,
    created_by: user.id,
    status: "posted",
    cancel_reason: null,
  };
  db.expenses.push(expense);
  voucher.source_id = expense.id;
  audit(db, user, "create", "expense", expense.id, `Expense ${head.name} ${amount.toFixed(2)} (${voucher.number})`, undefined, expense);
  return expense;
}

export function cancelExpense(db: Db, user: SessionUser, id: string, reason: string): Expense {
  assertCan(user, "cashbank", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const expense = db.expenses.find((e) => e.id === id);
  if (!expense) fail("Expense not found.");
  if (expense.status === "cancelled") fail("This expense is already cancelled.");
  const reversalDate = reversalDateFor(expense.date);
  assertPeriodOpen(db, reversalDate);
  const voucher = db.vouchers.find((v) => v.id === expense.voucher_id);
  if (voucher && !voucher.reversed_by)
    reverseVoucher(db, user, voucher, reversalDate, `Reversal of expense: ${reason.trim()}`);
  expense.status = "cancelled";
  expense.cancel_reason = reason.trim();
  audit(db, user, "cancel", "expense", id, `Expense cancelled: ${reason.trim()}`);
  return expense;
}

export function transfer(db: Db, user: SessionUser, input: TransferInput): Voucher {
  assertCan(user, "cashbank", "add");
  assertDate(input.date, "Transfer date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Transfer amount");
  const from = input.from ?? (input.from_type === "bank" ? (input.from_bank_account_id ?? "") : "cash");
  const to = input.to ?? (input.to_type === "bank" ? (input.to_bank_account_id ?? "") : "cash");
  if (!from || !to) fail("Select both source and destination accounts.");
  if (from === to) fail("Source and destination must be different.");
  const amount = round2(input.amount);
  const fromMode = from === "cash" ? "cash" : "bank";
  assertFunds(db, fromMode, from === "cash" ? null : from, amount, input.date);
  const fromId = from === "cash" ? cashId(db) : getBankGl(db, from);
  const toId = to === "cash" ? cashId(db) : getBankGl(db, to);
  const voucher = postVoucher(db, user, {
    type: "contra",
    date: input.date,
    source_type: "transfer",
    source_id: "transfer",
    narration: input.narration?.trim() || "Cash/bank transfer",
    lines: [dr(toId, amount), cr(fromId, amount)],
  });
  audit(db, user, "create", "transfer", voucher.id, `Transfer ${voucher.number} (${amount.toFixed(2)})`);
  return voucher;
}

export function createJournal(db: Db, user: SessionUser, input: JournalInput): Voucher {
  assertCan(user, "ledger", "add");
  assertDate(input.date, "Voucher date");
  assertPeriodOpen(db, input.date);
  if (!input.lines?.length) fail("Add at least two voucher lines.");
  const voucher = postVoucher(db, user, {
    type: input.type,
    date: input.date,
    source_type: "manual",
    source_id: "manual",
    narration: input.narration?.trim() || null,
    lines: input.lines.map((l) => ({
      account_id: l.account_id,
      party_id: l.party_id ?? null,
      debit: round2(l.debit),
      credit: round2(l.credit),
      narration: l.narration ?? null,
    })),
  });
  audit(db, user, "create", "voucher", voucher.id, `Manual voucher ${voucher.number} posted`, undefined, voucher);
  return voucher;
}

export function cancelVoucher(db: Db, user: SessionUser, id: string, reason: string): Voucher {
  assertCan(user, "ledger", "cancel");
  if (!reason?.trim()) fail("A cancellation reason is required.");
  const voucher = db.vouchers.find((v) => v.id === id);
  if (!voucher) fail("Voucher not found.");
  if (voucher.status === "cancelled") fail(`Voucher ${voucher.number} is already cancelled.`);
  if (voucher.source_type !== "manual" && voucher.source_type !== "transfer")
    fail("System vouchers cannot be cancelled from the ledger; cancel the source document instead.");
  const reversalDate = reversalDateFor(voucher.date);
  assertPeriodOpen(db, reversalDate);
  if (voucher.reversed_by) fail(`Voucher ${voucher.number} is already deleted.`);
  // Original stays posted + reversal posted = net zero; marking cancelled
  // would double-count the reversal in balances.
  reverseVoucher(db, user, voucher, reversalDate, `Reversal of ${voucher.number}: ${reason.trim()}`);
  audit(db, user, "cancel", "voucher", id, `Voucher ${voucher.number} cancelled: ${reason.trim()}`);
  return voucher;
}

export function markCleared(db: Db, user: SessionUser, lineId: string, cleared: boolean): void {
  assertCan(user, "cashbank", "edit");
  const line = db.gl_lines.find((l) => l.id === lineId);
  if (!line) fail("Ledger line not found.");
  line.cleared = cleared;
  audit(db, user, "update", "gl_line", lineId, `Bank line marked ${cleared ? "cleared" : "uncleared"}`);
}

export function dayClosing(db: Db, user: SessionUser, date: string, countedCash: number) {
  assertCan(user, "cashbank", "add");
  assertDate(date, "Closing date");
  assertNonNegative(countedCash, "Counted cash");
  const systemCash = (() => {
    const cash = acctByCode(db, ACCT.CASH);
    let bal = 0;
    const posted = new Set(db.vouchers.filter((v) => v.status === "posted").map((v) => v.id));
    for (const l of db.gl_lines)
      if (l.account_id === cash.id && l.date <= date && posted.has(l.voucher_id)) bal += l.debit - l.credit;
    return round2(bal);
  })();
  const record = {
    id: newId(),
    date,
    system_cash: systemCash,
    counted_cash: round2(countedCash),
    difference: round2(countedCash - systemCash),
    created_by: user.id,
    created_at: nowISO(),
  };
  db.day_closings = db.day_closings.filter((d) => d.date !== date);
  db.day_closings.push(record);
  audit(db, user, "create", "day_closing", record.id, `Day closing ${date}: system ${systemCash.toFixed(2)}, counted ${record.counted_cash.toFixed(2)}`);
  return record;
}

function reversalDateFor(docDate: string): string {
  const today = nowISO().slice(0, 10);
  return today >= docDate ? today : docDate;
}

// ---------------------------------------------------------------------------
// Cheques
// ---------------------------------------------------------------------------

function chequeEvent(db: Db, user: SessionUser, cheque: Cheque, date: string, note?: string): void {
  db.cheque_events.push({
    id: newId(),
    cheque_id: cheque.id,
    status: cheque.status,
    date,
    note: note ?? null,
    created_by: user.id,
  });
}

export function createCheque(db: Db, user: SessionUser, input: ChequeInput): Cheque {
  assertCan(user, "cheques", "add");
  assertDate(input.entry_date, "Entry date");
  assertDate(input.cheque_date, "Cheque date");
  assertDate(input.due_date, "Due date");
  assertPositive(input.amount, "Cheque amount");
  if (!input.cheque_no?.trim()) fail("Cheque number is required.");
  if (!input.bank?.trim()) fail("Cheque bank is required.");
  const party = getParty(db, input.party_id);
  const amount = round2(input.amount);
  if (!input.confirm_duplicate) {
    const dup = db.cheques.some(
      (c) =>
        c.party_id === party.id &&
        c.bank.toLowerCase() === input.bank.trim().toLowerCase() &&
        c.cheque_no === input.cheque_no.trim() &&
        c.status !== "cancelled",
    );
    if (dup)
      fail(`Cheque ${input.cheque_no} from ${input.bank} already exists for ${party.name}. Confirm to add anyway.`, "duplicate_cheque");
  }
  const invoiceType = input.direction === "received" ? "sale" : "purchase";
  const allocations =
    input.allocations && input.allocations.length
      ? input.allocations
      : allocateOldestFirst(db, invoiceType, party.id, amount);
  validateAllocations(db, invoiceType, party.id, allocations, amount);
  const allocSum = round2(allocations.reduce((s, a) => s + a.amount, 0));
  if (allocSum > amount) fail("Cheque allocations exceed the cheque amount.");
  const serial = nextNumber(db, input.direction === "received" ? "CHQ-R" : "CHQ-I", input.entry_date);
  const cheque: Cheque = {
    id: newId(),
    serial,
    direction: input.direction,
    cheque_no: input.cheque_no.trim(),
    bank: input.bank.trim(),
    branch: input.branch?.trim() || null,
    amount,
    cheque_date: input.cheque_date,
    entry_date: input.entry_date,
    due_date: input.due_date,
    party_id: party.id,
    deposit_bank_account_id: input.deposit_bank_account_id ?? null,
    endorsed_supplier_id: null,
    status: "pending",
    bounce_charges: 0,
    remarks: input.remarks?.trim() || null,
    created_by: user.id,
  };
  db.cheques.push(cheque);
  addAllocations(db, { cheque_id: cheque.id, invoice_type: invoiceType, allocations, status: "pending_cheque" });
  chequeEvent(db, user, cheque, input.entry_date, "Cheque received/issued");
  audit(db, user, "create", "cheque", cheque.id, `Cheque ${serial} (${cheque.cheque_no}) ${input.direction} ${amount.toFixed(2)}`, undefined, cheque);
  return cheque;
}

function getCheque(db: Db, id: string): Cheque {
  const c = db.cheques.find((x) => x.id === id);
  if (!c) fail("Cheque not found.");
  return c;
}

export function depositCheque(db: Db, user: SessionUser, id: string, bankAccountId: string, date: string): Cheque {
  assertCan(user, "cheques", "edit");
  assertDate(date, "Deposit date");
  const cheque = getCheque(db, id);
  if (cheque.direction !== "received") fail("Only received cheques can be deposited.");
  if (cheque.status !== "pending") fail(`Cheque ${cheque.serial} is ${cheque.status} and cannot be deposited.`);
  getBankGl(db, bankAccountId);
  cheque.status = "deposited";
  cheque.deposit_bank_account_id = bankAccountId;
  chequeEvent(db, user, cheque, date, "Deposited");
  audit(db, user, "update", "cheque", id, `Cheque ${cheque.serial} deposited`);
  return cheque;
}

export function endorseCheque(
  db: Db,
  user: SessionUser,
  id: string,
  supplierId: string,
  allocations?: { invoice_id: string; amount: number }[],
  date?: string,
): Cheque {
  assertCan(user, "cheques", "edit");
  const cheque = getCheque(db, id);
  if (cheque.direction !== "received") fail("Only received cheques can be endorsed.");
  if (cheque.status !== "pending" && cheque.status !== "deposited")
    fail(`Cheque ${cheque.serial} is ${cheque.status} and cannot be endorsed.`);
  if (cheque.endorsed_supplier_id) fail("This cheque is already endorsed.");
  const supplier = getParty(db, supplierId);
  if (supplier.type === "customer" || supplier.type === "dealer") fail("Endorsement target must be a supplier.");
  const allocs = allocations && allocations.length ? allocations : allocateOldestFirst(db, "purchase", supplier.id, cheque.amount);
  validateAllocations(db, "purchase", supplier.id, allocs, cheque.amount);
  cheque.endorsed_supplier_id = supplier.id;
  addAllocations(db, { cheque_id: cheque.id, invoice_type: "purchase", allocations: allocs, status: "pending_cheque" });
  chequeEvent(db, user, cheque, date ?? nowISO().slice(0, 10), `Endorsed to ${supplier.name}`);
  audit(db, user, "update", "cheque", id, `Cheque ${cheque.serial} endorsed to ${supplier.name}`);
  return cheque;
}

export function clearCheque(db: Db, user: SessionUser, id: string, date: string, bankAccountId?: string): Cheque {
  assertCan(user, "cheques", "edit");
  assertDate(date, "Clear date");
  assertPeriodOpen(db, date);
  const cheque = getCheque(db, id);
  if (cheque.status !== "pending" && cheque.status !== "deposited")
    fail(`Cheque ${cheque.serial} is ${cheque.status} and cannot be cleared.`);
  const party = getParty(db, cheque.party_id);
  if (cheque.direction === "received") {
    if (cheque.endorsed_supplier_id) {
      postVoucher(db, user, {
        type: "journal",
        date,
        source_type: "cheque_clear",
        source_id: cheque.id,
        narration: `Endorsed cheque ${cheque.cheque_no} cleared`,
        lines: [
          dr(acctByCode(db, ACCT.AP).id, cheque.amount, cheque.endorsed_supplier_id),
          cr(acctByCode(db, ACCT.AR).id, cheque.amount, party.id),
        ],
      });
    } else {
      const bankId = bankAccountId ?? cheque.deposit_bank_account_id;
      const gl = getBankGl(db, bankId);
      cheque.deposit_bank_account_id = bankId ?? cheque.deposit_bank_account_id;
      postVoucher(db, user, {
        type: "bank_receipt",
        date,
        source_type: "cheque_clear",
        source_id: cheque.id,
        narration: `Cheque ${cheque.cheque_no} cleared`,
        lines: [dr(gl, cheque.amount), cr(acctByCode(db, ACCT.AR).id, cheque.amount, party.id)],
        salesman_id: party.salesman_id,
      });
    }
  } else {
    const bankId = bankAccountId ?? cheque.deposit_bank_account_id;
    const gl = getBankGl(db, bankId);
    cheque.deposit_bank_account_id = bankId ?? cheque.deposit_bank_account_id;
    assertFunds(db, "bank", bankId, cheque.amount, date);
    postVoucher(db, user, {
      type: "bank_payment",
      date,
      source_type: "cheque_clear",
      source_id: cheque.id,
      narration: `Issued cheque ${cheque.cheque_no} cleared`,
      lines: [dr(acctByCode(db, ACCT.AP).id, cheque.amount, party.id), cr(gl, cheque.amount)],
    });
  }
  for (const a of db.payment_allocations.filter((x) => x.cheque_id === cheque.id && x.status === "pending_cheque"))
    a.status = "active";
  cheque.status = "cleared";
  chequeEvent(db, user, cheque, date, "Cleared");
  audit(db, user, "update", "cheque", id, `Cheque ${cheque.serial} cleared (${cheque.amount.toFixed(2)})`);
  return cheque;
}

export function bounceCheque(db: Db, user: SessionUser, id: string, date: string, charges = 0): Cheque {
  assertCan(user, "cheques", "edit");
  assertDate(date, "Bounce date");
  assertPeriodOpen(db, date);
  assertNonNegative(charges, "Bounce charges");
  const cheque = getCheque(db, id);
  if (cheque.status === "bounced" || cheque.status === "cancelled")
    fail(`Cheque ${cheque.serial} is ${cheque.status}.`);
  const party = getParty(db, cheque.party_id);
  const wasCleared = cheque.status === "cleared";
  if (wasCleared) {
    const clearVoucher = db.vouchers.find(
      (v) => v.source_type === "cheque_clear" && v.source_id === cheque.id && !v.reversed_by,
    );
    if (clearVoucher)
      reverseVoucher(db, user, clearVoucher, date, `Cheque ${cheque.cheque_no} bounced after clear`);
  }
  for (const a of db.payment_allocations.filter((x) => x.cheque_id === cheque.id && x.status !== "reversed"))
    a.status = "reversed";
  const chargeAmount = round2(charges);
  if (chargeAmount > 0) {
    if (cheque.direction === "received") {
      postVoucher(db, user, {
        type: "journal",
        date,
        source_type: "cheque_bounce",
        source_id: cheque.id,
        narration: `Bounce charges on cheque ${cheque.cheque_no}`,
        lines: [
          dr(acctByCode(db, ACCT.AR).id, chargeAmount, party.id),
          cr(acctByCode(db, ACCT.BOUNCE_INCOME).id, chargeAmount),
        ],
      });
    } else {
      postVoucher(db, user, {
        type: "journal",
        date,
        source_type: "cheque_bounce",
        source_id: cheque.id,
        narration: `Bounce charges on issued cheque ${cheque.cheque_no}`,
        lines: [
          dr(acctByCode(db, ACCT.BOUNCE_EXPENSE).id, chargeAmount),
          cr(acctByCode(db, ACCT.AP).id, chargeAmount, party.id),
        ],
      });
    }
  }
  cheque.status = "bounced";
  cheque.bounce_charges = chargeAmount;
  chequeEvent(db, user, cheque, date, chargeAmount > 0 ? `Bounced, charges ${chargeAmount.toFixed(2)}` : "Bounced");
  audit(db, user, "update", "cheque", id, `Cheque ${cheque.serial} bounced (charges ${chargeAmount.toFixed(2)})`);
  return cheque;
}

export function cancelCheque(db: Db, user: SessionUser, id: string, date: string, reason?: string): Cheque {
  assertCan(user, "cheques", "cancel");
  assertDate(date, "Cancel date");
  const cheque = getCheque(db, id);
  if (cheque.status !== "pending" && cheque.status !== "deposited")
    fail(`Cheque ${cheque.serial} is ${cheque.status} and cannot be cancelled.`);
  for (const a of db.payment_allocations.filter((x) => x.cheque_id === cheque.id && x.status !== "reversed"))
    a.status = "reversed";
  cheque.status = "cancelled";
  chequeEvent(db, user, cheque, date, reason ?? "Cancelled");
  audit(db, user, "cancel", "cheque", id, `Cheque ${cheque.serial} cancelled`);
  return cheque;
}

// ---------------------------------------------------------------------------
// Employees: attendance, salary, advances; salesman commission; follow-ups
// ---------------------------------------------------------------------------

export function markAttendance(
  db: Db,
  user: SessionUser,
  entries: { employee_id: string; date: string; status: "present" | "absent" | "leave" | "half_day" | "late"; remarks?: string }[],
): number {
  assertCan(user, "employees", "add");
  let count = 0;
  for (const e of entries) {
    assertDate(e.date, "Attendance date");
    if (!db.employees.some((x) => x.id === e.employee_id)) fail("Employee not found.");
    const existing = db.attendance.find((a) => a.employee_id === e.employee_id && a.date === e.date);
    if (existing) {
      existing.status = e.status;
      existing.remarks = e.remarks ?? null;
    } else {
      db.attendance.push({ id: newId(), employee_id: e.employee_id, date: e.date, status: e.status, remarks: e.remarks ?? null });
    }
    count += 1;
  }
  audit(db, user, "create", "attendance", "", `Attendance marked for ${count} entries`);
  return count;
}

function computeSalary(db: Db, employee: Employee, month: string, overtime: number) {
  const rows = db.attendance.filter((a) => a.employee_id === employee.id && a.date.startsWith(month));
  const absent = rows.filter((a) => a.status === "absent").length;
  const half = rows.filter((a) => a.status === "half_day").length;
  const late = rows.filter((a) => a.status === "late").length;
  const present = rows.filter((a) => a.status === "present" || a.status === "late").length;
  let deductions = 0;
  let gross = 0;
  let absentDays = absent + half * 0.5;
  if (employee.salary_type === "monthly") {
    const perDay = employee.basic / 30;
    deductions = round2(perDay * absentDays);
    gross = round2(employee.basic + employee.allowances + overtime - deductions);
  } else {
    gross = round2(employee.basic * (present + half * 0.5) + employee.allowances + overtime);
    absentDays = absent;
  }
  const openAdvances = db.employee_advances.filter((a) => a.employee_id === employee.id && a.status === "open");
  let recovery = 0;
  for (const adv of openAdvances) {
    const remaining = round2(adv.amount - adv.recovered);
    const take = Math.min(adv.installment > 0 ? adv.installment : remaining, remaining);
    recovery += take;
  }
  recovery = round2(Math.min(recovery, Math.max(gross, 0)));
  return { absent_days: absentDays, late_days: late, deductions, gross, advance_recovery: recovery, net: round2(gross - recovery) };
}

export function generateSalary(
  db: Db,
  user: SessionUser,
  employeeId: string,
  month: string,
  opts: { overtime?: number; date?: string } = {},
): Salary {
  assertCan(user, "employees", "add");
  if (!/^\d{4}-\d{2}$/.test(month)) fail("Month must be YYYY-MM.");
  const employee = db.employees.find((e) => e.id === employeeId);
  if (!employee) fail("Employee not found.");
  if (db.salaries.some((s) => s.employee_id === employeeId && s.month === month))
    fail(`Salary for ${employee.name} (${month}) is already generated. Use regenerate.`, "salary_exists");
  const date = opts.date ?? monthEnd(month);
  assertPeriodOpen(db, date);
  const calc = computeSalary(db, employee, month, round2(opts.overtime ?? 0));
  const salary: Salary = {
    id: newId(),
    employee_id: employeeId,
    month,
    basic: employee.basic,
    allowances: employee.allowances,
    overtime: round2(opts.overtime ?? 0),
    absent_days: calc.absent_days,
    late_days: calc.late_days,
    deductions: calc.deductions,
    advance_recovery: calc.advance_recovery,
    net: calc.net,
    status: "generated",
    paid_date: null,
    paid_mode: null,
    bank_account_id: null,
    voucher_id: null,
  };
  db.salaries.push(salary);
  if (calc.gross > 0) {
    const lines = [dr(acctByCode(db, ACCT.SALARY_EXPENSE).id, calc.gross)];
    if (calc.advance_recovery > 0) lines.push(cr(acctByCode(db, ACCT.EMPLOYEE_ADVANCES).id, calc.advance_recovery));
    if (calc.net > 0) lines.push(cr(acctByCode(db, ACCT.SALARY_PAYABLE).id, calc.net));
    const voucher = postVoucher(db, user, {
      type: "journal",
      date,
      source_type: "salary_generate",
      source_id: salary.id,
      narration: `Salary ${month} — ${employee.name}`,
      lines,
    });
    salary.voucher_id = voucher.id;
  }
  // Apply advance recovery.
  let remaining = calc.advance_recovery;
  for (const adv of db.employee_advances.filter((a) => a.employee_id === employeeId && a.status === "open")) {
    if (remaining <= 0) break;
    const take = Math.min(round2(adv.amount - adv.recovered), remaining);
    adv.recovered = round2(adv.recovered + take);
    if (adv.recovered >= adv.amount) adv.status = "closed";
    remaining = round2(remaining - take);
  }
  audit(db, user, "create", "salary", salary.id, `Salary generated for ${employee.name} (${month}), net ${calc.net.toFixed(2)}`, undefined, salary);
  return salary;
}

export function regenerateSalary(db: Db, user: SessionUser, salaryId: string, opts: { overtime?: number } = {}): Salary {
  assertCan(user, "employees", "edit");
  const salary = db.salaries.find((s) => s.id === salaryId);
  if (!salary) fail("Salary not found.");
  if (salary.status === "paid") fail("A paid salary cannot be regenerated.");
  const employee = db.employees.find((e) => e.id === salary.employee_id);
  if (!employee) fail("Employee not found.");
  const reversalDate = reversalDateFor(monthEnd(salary.month));
  assertPeriodOpen(db, reversalDate);
  if (salary.voucher_id) {
    const v = db.vouchers.find((x) => x.id === salary.voucher_id);
    if (v && !v.reversed_by) reverseVoucher(db, user, v, reversalDate, `Regenerate salary ${salary.month}`);
  }
  // Restore advance recovery from the old generation.
  let restore = salary.advance_recovery;
  for (const adv of db.employee_advances.filter((a) => a.employee_id === salary.employee_id).slice().reverse()) {
    if (restore <= 0) break;
    const take = Math.min(adv.recovered, restore);
    adv.recovered = round2(adv.recovered - take);
    adv.status = "open";
    restore = round2(restore - take);
  }
  db.salaries = db.salaries.filter((s) => s.id !== salaryId);
  return generateSalary(db, user, salary.employee_id, salary.month, { overtime: opts.overtime ?? salary.overtime, date: reversalDate });
}

export function paySalary(
  db: Db,
  user: SessionUser,
  salaryId: string,
  mode: "cash" | "bank",
  bankAccountId?: string | null,
  date?: string,
): Salary {
  assertCan(user, "employees", "approve");
  const salary = db.salaries.find((s) => s.id === salaryId);
  if (!salary) fail("Salary not found.");
  if (salary.status === "paid") fail("This salary is already paid.");
  const payDate = date ?? nowISO().slice(0, 10);
  assertDate(payDate, "Payment date");
  assertPeriodOpen(db, payDate);
  assertFunds(db, mode, bankAccountId, salary.net, payDate);
  const employee = db.employees.find((e) => e.id === salary.employee_id);
  const voucher = postVoucher(db, user, {
    type: mode === "cash" ? "cash_payment" : "bank_payment",
    date: payDate,
    source_type: "salary_pay",
    source_id: salary.id,
    narration: `Salary paid ${salary.month} — ${employee?.name ?? ""}`,
    lines: [
      dr(acctByCode(db, ACCT.SALARY_PAYABLE).id, salary.net),
      cr(moneyAccountId(db, mode, bankAccountId), salary.net),
    ],
  });
  salary.status = "paid";
  salary.paid_date = payDate;
  salary.paid_mode = mode;
  salary.bank_account_id = bankAccountId ?? null;
  salary.voucher_id = voucher.id;
  audit(db, user, "update", "salary", salary.id, `Salary paid to ${employee?.name ?? ""} (${salary.net.toFixed(2)})`);
  return salary;
}

export function addAdvance(
  db: Db,
  user: SessionUser,
  input: { employee_id: string; date: string; amount: number; installment?: number; mode?: "cash" | "bank"; bank_account_id?: string | null; remarks?: string },
) {
  assertCan(user, "employees", "add");
  assertDate(input.date, "Advance date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Advance amount");
  const employee = db.employees.find((e) => e.id === input.employee_id);
  if (!employee) fail("Employee not found.");
  const amount = round2(input.amount);
  const mode = input.mode ?? "cash";
  assertFunds(db, mode, input.bank_account_id, amount, input.date);
  const advance: import("../types").EmployeeAdvance = {
    id: newId(),
    employee_id: employee.id,
    date: input.date,
    amount,
    installment: round2(input.installment ?? amount),
    recovered: 0,
    status: "open",
    remarks: input.remarks?.trim() || null,
  };
  db.employee_advances.push(advance);
  postVoucher(db, user, {
    type: mode === "cash" ? "cash_payment" : "bank_payment",
    date: input.date,
    source_type: "employee_advance",
    source_id: advance.id,
    narration: `Advance to ${employee.name}`,
    lines: [dr(acctByCode(db, ACCT.EMPLOYEE_ADVANCES).id, amount), cr(moneyAccountId(db, mode, input.bank_account_id), amount)],
  });
  audit(db, user, "create", "employee_advance", advance.id, `Advance ${amount.toFixed(2)} to ${employee.name}`, undefined, advance);
  return advance;
}

export function payCommission(
  db: Db,
  user: SessionUser,
  salesmanId: string,
  amount: number,
  mode: "cash" | "bank",
  bankAccountId?: string | null,
  date?: string,
): Voucher {
  assertCan(user, "salesmen", "approve");
  assertPositive(amount, "Commission amount");
  const salesman = db.salesmen.find((s) => s.id === salesmanId);
  if (!salesman) fail("Salesman not found.");
  const payDate = date ?? nowISO().slice(0, 10);
  assertDate(payDate, "Payment date");
  assertPeriodOpen(db, payDate);
  assertFunds(db, mode, bankAccountId, round2(amount), payDate);
  const voucher = postVoucher(db, user, {
    type: mode === "cash" ? "cash_payment" : "bank_payment",
    date: payDate,
    source_type: "commission",
    source_id: salesman.id,
    narration: `Commission paid to ${salesman.name}`,
    lines: [
      dr(acctByCode(db, ACCT.COMMISSION_EXPENSE).id, round2(amount)),
      cr(moneyAccountId(db, mode, bankAccountId), round2(amount)),
    ],
    salesman_id: salesman.id,
  });
  audit(db, user, "create", "commission", voucher.id, `Commission ${round2(amount).toFixed(2)} paid to ${salesman.name}`);
  return voucher;
}

export function addFollowUp(
  db: Db,
  user: SessionUser,
  input: { party_id: string; date: string; promise_date?: string | null; next_followup_date?: string | null; status: "pending" | "promised" | "partially_paid" | "disputed" | "paid"; remarks: string },
) {
  assertCan(user, "recovery", "add");
  assertDate(input.date, "Follow-up date");
  const party = getParty(db, input.party_id);
  if (!input.remarks?.trim()) fail("Follow-up remarks are required.");
  const followUp = {
    id: newId(),
    party_id: party.id,
    date: input.date,
    promise_date: input.promise_date ?? null,
    next_followup_date: input.next_followup_date ?? null,
    status: input.status,
    remarks: input.remarks.trim(),
    created_by: user.id,
  };
  db.follow_ups.push(followUp);
  audit(db, user, "create", "follow_up", followUp.id, `Follow-up added for ${party.name}`);
  return followUp;
}

// ---------------------------------------------------------------------------
// Settings, roles, users, periods, year-end, backup
// ---------------------------------------------------------------------------

export function updateSettings(db: Db, user: SessionUser, patch: Partial<Db["settings"]>): Db["settings"] {
  assertCan(user, "settings", "edit");
  const old = JSON.parse(JSON.stringify(db.settings)) as Db["settings"];
  db.settings = {
    ...db.settings,
    ...patch,
    radar: { ...db.settings.radar, ...(patch.radar ?? {}), toggles: { ...db.settings.radar.toggles, ...(patch.radar?.toggles ?? {}) } },
  };
  audit(db, user, "update", "settings", "settings", "Settings updated", old, db.settings);
  return db.settings;
}

export function upsertRole(
  db: Db,
  user: SessionUser,
  input: { id?: string; key?: string; name: string; perms: Db["roles"][number]["perms"] },
) {
  assertCan(user, "settings", "edit");
  if (input.id) {
    const role = db.roles.find((r) => r.id === input.id);
    if (!role) fail("Role not found.");
    const old = JSON.parse(JSON.stringify(role));
    role.name = input.name;
    role.perms = input.perms;
    audit(db, user, "update", "role", role.id, `Role ${role.name} updated`, old, role);
    return role;
  }
  fail("New roles cannot be created; edit an existing role.");
}

export function togglePeriodLock(db: Db, user: SessionUser, year: number, month: number, locked: boolean): void {
  assertCan(user, "settings", "edit");
  if (month < 1 || month > 12) fail("Month must be 1-12.");
  const existing = db.period_locks.find((p) => p.year === year && p.month === month);
  if (existing) existing.locked = locked;
  else db.period_locks.push({ year, month, locked });
  audit(db, user, "update", "period_lock", `${year}-${month}`, `Period ${month}-${year} ${locked ? "locked" : "unlocked"}`);
}

export function yearEndClosing(db: Db, user: SessionUser, fy: string): Voucher {
  assertCan(user, "ledger", "approve");
  const { from, to } = (() => {
    const y = Number(fy.slice(0, 4));
    const startMonth = db.settings.fy_start_month;
    const f = `${y}-${String(startMonth).padStart(2, "0")}-01`;
    const endYear = startMonth === 1 ? y : y + 1;
    const endMonth = startMonth === 1 ? 12 : startMonth - 1;
    const last = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
    return { from: f, to: `${endYear}-${String(endMonth).padStart(2, "0")}-${String(last).padStart(2, "0")}` };
  })();
  assertPeriodOpen(db, to);
  const posted = new Set(db.vouchers.filter((v) => v.status === "posted").map((v) => v.id));
  const lines: ReturnType<typeof dr>[] = [];
  let net = 0;
  for (const account of db.accounts.filter((a) => a.type === "income" || a.type === "expense")) {
    let signed = 0;
    for (const l of db.gl_lines)
      if (l.account_id === account.id && l.date >= from && l.date <= to && posted.has(l.voucher_id))
        signed += l.debit - l.credit;
    signed = round2(signed);
    if (signed === 0) continue;
    // Close: negate the FY balance into Retained Earnings.
    if (signed > 0) lines.push(cr(account.id, signed));
    else lines.push(dr(account.id, -signed));
    net = round2(net - signed);
  }
  if (!lines.length) fail(`No income or expense balances to close for FY ${fy}.`);
  if (net > 0) lines.push(cr(acctByCode(db, ACCT.RETAINED).id, net));
  else if (net < 0) lines.push(dr(acctByCode(db, ACCT.RETAINED).id, -net));
  const voucher = postVoucher(db, user, {
    type: "journal",
    date: to,
    source_type: "year_end_closing",
    source_id: fy,
    narration: `Year-end closing FY ${fy}`,
    lines,
  });
  // Lock every month of the FY.
  let y = Number(from.slice(0, 4));
  let m = Number(from.slice(5, 7));
  for (let i = 0; i < 12; i++) {
    const existing = db.period_locks.find((p) => p.year === y && p.month === m);
    if (existing) existing.locked = true;
    else db.period_locks.push({ year: y, month: m, locked: true });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  audit(db, user, "create", "year_end_closing", voucher.id, `Year-end closing for FY ${fy} posted (${voucher.number})`);
  return voucher;
}

export function backupExport(db: Db, user: SessionUser): string {
  assertCan(user, "settings", "export");
  const { sessions: _sessions, ...rest } = db;
  void _sessions;
  return JSON.stringify({ exported_at: nowISO(), version: 1, db: rest }, null, 2);
}

export function backupRestore(db: Db, user: SessionUser, json: string): void {
  assertCan(user, "settings", "edit");
  let parsed: { db?: Db };
  try {
    parsed = JSON.parse(json) as { db?: Db };
  } catch {
    fail("Backup file is not valid JSON.");
  }
  if (!parsed.db || !parsed.db.settings || !Array.isArray(parsed.db.products))
    fail("Backup file does not look like a Younis Melamine backup.");
  const sessions = db.sessions;
  const demoUsers = db.demo_users;
  Object.assign(db, parsed.db);
  ensureFlowTables(db);
  db.sessions = sessions;
  if (!db.demo_users?.length) db.demo_users = demoUsers;
  audit(db, user, "update", "backup", "restore", "Backup restored");
}

// Re-exported for store convenience.
export { partyPayable, partyReceivable, purchasePending, salePending, voucherCounterType };

// ---------------------------------------------------------------------------
// Edit/Delete everywhere (2026-12-24): every entry list gets Edit + Delete.
// Deletes of posted entries reverse their voucher (balances restored);
// master deletes are blocked while referenced, with a clear reason.
// ---------------------------------------------------------------------------

function referenced(db: Db, table: string, id: string): string | null {
  const has = (rows: Record<string, unknown>[], key: string) => rows.some((r) => r[key] === id);
  switch (table) {
    case "categories":
      if (has(db.products as never, "category_id")) return "products use this category";
      if (has(db.categories as never, "parent_id")) return "sub-categories use this category";
      return null;
    case "units":
      if (has(db.products as never, "base_unit_id") || has(db.product_units as never, "unit_id")) return "products use this unit";
      return null;
    case "parties":
      if (has(db.sale_invoices as never, "party_id") || has(db.purchase_invoices as never, "party_id") ||
          has(db.cheques as never, "party_id") || has(db.gl_lines as never, "party_id") ||
          has(db.follow_ups as never, "party_id")) return "invoices/ledger entries use this party — use Deactivate instead";
      return null;
    case "accounts":
      if (has(db.gl_lines as never, "account_id")) return "ledger entries use this account";
      if (has(db.bank_accounts as never, "gl_account_id")) return "a bank account uses this account";
      if (has(db.expenses as never, "head_account_id")) return "expenses use this head";
      return null;
    case "bank_accounts":
      if (has(db.expenses as never, "bank_account_id") || has(db.cheques as never, "deposit_bank_account_id") ||
          has(db.salaries as never, "bank_account_id")) return "entries use this bank account";
      return null;
    case "salesmen":
      if (has(db.sale_invoices as never, "salesman_id") || has(db.parties as never, "salesman_id") ||
          has(db.users as never, "salesman_id")) return "sales/parties use this salesman";
      return null;
    case "employees":
      if (has(db.salaries as never, "employee_id") || has(db.employee_advances as never, "employee_id") ||
          has(db.attendance as never, "employee_id")) return "salary/advance/attendance records use this employee";
      return null;
    default:
      return null;
  }
}

const MASTER_MODULE: Record<string, [string, string]> = {
  categories: ["inventory", "Category"], units: ["inventory", "Unit"],
  parties: ["parties", "Party"], accounts: ["ledger", "Account"],
  bank_accounts: ["cashbank", "Bank account"], salesmen: ["salesmen", "Salesman"],
  employees: ["employees", "Employee"], alerts: ["radar", "Alert"],
};

export function deleteMaster(db: Db, user: SessionUser, table: string, id: string): { id: string } {
  const meta = MASTER_MODULE[table];
  if (!meta) fail(`Delete is not available for ${table}.`);
  assertCan(user, meta[0] as never, "cancel");
  const rows = (db as unknown as Record<string, { id: string }[]>)[table];
  const row = rows?.find((r) => r.id === id);
  if (!row) fail(`${meta[1]} not found.`);
  if (table === "accounts" && (row as unknown as { is_system?: boolean }).is_system) fail("System accounts cannot be deleted.");
  if (table === "parties" && (row as unknown as Party).is_walkin) fail("The walk-in customer cannot be deleted.");
  const ref = referenced(db, table, id);
  if (ref) fail(`Cannot delete: ${ref}.`);
  if (table === "bank_accounts") {
    const bank = row as unknown as import("../types").BankAccount;
    const glUsed = db.gl_lines.some((l) => l.account_id === bank.gl_account_id);
    if (glUsed) fail("Cannot delete: ledger entries use this bank account.");
    db.accounts = db.accounts.filter((a) => a.id !== bank.gl_account_id);
  }
  (db as unknown as Record<string, { id: string }[]>)[table] = rows.filter((r) => r.id !== id);
  audit(db, user, "cancel", table, id, `${meta[1]} deleted`);
  return { id };
}

export function saveFollowUp(db: Db, user: SessionUser, input: Parameters<typeof addFollowUp>[2] & { id?: string }) {
  if (!input.id) return addFollowUp(db, user, input);
  assertCan(user, "recovery", "edit");
  const row = db.follow_ups.find((f) => f.id === input.id);
  if (!row) fail("Follow-up not found.");
  assertDate(input.date, "Follow-up date");
  if (!input.remarks?.trim()) fail("Follow-up remarks are required.");
  Object.assign(row, {
    date: input.date, promise_date: input.promise_date ?? null,
    next_followup_date: input.next_followup_date ?? null,
    status: input.status, remarks: input.remarks.trim(),
  });
  audit(db, user, "update", "follow_up", row.id, "Follow-up edited");
  return row;
}

export function deleteFollowUp(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "recovery", "cancel");
  if (!db.follow_ups.some((f) => f.id === id)) fail("Follow-up not found.");
  db.follow_ups = db.follow_ups.filter((f) => f.id !== id);
  audit(db, user, "cancel", "follow_up", id, "Follow-up deleted");
  return { id };
}

export function updateCheque(db: Db, user: SessionUser, id: string, input: Partial<ChequeInput>): Cheque {
  assertCan(user, "cheques", "edit");
  const cheque = db.cheques.find((c) => c.id === id);
  if (!cheque) fail("Cheque not found.");
  if (cheque.status !== "pending") fail("Only a pending cheque can be edited; cancel it instead.");
  if (input.amount !== undefined) { assertPositive(input.amount, "Cheque amount"); cheque.amount = round2(input.amount); }
  if (input.cheque_no) cheque.cheque_no = input.cheque_no;
  if (input.bank) cheque.bank = input.bank;
  if (input.branch !== undefined) cheque.branch = input.branch ?? null;
  if (input.cheque_date) { assertDate(input.cheque_date, "Cheque date"); cheque.cheque_date = input.cheque_date; }
  if (input.due_date) { assertDate(input.due_date, "Due date"); cheque.due_date = input.due_date; }
  if (input.remarks !== undefined) cheque.remarks = input.remarks?.trim() || null;
  audit(db, user, "update", "cheque", id, `Cheque ${cheque.cheque_no} edited`);
  return cheque;
}

export function deleteCheque(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "cheques", "cancel");
  const cheque = db.cheques.find((c) => c.id === id);
  if (!cheque) fail("Cheque not found.");
  if (cheque.status !== "pending") fail("Only a pending cheque can be deleted; cancel it instead.");
  db.payment_allocations = db.payment_allocations.filter((a) => a.cheque_id !== id);
  db.cheque_events = db.cheque_events.filter((e) => e.cheque_id !== id);
  db.cheques = db.cheques.filter((c) => c.id !== id);
  audit(db, user, "cancel", "cheque", id, `Cheque ${cheque.cheque_no} deleted`);
  return { id };
}

export function editExpense(db: Db, user: SessionUser, id: string, input: ExpenseInput): Expense {
  assertCan(user, "cashbank", "edit");
  const old = db.expenses.find((e) => e.id === id);
  if (!old) fail("Expense not found.");
  if (old.status === "cancelled") fail("A cancelled expense cannot be edited.");
  cancelExpense(db, user, id, "Edited");
  return addExpense(db, user, input);
}

export function deleteSalary(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "employees", "cancel");
  const salary = db.salaries.find((s) => s.id === id);
  if (!salary) fail("Salary not found.");
  if (salary.status === "paid") fail("A paid salary cannot be deleted.");
  const reversalDate = reversalDateFor(monthEnd(salary.month));
  assertPeriodOpen(db, reversalDate);
  if (salary.voucher_id) {
    const v = db.vouchers.find((x) => x.id === salary.voucher_id);
    if (v && !v.reversed_by) reverseVoucher(db, user, v, reversalDate, `Delete salary ${salary.month}`);
  }
  let restore = salary.advance_recovery;
  for (const adv of db.employee_advances.filter((a) => a.employee_id === salary.employee_id).slice().reverse()) {
    if (restore <= 0) break;
    const take = Math.min(adv.recovered, restore);
    adv.recovered = round2(adv.recovered - take);
    adv.status = "open";
    restore = round2(restore - take);
  }
  db.salaries = db.salaries.filter((s) => s.id !== id);
  audit(db, user, "cancel", "salary", id, `Salary ${salary.month} deleted`);
  return { id };
}

export function deleteAdvance(db: Db, user: SessionUser, id: string): { id: string } {
  assertCan(user, "employees", "cancel");
  const adv = db.employee_advances.find((a) => a.id === id);
  if (!adv) fail("Advance not found.");
  if (adv.recovered > 0) fail("This advance is partly recovered in salary; it cannot be deleted.");
  const voucher = db.vouchers.find((v) => v.source_type === "employee_advance" && v.source_id === id && v.status === "posted");
  if (voucher && !voucher.reversed_by) {
    const reversalDate = reversalDateFor(adv.date);
    assertPeriodOpen(db, reversalDate);
    reverseVoucher(db, user, voucher, reversalDate, "Delete employee advance");
  }
  db.employee_advances = db.employee_advances.filter((a) => a.id !== id);
  audit(db, user, "cancel", "employee_advance", id, "Advance deleted — cash/bank restored");
  return { id };
}

export function editAdvance(db: Db, user: SessionUser, id: string, input: Parameters<typeof addAdvance>[2]) {
  assertCan(user, "employees", "edit");
  deleteAdvance(db, user, id);
  return addAdvance(db, user, input);
}

export function deleteDayClosing(db: Db, user: SessionUser, date: string): { date: string } {
  assertCan(user, "cashbank", "cancel");
  if (!db.day_closings.some((d) => d.date === date)) fail("Day closing not found.");
  db.day_closings = db.day_closings.filter((d) => d.date !== date);
  audit(db, user, "cancel", "day_closing", date, `Day closing ${date} deleted`);
  return { date };
}

export function deleteRole(db: Db, user: SessionUser, id: string): { id: string } {
  if (user.role.key !== "admin") fail("Only Admin can delete roles.");
  const role = db.roles.find((r) => r.id === id);
  if (!role) fail("Role not found.");
  if (role.is_system) fail("System roles cannot be deleted.");
  if (db.users.some((u) => u.role_id === id)) fail("Users still have this role; change their role first.");
  db.roles = db.roles.filter((r) => r.id !== id);
  audit(db, user, "cancel", "role", id, `Role ${role.name} deleted`);
  return { id };
}

export function deleteUser(db: Db, user: SessionUser, id: string): { id: string } {
  if (user.role.key !== "admin") fail("Only Admin can delete users.");
  if (id === user.id) fail("You cannot delete your own user.");
  const profile = db.users.find((u) => u.id === id);
  if (!profile) fail("User not found.");
  profile.active = false;
  const demo = db.demo_users.find((u) => u.id === id);
  if (demo) demo.active = false;
  db.sessions = db.sessions.filter((s) => s.user_id !== id);
  audit(db, user, "cancel", "user", id, `User ${profile.email} deactivated`);
  return { id };
}

export function editChatMessage(db: Db, user: SessionUser, id: string, text: string): { id: string } {
  const msg = db.chat_messages.find((m) => m.id === id && m.user_id === user.id && m.role === "user");
  if (!msg) fail("Message not found.");
  if (!text?.trim()) fail("Message text is required.");
  msg.text = text.trim();
  return { id };
}

export function deleteChatMessage(db: Db, user: SessionUser, id: string): { id: string } {
  const msg = db.chat_messages.find((m) => m.id === id && m.user_id === user.id);
  if (!msg) fail("Message not found.");
  db.chat_messages = db.chat_messages.filter((m) => m.id !== id);
  return { id };
}

const CASH_ENTRY_SOURCES = ["receipt", "payment", "transfer", "manual", "expense", "employee_advance", "commission"];

export function deleteCashEntry(db: Db, user: SessionUser, voucherId: string, reason: string): Voucher {
  assertCan(user, "cashbank", "cancel");
  const voucher = db.vouchers.find((v) => v.id === voucherId);
  if (!voucher) fail("Entry not found.");
  if (voucher.status === "cancelled" || voucher.reversed_by) fail("This entry is already deleted.");
  if (!CASH_ENTRY_SOURCES.includes(voucher.source_type))
    fail("This entry belongs to another module; delete it from there so stock/ledger reverse correctly.");
  if (voucher.source_type === "expense") {
    const expense = db.expenses.find((e) => e.id === voucher.source_id);
    if (expense && expense.status !== "cancelled") cancelExpense(db, user, expense.id, reason || "Deleted");
    return voucher;
  }
  if (voucher.source_type === "employee_advance") {
    deleteAdvance(db, user, voucher.source_id);
    return voucher;
  }
  const reversalDate = reversalDateFor(voucher.date);
  assertPeriodOpen(db, reversalDate);
  // Original stays posted + reversal posted = net zero (ledger convention);
  // marking cancelled would double-count the reversal in balances.
  if (!voucher.reversed_by) reverseVoucher(db, user, voucher, reversalDate, `Delete entry: ${reason || "Deleted by user"}`);
  db.payment_allocations = db.payment_allocations.filter((a) => a.voucher_id !== voucherId);
  audit(db, user, "cancel", "voucher", voucherId, `Entry ${voucher.number} deleted — effects reversed`);
  return voucher;
}

export function editCashEntry(
  db: Db, user: SessionUser, voucherId: string,
  input: { amount: number; date: string; narration?: string },
): Voucher {
  assertCan(user, "cashbank", "edit");
  assertDate(input.date, "Entry date");
  assertPeriodOpen(db, input.date);
  assertPositive(input.amount, "Amount");
  const old = db.vouchers.find((v) => v.id === voucherId);
  if (!old) fail("Entry not found.");
  if (old.status === "cancelled" || old.reversed_by) fail("A deleted entry cannot be edited.");
  if (!CASH_ENTRY_SOURCES.includes(old.source_type))
    fail("This entry belongs to another module; edit it from there so stock/ledger reverse correctly.");
  const oldLines = db.gl_lines.filter((l) => l.voucher_id === voucherId);
  if (oldLines.length !== 2) fail("Use the Ledger journal editor for multi-line vouchers.");
  const amount = round2(input.amount);
  const lines = oldLines.map((l) => ({
    account_id: l.account_id, party_id: l.party_id ?? null,
    debit: l.debit > 0 ? amount : 0, credit: l.credit > 0 ? amount : 0,
    narration: input.narration?.trim() || l.narration,
  }));
  const allocations = db.payment_allocations.filter((a) => a.voucher_id === voucherId);
  deleteCashEntry(db, user, voucherId, "Edited");
  const voucher = postVoucher(db, user, {
    type: old.type, date: input.date, source_type: old.source_type,
    source_id: old.source_id, narration: input.narration?.trim() || old.narration,
    lines, salesman_id: old.salesman_id ?? null,
  });
  // Re-apply allocations capped at the new amount.
  let remaining = amount;
  for (const a of allocations) {
    if (remaining <= 0) break;
    const take = Math.min(a.amount, remaining);
    db.payment_allocations.push({ ...a, id: newId(), voucher_id: voucher.id, amount: round2(take) });
    remaining = round2(remaining - take);
  }
  if (old.source_type === "expense") {
    const expense = db.expenses.find((e) => e.id === old.source_id);
    if (expense) { expense.status = "posted"; expense.cancel_reason = null; expense.voucher_id = voucher.id; expense.amount = amount; expense.date = input.date; }
  }
  audit(db, user, "update", "voucher", voucher.id, `Entry edited: ${old.number} → ${voucher.number} (${amount.toFixed(2)})`);
  return voucher;
}

export function deleteStockEntry(db: Db, user: SessionUser, docId: string): { id: string } {
  assertCan(user, "stock", "cancel");
  const movements = db.stock_movements.filter(
    (m) => m.doc_id === docId && (m.doc_type === "opening" || m.doc_type === "adjustment"),
  );
  if (!movements.length) fail("Stock entry not found.");
  if (db.stock_movements.some((m) => m.doc_id === docId && m.doc_type === "reversal"))
    fail("This stock entry is already deleted.");
  const docDate = movements[0].date;
  const reversalDate = reversalDateFor(docDate);
  assertPeriodOpen(db, reversalDate);
  for (const m of movements) {
    addMovement(db, user, {
      product_id: m.product_id, date: reversalDate, doc_type: "reversal",
      doc_id: docId, doc_number: m.doc_number,
      qty_in: m.qty_out, qty_out: m.qty_in,
      unit_cost: m.unit_cost, reason: "Delete stock entry",
      flow_id: m.flow_id ?? null, batch_id: m.batch_id ?? null,
    } as never);
  }
  const voucher = db.vouchers.find(
    (v) => (v.id === docId || v.source_id === docId) &&
      (v.source_type === "opening_stock" || v.source_type === "adjustment") && !v.reversed_by,
  );
  if (voucher) reverseVoucher(db, user, voucher, reversalDate, "Delete stock entry");
  for (const pid of new Set(movements.map((m) => m.product_id))) replayAndSync(db, user, pid, reversalDate);
  audit(db, user, "cancel", "stock_entry", docId, "Stock entry deleted — stock and ledger reversed");
  return { id: docId };
}
