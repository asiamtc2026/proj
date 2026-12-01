// GL core: voucher posting, balances, allocations, audit, and the
// COGS-adjustment sync that keeps GL Inventory == replayed stock value
// after back-dated entries or cancellations (ARCHITECTURE.md §3-§4).

import type {
  Account,
  Db,
  GlLine,
  SessionUser,
  StockMovement,
  Voucher,
  VoucherType,
} from "../types";
import { assertPeriodOpen, fail, newId, nextNumber, nowISO, round2 } from "./money";
import { nextSeq, replayProduct } from "./stock";

// Stable account codes (ARCHITECTURE.md §3).
export const ACCT = {
  CASH: "1001",
  BANK_GROUP: "1002",
  AR: "1010",
  INVENTORY: "1020",
  CHEQUES_RECEIVABLE: "1030",
  EMPLOYEE_ADVANCES: "1031",
  GST_INPUT: "1026",
  AP: "2001",
  CHEQUES_PAYABLE: "2010",
  SALARY_PAYABLE: "2020",
  GST_PAYABLE: "2021",
  CAPITAL: "3001",
  RETAINED: "3002",
  SALES: "4001",
  SALES_RETURNS: "4002",
  DISCOUNTS_ALLOWED: "4003",
  BOUNCE_INCOME: "4004",
  OTHER_INCOME: "4005",
  DISCOUNTS_RECEIVED: "4006",
  FREIGHT_INCOME: "4007",
  STOCK_GAIN: "4008",
  COGS: "5001",
  SALARY_EXPENSE: "5107",
  BOUNCE_EXPENSE: "5108",
  FREIGHT_INWARD: "5109",
  COMMISSION_EXPENSE: "5110",
  STOCK_LOSS: "5111",
} as const;

export function acctByCode(db: Db, code: string): Account {
  const a = db.accounts.find((x) => x.code === code);
  if (!a) fail(`Account ${code} is missing from the chart of accounts.`);
  return a;
}

export function acctById(db: Db, id: string): Account {
  const a = db.accounts.find((x) => x.id === id);
  if (!a) fail(`Account ${id} not found.`);
  return a;
}

export interface VoucherLineInput {
  account_id: string;
  party_id?: string | null;
  debit: number;
  credit: number;
  narration?: string | null;
}

export function dr(
  account_id: string,
  amount: number,
  party_id: string | null = null,
): VoucherLineInput {
  return { account_id, party_id, debit: round2(amount), credit: 0 };
}

export function cr(
  account_id: string,
  amount: number,
  party_id: string | null = null,
): VoucherLineInput {
  return { account_id, party_id, debit: 0, credit: round2(amount) };
}

/** Counter type used to number a voucher of the given type. */
export function voucherCounterType(type: VoucherType): string {
  switch (type) {
    case "cash_receipt":
      return "CRV";
    case "bank_receipt":
      return "BRV";
    case "cash_payment":
      return "CPV";
    case "bank_payment":
      return "BPV";
    default:
      return "JV";
  }
}

/**
 * Post a balanced voucher. Zero lines are dropped; the voucher is rejected
 * unless sum(debit) = sum(credit) > 0. Pass `number` to use a document
 * number (SI/PI/SR/PR/ADJ), otherwise one is minted by voucher type.
 */
export function postVoucher(
  db: Db,
  user: SessionUser,
  opts: {
    type: VoucherType;
    date: string;
    source_type: string;
    source_id: string;
    narration?: string | null;
    lines: VoucherLineInput[];
    number?: string;
    salesman_id?: string | null;
  },
): Voucher {
  assertPeriodOpen(db, opts.date);
  const lines = opts.lines
    .map((l) => ({
      account_id: l.account_id,
      party_id: l.party_id ?? null,
      debit: round2(l.debit),
      credit: round2(l.credit),
      narration: l.narration ?? null,
    }))
    .filter((l) => l.debit !== 0 || l.credit !== 0);
  const totalDr = round2(lines.reduce((s, l) => s + l.debit, 0));
  const totalCr = round2(lines.reduce((s, l) => s + l.credit, 0));
  if (totalDr <= 0 || totalDr !== totalCr) {
    fail(
      `Voucher is not balanced (Debit ${totalDr.toFixed(2)} vs Credit ${totalCr.toFixed(2)}).`,
      "unbalanced",
    );
  }
  for (const l of lines) {
    const account = acctById(db, l.account_id);
    if (
      (account.code === ACCT.AR || account.code === ACCT.AP) &&
      !l.party_id
    ) {
      fail(`A party is required on ${account.name} lines.`);
    }
    if (l.debit < 0 || l.credit < 0) fail("Voucher lines cannot be negative.");
    if (l.debit > 0 && l.credit > 0)
      fail("A voucher line cannot have both debit and credit.");
  }
  const voucher: Voucher = {
    id: newId(),
    seq: db.vouchers.reduce((m, v) => Math.max(m, v.seq ?? 0), 0) + 1,
    number: opts.number ?? nextNumber(db, voucherCounterType(opts.type), opts.date),
    type: opts.type,
    date: opts.date,
    status: "posted",
    source_type: opts.source_type,
    source_id: opts.source_id,
    narration: opts.narration ?? null,
    created_by: user.id,
    reversed_by: null,
    salesman_id: opts.salesman_id ?? null,
  };
  db.vouchers.push(voucher);
  let lineSeq = db.gl_lines.reduce((m, l) => Math.max(m, l.seq ?? 0), 0);
  for (const l of lines) {
    const gl: GlLine = {
      id: newId(),
      seq: ++lineSeq,
      voucher_id: voucher.id,
      date: opts.date,
      account_id: l.account_id,
      party_id: l.party_id,
      debit: l.debit,
      credit: l.credit,
      narration: l.narration,
      cleared: false,
    };
    db.gl_lines.push(gl);
  }
  return voucher;
}

/** Create the reversing voucher for an existing voucher (lines negated). */
export function reverseVoucher(
  db: Db,
  user: SessionUser,
  original: Voucher,
  date: string,
  narration: string,
): Voucher {
  if (original.reversed_by) fail(`Voucher ${original.number} is already reversed.`);
  const lines = db.gl_lines
    .filter((l) => l.voucher_id === original.id)
    .map((l) => ({
      account_id: l.account_id,
      party_id: l.party_id,
      debit: l.credit,
      credit: l.debit,
      narration: l.narration,
    }));
  const reversal = postVoucher(db, user, {
    type: original.type,
    date,
    source_type: "reversal",
    source_id: original.source_id,
    narration,
    lines,
    salesman_id: original.salesman_id,
  });
  original.reversed_by = reversal.id;
  return reversal;
}

// ---------------------------------------------------------------------------
// Balances (cumulative from epoch; optional as-of date)
// ---------------------------------------------------------------------------

function linesUpTo(db: Db, asOf?: string): GlLine[] {
  const posted = new Set(
    db.vouchers.filter((v) => v.status === "posted").map((v) => v.id),
  );
  return db.gl_lines.filter(
    (l) => posted.has(l.voucher_id) && (!asOf || l.date <= asOf),
  );
}

/** Signed balance: debit-positive for assets/expenses, credit-positive else. */
export function accountBalance(db: Db, accountId: string, asOf?: string): number {
  const account = acctById(db, accountId);
  let signed = 0;
  for (const l of linesUpTo(db, asOf)) {
    if (l.account_id === accountId) signed += l.debit - l.credit;
  }
  signed = round2(signed);
  return account.type === "asset" || account.type === "expense"
    ? signed
    : round2(-signed);
}

/** Raw debit-minus-credit sum for an account (trial-balance sign). */
export function accountSigned(db: Db, accountId: string, asOf?: string): number {
  let signed = 0;
  for (const l of linesUpTo(db, asOf)) {
    if (l.account_id === accountId) signed += l.debit - l.credit;
  }
  return round2(signed);
}

/** Receivable balance for a party (AR debit-positive; negative = advance). */
export function partyReceivable(db: Db, partyId: string, asOf?: string): number {
  const ar = acctByCode(db, ACCT.AR);
  let bal = 0;
  for (const l of linesUpTo(db, asOf)) {
    if (l.account_id === ar.id && l.party_id === partyId)
      bal += l.debit - l.credit;
  }
  return round2(bal);
}

/** Payable balance for a party (AP credit-positive; negative = advance). */
export function partyPayable(db: Db, partyId: string, asOf?: string): number {
  const ap = acctByCode(db, ACCT.AP);
  let bal = 0;
  for (const l of linesUpTo(db, asOf)) {
    if (l.account_id === ap.id && l.party_id === partyId)
      bal += l.credit - l.debit;
  }
  return round2(bal);
}

export function cashBalance(db: Db, asOf?: string): number {
  return accountBalance(db, acctByCode(db, ACCT.CASH).id, asOf);
}

export function bankBalance(db: Db, bankAccountId: string, asOf?: string): number {
  const bank = db.bank_accounts.find((b) => b.id === bankAccountId);
  if (!bank) fail("Bank account not found.");
  return accountBalance(db, bank.gl_account_id, asOf);
}

export function bankGlId(db: Db, bankAccountId: string): string {
  const bank = db.bank_accounts.find((b) => b.id === bankAccountId);
  if (!bank) fail("Bank account not found.");
  return bank.gl_account_id;
}

/** Reject a cash/bank payment that would overdraw (unless allowed). */
export function assertFunds(
  db: Db,
  mode: "cash" | "bank",
  bankAccountId: string | null | undefined,
  amount: number,
  date: string,
): void {
  if (db.settings.allow_overdraw) return;
  const balance =
    mode === "cash"
      ? cashBalance(db, date)
      : bankBalance(db, bankAccountId ?? "", date);
  if (round2(amount) > round2(balance)) {
    fail(
      `Insufficient ${mode === "cash" ? "cash" : "bank"} balance: available ${balance.toFixed(2)}, payment ${round2(amount).toFixed(2)}.`,
      "overdraw",
    );
  }
}

// ---------------------------------------------------------------------------
// Invoice pending + allocations
// ---------------------------------------------------------------------------

export function saleReturnedTotal(db: Db, invoiceId: string): number {
  return round2(
    db.sale_returns
      .filter((r) => r.invoice_id === invoiceId && r.status === "posted")
      .reduce((s, r) => s + r.total, 0),
  );
}

export function purchaseReturnedTotal(db: Db, invoiceId: string): number {
  return round2(
    db.purchase_returns
      .filter((r) => r.invoice_id === invoiceId && r.status === "posted")
      .reduce((s, r) => s + r.total, 0),
  );
}

export function activeAllocations(
  db: Db,
  invoiceType: "sale" | "purchase",
  invoiceId: string,
): number {
  return round2(
    db.payment_allocations
      .filter(
        (a) =>
          a.invoice_type === invoiceType &&
          a.invoice_id === invoiceId &&
          a.status === "active",
      )
      .reduce((s, a) => s + a.amount, 0),
  );
}

/** Pending on a sale invoice (never negative; excess is party advance). */
export function salePending(db: Db, invoiceId: string): number {
  const inv = db.sale_invoices.find((i) => i.id === invoiceId);
  if (!inv || inv.status !== "posted") return 0;
  const pending =
    inv.grand_total -
    activeAllocations(db, "sale", invoiceId) -
    saleReturnedTotal(db, invoiceId);
  return Math.max(0, round2(pending));
}

export function purchasePending(db: Db, invoiceId: string): number {
  const inv = db.purchase_invoices.find((i) => i.id === invoiceId);
  if (!inv || inv.status !== "posted") return 0;
  const pending =
    inv.grand_total -
    activeAllocations(db, "purchase", invoiceId) -
    purchaseReturnedTotal(db, invoiceId);
  return Math.max(0, round2(pending));
}

/** Allocate a receipt/payment amount across invoices (oldest first default). */
export function allocateOldestFirst(
  db: Db,
  invoiceType: "sale" | "purchase",
  partyId: string,
  amount: number,
): { invoice_id: string; amount: number }[] {
  const invoices =
    invoiceType === "sale"
      ? db.sale_invoices
          .filter((i) => i.party_id === partyId && i.status === "posted")
          .slice()
          .sort((a, b) => (a.date === b.date ? (a.number < b.number ? -1 : 1) : a.date < b.date ? -1 : 1))
      : db.purchase_invoices
          .filter((i) => i.party_id === partyId && i.status === "posted")
          .slice()
          .sort((a, b) => (a.date === b.date ? (a.number < b.number ? -1 : 1) : a.date < b.date ? -1 : 1));
  const result: { invoice_id: string; amount: number }[] = [];
  let remaining = round2(amount);
  for (const inv of invoices) {
    if (remaining <= 0) break;
    const pending =
      invoiceType === "sale"
        ? salePending(db, inv.id)
        : purchasePending(db, inv.id);
    if (pending <= 0) continue;
    const take = Math.min(pending, remaining);
    result.push({ invoice_id: inv.id, amount: round2(take) });
    remaining = round2(remaining - take);
  }
  return result;
}

export function validateAllocations(
  db: Db,
  invoiceType: "sale" | "purchase",
  partyId: string,
  allocations: { invoice_id: string; amount: number }[],
  totalAmount: number,
): void {
  let sum = 0;
  for (const a of allocations) {
    if (!(a.amount > 0)) fail("Allocation amount must be more than zero.");
    const inv =
      invoiceType === "sale"
        ? db.sale_invoices.find((i) => i.id === a.invoice_id)
        : db.purchase_invoices.find((i) => i.id === a.invoice_id);
    if (!inv || inv.status !== "posted") fail("Allocation invoice not found.");
    if (inv.party_id !== partyId)
      fail(`Invoice ${inv.number} does not belong to this party.`);
    const pending =
      invoiceType === "sale"
        ? salePending(db, a.invoice_id)
        : purchasePending(db, a.invoice_id);
    if (round2(a.amount) > pending) {
      fail(
        `Allocation ${round2(a.amount).toFixed(2)} exceeds pending ${pending.toFixed(2)} on invoice ${inv.number}.`,
        "allocation_exceeds",
      );
    }
    sum += a.amount;
  }
  if (round2(sum) > round2(totalAmount))
    fail("Allocations exceed the payment amount.", "allocation_exceeds");
}

export function addAllocations(
  db: Db,
  opts: {
    voucher_id?: string | null;
    cheque_id?: string | null;
    invoice_type: "sale" | "purchase";
    allocations: { invoice_id: string; amount: number }[];
    status: "active" | "pending_cheque";
  },
): void {
  for (const a of opts.allocations) {
    db.payment_allocations.push({
      id: newId(),
      voucher_id: opts.voucher_id ?? null,
      cheque_id: opts.cheque_id ?? null,
      invoice_type: opts.invoice_type,
      invoice_id: a.invoice_id,
      amount: round2(a.amount),
      status: opts.status,
    });
  }
}

// ---------------------------------------------------------------------------
// Stock movements + COGS GL sync
// ---------------------------------------------------------------------------

export function addMovement(
  db: Db,
  user: SessionUser,
  m: Omit<StockMovement, "id" | "seq" | "cogs" | "gl_value" | "avg_cost_after" | "created_by"> &
    Partial<Pick<StockMovement, "cogs" | "gl_value">>,
): StockMovement {
  const movement: StockMovement = {
    id: newId(),
    seq: nextSeq(db),
    cogs: m.cogs ?? 0,
    gl_value: m.gl_value ?? 0,
    avg_cost_after: 0,
    created_by: user.id,
    ...m,
  };
  db.stock_movements.push(movement);
  return movement;
}

/**
 * After replaying a product, post COGS adjustment vouchers for every OUT
 * movement whose replayed value differs from what the GL already holds
 * (gl_value), and refresh linked sale/return line cogs. Movements of the
 * document currently being posted must have gl_value preset to their
 * replayed cogs by the caller so they are skipped here.
 */
export function syncCogsAdjustments(
  db: Db,
  user: SessionUser,
  productId: string,
  date: string,
): void {
  const movements = db.stock_movements.filter(
    (m) => m.product_id === productId && m.qty_out > 0,
  );
  let cogsDelta = 0;
  let lossDelta = 0;
  for (const m of movements) {
    const delta = round2(m.cogs - m.gl_value);
    if (delta === 0) continue;
    if (m.doc_type === "adjustment") lossDelta = round2(lossDelta + delta);
    else cogsDelta = round2(cogsDelta + delta);
    m.gl_value = m.cogs;
  }
  // Refresh sale line cogs from their movements (creation-order matching:
  // movements were created in line order for each invoice).
  const saleInvoiceIds = [
    ...new Set(movements.filter((m) => m.doc_type === "sale").map((m) => m.doc_id)),
  ];
  for (const invoiceId of saleInvoiceIds) {
    const lines = db.sale_lines.filter(
      (l) => l.invoice_id === invoiceId && l.product_id === productId,
    );
    const docMovements = movements
      .filter((m) => m.doc_type === "sale" && m.doc_id === invoiceId)
      .sort((a, b) => a.seq - b.seq);
    lines.forEach((line, i) => {
      if (docMovements[i]) line.cogs = docMovements[i].cogs;
    });
  }
  const inv = acctByCode(db, ACCT.INVENTORY).id;
  const lines = [];
  if (cogsDelta > 0) {
    lines.push(dr(acctByCode(db, ACCT.COGS).id, cogsDelta));
    lines.push(cr(inv, cogsDelta));
  } else if (cogsDelta < 0) {
    lines.push(dr(inv, -cogsDelta));
    lines.push(cr(acctByCode(db, ACCT.COGS).id, -cogsDelta));
  }
  if (lossDelta > 0) {
    lines.push(dr(acctByCode(db, ACCT.STOCK_LOSS).id, lossDelta));
    lines.push(cr(inv, lossDelta));
  } else if (lossDelta < 0) {
    lines.push(dr(inv, -lossDelta));
    lines.push(cr(acctByCode(db, ACCT.STOCK_LOSS).id, -lossDelta));
  }
  if (lines.length > 0) {
    postVoucher(db, user, {
      type: "journal",
      date,
      source_type: "cogs_adjustment",
      source_id: productId,
      narration: "Weighted-average COGS adjustment",
      lines,
    });
  }
}

/** Replay + negative-stock guard + COGS sync for one product. */
export function replayAndSync(
  db: Db,
  user: SessionUser,
  productId: string,
  date: string,
): void {
  const state = replayProduct(db, productId);
  if (!db.settings.allow_negative_stock && state.min_qty < 0) {
    const product = db.products.find((p) => p.id === productId);
    fail(
      `Insufficient stock for ${product?.name ?? productId}: stock would go negative.`,
      "negative_stock",
    );
  }
  syncCogsAdjustments(db, user, productId, date);
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

export function audit(
  db: Db,
  user: SessionUser,
  action: string,
  entity: string,
  entityId: string,
  summary: string,
  oldValues?: unknown,
  newValues?: unknown,
): void {
  db.audit_log.push({
    id: newId(),
    user_id: user.id,
    user_email: user.email,
    action,
    entity,
    entity_id: entityId,
    summary,
    old_values: oldValues === undefined ? null : JSON.stringify(oldValues),
    new_values: newValues === undefined ? null : JSON.stringify(newValues),
    created_at: nowISO(),
  });
}
