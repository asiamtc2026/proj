// Report computations over a Db snapshot (ARCHITECTURE.md §7).
// All figures derive from GL lines + documents; nothing is stored twice.

import type {
  Account,
  AgingRow,
  Db,
  GlLine,
  LedgerLineView,
  SessionUser,
} from "../types";
import { addDays, daysBetween, todayPKT } from "../format";
import { canSeeCost, canSeeProfit, isSalesmanRestricted } from "../permissions";
import { fyLabel, fyRange, round2 } from "./money";
import { replayProduct, stockState } from "./stock";
import {
  ACCT,
  accountBalance,
  accountSigned,
  acctByCode,
  acctById,
  cashBalance,
  partyPayable,
  partyReceivable,
  purchasePending,
  salePending,
  saleReturnedTotal,
  purchaseReturnedTotal,
} from "./ledger";

export interface DateRange {
  from?: string;
  to?: string;
}

function inRange(date: string, range: DateRange): boolean {
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

function postedVoucherIds(db: Db): Set<string> {
  return new Set(db.vouchers.filter((v) => v.status === "posted").map((v) => v.id));
}

function glInRange(db: Db, range: DateRange): GlLine[] {
  const posted = postedVoucherIds(db);
  return db.gl_lines.filter((l) => posted.has(l.voucher_id) && inRange(l.date, range));
}

/** Sum of (credit - debit) for an account in a range: income-positive. */
function accountPeriodCredit(db: Db, code: string, range: DateRange): number {
  const account = acctByCode(db, code);
  let sum = 0;
  for (const l of glInRange(db, range))
    if (l.account_id === account.id) sum += l.credit - l.debit;
  return round2(sum);
}

/** Sum of (debit - credit) for an account in a range: expense-positive. */
function accountPeriodDebit(db: Db, code: string, range: DateRange): number {
  return round2(-accountPeriodCredit(db, code, range));
}

// ---------------------------------------------------------------------------
// Ledgers
// ---------------------------------------------------------------------------

function toLedgerView(
  db: Db,
  lines: GlLine[],
  openingBalance: number,
  sign: 1 | -1,
): LedgerLineView[] {
  // Same-date order must follow posting order (voucher seq, then line seq),
  // never the random UUID — otherwise running balances jump around mid-day.
  const voucherSeq = new Map(db.vouchers.map((v, i) => [v.id, v.seq ?? i + 1]));
  const lineSeq = new Map(db.gl_lines.map((l, i) => [l.id, l.seq ?? i + 1]));
  const sorted = lines.slice().sort((a, b) =>
    a.date !== b.date
      ? a.date < b.date ? -1 : 1
      : (voucherSeq.get(a.voucher_id) ?? 0) - (voucherSeq.get(b.voucher_id) ?? 0) ||
        (lineSeq.get(a.id) ?? 0) - (lineSeq.get(b.id) ?? 0),
  );
  let running = openingBalance;
  return sorted.map((l) => {
    running = round2(running + sign * (l.debit - l.credit));
    const voucher = db.vouchers.find((v) => v.id === l.voucher_id);
    const account = acctById(db, l.account_id);
    const party = l.party_id ? db.parties.find((p) => p.id === l.party_id) : null;
    // Contra side of the voucher (the account the money came from / went to),
    // plus cheque/reference details when the voucher came from a cheque.
    const contraLine = db.gl_lines.find((x) => x.voucher_id === l.voucher_id && x.id !== l.id);
    const contra = contraLine ? acctById(db, contraLine.account_id) : null;
    const cheque =
      voucher?.source_type === "cheque_clear"
        ? db.cheques.find((c) => c.id === voucher.source_id)
        : undefined;
    return {
      id: l.id,
      date: l.date,
      voucher_id: l.voucher_id,
      voucher_number: voucher?.number ?? "",
      voucher_type: voucher?.type ?? "",
      account_id: l.account_id,
      account_code: account.code,
      account_name: account.name,
      party_id: l.party_id,
      party_name: party?.name ?? null,
      debit: l.debit,
      credit: l.credit,
      narration: l.narration ?? voucher?.narration ?? null,
      cleared: l.cleared,
      running_balance: running,
      contra_code: contra?.code ?? "",
      contra_name: contra?.name ?? "",
      cheque_no: cheque?.cheque_no ?? null,
      cheque_date: cheque?.cheque_date ?? null,
      reference_no: cheque?.serial ?? null,
      source_type: voucher?.source_type ?? "",
      source_id: voucher?.source_id ?? "",
    };
  });
}

export function accountLedger(db: Db, accountId: string, range: DateRange) {
  const account = acctById(db, accountId);
  const posted = postedVoucherIds(db);
  const all = db.gl_lines.filter((l) => l.account_id === accountId && posted.has(l.voucher_id));
  const sign = account.type === "asset" || account.type === "expense" ? 1 : -1;
  const opening = round2(
    all.filter((l) => range.from && l.date < range.from).reduce((s, l) => s + sign * (l.debit - l.credit), 0),
  );
  const lines = toLedgerView(db, all.filter((l) => inRange(l.date, range)), opening, sign as 1 | -1);
  const closing = lines.length ? lines[lines.length - 1].running_balance : opening;
  return { account, opening_balance: opening, lines, rows: lines, closing_balance: closing };
}

export function partyLedger(db: Db, partyId: string, range: DateRange) {
  const party = db.parties.find((p) => p.id === partyId);
  if (!party) throw new Error("Party not found.");
  const ar = acctByCode(db, ACCT.AR);
  const ap = acctByCode(db, ACCT.AP);
  const posted = postedVoucherIds(db);
  const all = db.gl_lines.filter(
    (l) => l.party_id === partyId && (l.account_id === ar.id || l.account_id === ap.id) && posted.has(l.voucher_id),
  );
  // Running balance is net receivable (debit-positive across AR + AP).
  const opening = round2(
    all.filter((l) => range.from && l.date < range.from).reduce((s, l) => s + (l.debit - l.credit), 0),
  );
  const lines = toLedgerView(db, all.filter((l) => inRange(l.date, range)), opening, 1);
  const closing = lines.length ? lines[lines.length - 1].running_balance : opening;
  return { party, opening_balance: opening, lines, rows: lines, closing_balance: closing };
}

export function yearlyLedger(db: Db, target: { account_id?: string; party_id?: string }, fy: string) {
  const range = fyRange(fy, db.settings.fy_start_month);
  const base = target.account_id
    ? accountLedger(db, target.account_id, range)
    : partyLedger(db, target.party_id ?? "", range);
  const months: { month: string; debit: number; credit: number; closing_balance: number }[] = [];
  let y = Number(range.from.slice(0, 4));
  let m = Number(range.from.slice(5, 7));
  let running = base.opening_balance;
  const sign = target.account_id
    ? acctById(db, target.account_id).type === "asset" || acctById(db, target.account_id).type === "expense"
      ? 1
      : -1
    : 1;
  for (let i = 0; i < 12; i++) {
    const key = `${y}-${String(m).padStart(2, "0")}`;
    const monthLines = base.lines.filter((l) => l.date.startsWith(key));
    const debit = round2(monthLines.reduce((s, l) => s + l.debit, 0));
    const credit = round2(monthLines.reduce((s, l) => s + l.credit, 0));
    running = round2(running + sign * (debit - credit));
    months.push({ month: key, debit, credit, closing_balance: running });
    m += 1;
    if (m > 12) {
      m = 1;
      y += 1;
    }
  }
  return { ...base, fy, months };
}

// ---------------------------------------------------------------------------
// Trial balance, P&L, balance sheet
// ---------------------------------------------------------------------------

export interface TrialBalanceRow {
  account: Account;
  account_id: string;
  code: string;
  name: string;
  type: Account["type"];
  opening_debit: number;
  opening_credit: number;
  period_debit: number;
  period_credit: number;
  debit: number;
  credit: number;
}

export function trialBalance(db: Db, range: DateRange) {
  const rows: TrialBalanceRow[] = [];
  let totalDebit = 0;
  let totalCredit = 0;
  for (const account of db.accounts.filter((a) => a.active)) {
    const closing = accountSigned(db, account.id, range.to);
    const opening = range.from ? accountSigned(db, account.id, addDays(range.from, -1)) : 0;
    const period = round2(closing - opening);
    if (closing === 0 && period === 0) continue;
    const row: TrialBalanceRow = {
      account,
      account_id: account.id,
      code: account.code,
      name: account.name,
      type: account.type,
      opening_debit: opening > 0 ? opening : 0,
      opening_credit: opening < 0 ? -opening : 0,
      period_debit: period > 0 ? period : 0,
      period_credit: period < 0 ? -period : 0,
      debit: closing > 0 ? closing : 0,
      credit: closing < 0 ? -closing : 0,
    };
    rows.push(row);
    totalDebit += row.debit;
    totalCredit += row.credit;
  }
  rows.sort((a, b) => (a.account.code < b.account.code ? -1 : 1));
  return {
    rows,
    total_debit: round2(totalDebit),
    total_credit: round2(totalCredit),
    totals: { debit: round2(totalDebit), credit: round2(totalCredit) },
    balanced: round2(totalDebit) === round2(totalCredit),
  };
}

export interface ProfitLoss {
  sales_gross: number;
  sales_returns: number;
  discounts_allowed: number;
  net_sales: number;
  cogs: number;
  gross_profit: number;
  other_income: { account: Account; amount: number }[];
  total_other_income: number;
  expenses: { account: Account; amount: number }[];
  total_expenses: number;
  net_profit: number;
}

export function profitLoss(db: Db, range: DateRange): ProfitLoss {
  const salesGross = accountPeriodCredit(db, ACCT.SALES, range);
  const salesReturns = accountPeriodDebit(db, ACCT.SALES_RETURNS, range);
  const discounts = accountPeriodDebit(db, ACCT.DISCOUNTS_ALLOWED, range);
  const netSales = round2(salesGross - salesReturns - discounts);
  const cogs = accountPeriodDebit(db, ACCT.COGS, range);
  const grossProfit = round2(netSales - cogs);
  const otherIncomeCodes = [ACCT.FREIGHT_INCOME, ACCT.BOUNCE_INCOME, ACCT.DISCOUNTS_RECEIVED, ACCT.OTHER_INCOME, ACCT.STOCK_GAIN];
  const otherIncome = otherIncomeCodes
    .map((code) => ({ account: acctByCode(db, code), amount: accountPeriodCredit(db, code, range) }))
    .filter((r) => r.amount !== 0);
  const totalOther = round2(otherIncome.reduce((s, r) => s + r.amount, 0));
  const expenses = db.accounts
    .filter((a) => a.type === "expense" && a.code !== ACCT.COGS && a.active)
    .map((account) => ({ account, amount: accountPeriodDebit(db, account.code, range) }))
    .filter((r) => r.amount !== 0)
    .sort((a, b) => (a.account.code < b.account.code ? -1 : 1));
  const totalExpenses = round2(expenses.reduce((s, r) => s + r.amount, 0));
  return {
    sales_gross: salesGross,
    sales_returns: salesReturns,
    discounts_allowed: discounts,
    net_sales: netSales,
    cogs,
    gross_profit: grossProfit,
    other_income: otherIncome,
    total_other_income: totalOther,
    expenses,
    total_expenses: totalExpenses,
    net_profit: round2(grossProfit + totalOther - totalExpenses),
  };
}

export function balanceSheet(db: Db, asOf?: string) {
  const bal = (code: string) => accountBalance(db, acctByCode(db, code).id, asOf);
  const bankRows = db.bank_accounts
    .filter((b) => b.active)
    .map((b) => ({ bank: b, balance: accountBalance(db, b.gl_account_id, asOf) }));
  const bankTotal = round2(bankRows.reduce((s, r) => s + r.balance, 0));
  const pl = profitLoss(db, { to: asOf });
  const assets = {
    cash: bal(ACCT.CASH),
    banks: bankRows,
    bank_total: bankTotal,
    receivable: bal(ACCT.AR),
    inventory: bal(ACCT.INVENTORY),
    cheques_receivable: bal(ACCT.CHEQUES_RECEIVABLE),
    employee_advances: bal(ACCT.EMPLOYEE_ADVANCES),
    gst_input: bal(ACCT.GST_INPUT),
    total: 0,
  };
  assets.total = round2(
    assets.cash + assets.bank_total + assets.receivable + assets.inventory +
      assets.cheques_receivable + assets.employee_advances + assets.gst_input,
  );
  const liabilities = {
    payable: bal(ACCT.AP),
    cheques_payable: bal(ACCT.CHEQUES_PAYABLE),
    salary_payable: bal(ACCT.SALARY_PAYABLE),
    gst_payable: bal(ACCT.GST_PAYABLE),
    total: 0,
  };
  liabilities.total = round2(
    liabilities.payable + liabilities.cheques_payable + liabilities.salary_payable + liabilities.gst_payable,
  );
  const equity = {
    capital: bal(ACCT.CAPITAL),
    retained_earnings: bal(ACCT.RETAINED),
    current_profit: pl.net_profit,
    total: 0,
  };
  equity.total = round2(equity.capital + equity.retained_earnings + equity.current_profit);
  return {
    as_of: asOf ?? todayPKT(),
    assets,
    liabilities,
    equity,
    total_liabilities_equity: round2(liabilities.total + equity.total),
    balanced: assets.total === round2(liabilities.total + equity.total),
  };
}

// ---------------------------------------------------------------------------
// Aging, recovery, dead parties, histories
// ---------------------------------------------------------------------------

function bucketFor(ageDays: number): "bucket_0_30" | "bucket_31_60" | "bucket_61_90" | "bucket_90_plus" {
  if (ageDays <= 30) return "bucket_0_30";
  if (ageDays <= 60) return "bucket_31_60";
  if (ageDays <= 90) return "bucket_61_90";
  return "bucket_90_plus";
}

export function aging(db: Db, type: "customer" | "supplier", asOf = todayPKT()): AgingRow[] {
  const rows: AgingRow[] = [];
  const parties = db.parties.filter((p) =>
    type === "customer" ? p.type !== "supplier" : p.type === "supplier" || p.type === "both",
  );
  for (const party of parties) {
    const invoices = (type === "customer" ? db.sale_invoices : db.purchase_invoices)
      .filter((i) => i.party_id === party.id && i.status === "posted")
      .slice()
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const pendings = invoices.map((inv) => ({
      inv,
      pending: type === "customer" ? salePending(db, inv.id) : purchasePending(db, inv.id),
    }));
    // Unallocated advance (credit balance) settles oldest invoices first (FIFO).
    const balance = type === "customer" ? partyReceivable(db, party.id) : partyPayable(db, party.id);
    let advance = balance < 0 ? -balance : 0;
    const row: AgingRow = {
      party_id: party.id,
      party_name: party.name,
      bucket_0_30: 0,
      bucket_31_60: 0,
      bucket_61_90: 0,
      bucket_90_plus: 0,
      total: 0,
    };
    for (const { inv, pending } of pendings) {
      let amount = pending;
      if (advance > 0) {
        const take = Math.min(advance, amount);
        amount = round2(amount - take);
        advance = round2(advance - take);
      }
      if (amount <= 0) continue;
      row[bucketFor(daysBetween(inv.date, asOf))] += amount;
      row.total += amount;
    }
    row.bucket_0_30 = round2(row.bucket_0_30);
    row.bucket_31_60 = round2(row.bucket_31_60);
    row.bucket_61_90 = round2(row.bucket_61_90);
    row.bucket_90_plus = round2(row.bucket_90_plus);
    row.total = round2(row.total);
    if (row.total > 0) rows.push(row);
  }
  rows.sort((a, b) => b.total - a.total);
  return rows;
}

export interface RecoveryRow {
  invoice_id: string;
  invoice_number: string;
  date: string;
  due_date: string;
  party_id: string;
  party_name: string;
  salesman_id: string | null;
  salesman_name: string | null;
  grand_total: number;
  pending: number;
  overdue_days: number;
  bucket: string;
}

export function recoveryPending(db: Db, opts: { salesmanId?: string; asOf?: string } = {}): RecoveryRow[] {
  const asOf = opts.asOf ?? todayPKT();
  const rows: RecoveryRow[] = [];
  for (const inv of db.sale_invoices.filter((i) => i.status === "posted")) {
    const pending = salePending(db, inv.id);
    if (pending <= 0) continue;
    const party = db.parties.find((p) => p.id === inv.party_id);
    if (!party) continue;
    const salesmanId = inv.salesman_id ?? party.salesman_id;
    if (opts.salesmanId && salesmanId !== opts.salesmanId) continue;
    const due = addDays(inv.date, party.credit_days);
    const salesman = salesmanId ? db.salesmen.find((s) => s.id === salesmanId) : null;
    rows.push({
      invoice_id: inv.id,
      invoice_number: inv.number,
      date: inv.date,
      due_date: due,
      party_id: party.id,
      party_name: party.name,
      salesman_id: salesmanId,
      salesman_name: salesman?.name ?? null,
      grand_total: inv.grand_total,
      pending,
      overdue_days: Math.max(0, daysBetween(due, asOf)),
      bucket: bucketFor(daysBetween(inv.date, asOf)),
    });
  }
  rows.sort((a, b) => b.overdue_days - a.overdue_days || (a.date < b.date ? -1 : 1));
  return rows;
}

export function deadParties(db: Db, days?: number, asOf = todayPKT()) {
  const limit = days ?? db.settings.dead_party_days;
  const rows = [];
  for (const party of db.parties.filter((p) => p.active && p.type !== "supplier" && !p.is_walkin)) {
    const sales = db.sale_invoices
      .filter((i) => i.party_id === party.id && i.status === "posted")
      .sort((a, b) => (a.date < b.date ? 1 : -1));
    const last = sales[0]?.date ?? null;
    const daysSince = last ? daysBetween(last, asOf) : null;
    if (last === null || (daysSince !== null && daysSince > limit)) {
      rows.push({
        party,
        last_sale_date: last,
        days_since: daysSince,
        receivable: partyReceivable(db, party.id),
      });
    }
  }
  rows.sort((a, b) => (b.days_since ?? 99999) - (a.days_since ?? 99999));
  return rows;
}

export function dealerHistory(db: Db, partyId: string) {
  const byProduct = new Map<string, { product_id: string; product_name: string; qty_base: number; value: number; last_rate: number; last_date: string; invoices: number }>();
  const invoices = db.sale_invoices.filter((i) => i.party_id === partyId && i.status === "posted");
  for (const inv of invoices) {
    for (const line of db.sale_lines.filter((l) => l.invoice_id === inv.id)) {
      const product = db.products.find((p) => p.id === line.product_id);
      const row = byProduct.get(line.product_id) ?? {
        product_id: line.product_id,
        product_name: product?.name ?? line.product_id,
        qty_base: 0,
        value: 0,
        last_rate: 0,
        last_date: "",
        invoices: 0,
      };
      row.qty_base += line.qty_base;
      row.value = round2(row.value + line.amount);
      row.invoices += 1;
      if (inv.date >= row.last_date) {
        row.last_date = inv.date;
        row.last_rate = line.factor > 0 ? round2(line.rate / line.factor) : line.rate;
      }
      byProduct.set(line.product_id, row);
    }
  }
  return [...byProduct.values()].sort((a, b) => b.value - a.value);
}

export function supplierHistory(db: Db, partyId: string) {
  const byProduct = new Map<string, { product_id: string; product_name: string; qty_base: number; value: number; last_rate: number; last_date: string; invoices: number }>();
  const invoices = db.purchase_invoices.filter((i) => i.party_id === partyId && i.status === "posted");
  for (const inv of invoices) {
    for (const line of db.purchase_lines.filter((l) => l.invoice_id === inv.id)) {
      const product = db.products.find((p) => p.id === line.product_id);
      const row = byProduct.get(line.product_id) ?? {
        product_id: line.product_id,
        product_name: product?.name ?? line.product_id,
        qty_base: 0,
        value: 0,
        last_rate: 0,
        last_date: "",
        invoices: 0,
      };
      row.qty_base += line.qty_base;
      row.value = round2(row.value + line.amount);
      row.invoices += 1;
      if (inv.date >= row.last_date) {
        row.last_date = inv.date;
        row.last_rate = line.factor > 0 ? round2(line.rate / line.factor) : line.rate;
      }
      byProduct.set(line.product_id, row);
    }
  }
  return [...byProduct.values()].sort((a, b) => b.value - a.value);
}

// ---------------------------------------------------------------------------
// Cash book, bank book, day closing, stock reports
// ---------------------------------------------------------------------------

export function cashBook(db: Db, range: DateRange) {
  return accountLedger(db, acctByCode(db, ACCT.CASH).id, range);
}

export function bankBook(db: Db, bankAccountId: string, range: DateRange) {
  const bank = db.bank_accounts.find((b) => b.id === bankAccountId);
  if (!bank) throw new Error("Bank account not found.");
  return { bank, ...accountLedger(db, bank.gl_account_id, range) };
}

export function dayClosing(db: Db, date: string) {
  const systemCash = cashBalance(db, date);
  const recorded = db.day_closings.find((d) => d.date === date) ?? null;
  const book = cashBook(db, { from: date, to: date });
  return {
    date,
    opening_cash: book.opening_balance,
    receipts: round2(book.lines.reduce((s, l) => s + l.debit, 0)),
    payments: round2(book.lines.reduce((s, l) => s + l.credit, 0)),
    system_cash: systemCash,
    counted_cash: recorded?.counted_cash ?? null,
    difference: recorded?.difference ?? null,
    recorded,
  };
}

export function stockSummary(db: Db, user: SessionUser, opts: { search?: string; categoryId?: string; asOf?: string } = {}) {
  const seeCost = canSeeCost(user);
  const rows = db.products
    .filter((p) => {
      if (opts.categoryId && p.category_id !== opts.categoryId) return false;
      if (opts.search) {
        const q = opts.search.toLowerCase();
        return p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q);
      }
      return true;
    })
    .map((p) => {
      const state = stockState(db, p.id, opts.asOf);
      return {
        product: p,
        category_name: db.categories.find((c) => c.id === p.category_id)?.name ?? "",
        qty_on_hand: state.qty,
        avg_cost: seeCost ? round2(state.avg_cost * 10000) / 10000 : null,
        value: seeCost ? state.value : null,
        status: state.qty <= 0 ? "out" : state.qty <= p.reorder_level ? "low" : "ok",
      };
    })
    .sort((a, b) => a.product.name.localeCompare(b.product.name));
  return {
    rows,
    total_qty: rows.reduce((s, r) => s + r.qty_on_hand, 0),
    total_value: seeCost ? round2(rows.reduce((s, r) => s + (r.value ?? 0), 0)) : null,
  };
}

export function stockLedger(db: Db, productId: string, range: DateRange) {
  const product = db.products.find((p) => p.id === productId);
  if (!product) throw new Error("Product not found.");
  const clone: Db = JSON.parse(JSON.stringify(db)) as Db;
  replayProduct(clone, productId);
  const movements = clone.stock_movements
    .filter((m) => m.product_id === productId)
    .sort((a, b) => (a.date === b.date ? a.seq - b.seq : a.date < b.date ? -1 : 1));
  let qty = 0;
  let value = 0;
  const rows = movements.map((m) => {
    qty += m.qty_in - m.qty_out;
    value = m.qty_in > 0 ? round2(value + m.qty_in * m.unit_cost) : round2(value - m.cogs);
    return { movement: m, running_qty: qty, running_value: round2(value) };
  });
  const filtered = rows.filter((r) => inRange(r.movement.date, range));
  const openingRow = rows.filter((r) => range.from && r.movement.date < range.from).pop();
  return {
    product,
    opening_qty: openingRow?.running_qty ?? 0,
    opening_value: openingRow?.running_value ?? 0,
    rows: filtered,
    closing_qty: filtered.length ? filtered[filtered.length - 1].running_qty : (openingRow?.running_qty ?? 0),
    closing_value: filtered.length ? filtered[filtered.length - 1].running_value : (openingRow?.running_value ?? 0),
  };
}

// ---------------------------------------------------------------------------
// Salesman report, dashboard
// ---------------------------------------------------------------------------

export function salesmanReport(db: Db, salesmanId: string, range: DateRange) {
  const salesman = db.salesmen.find((s) => s.id === salesmanId);
  if (!salesman) throw new Error("Salesman not found.");
  const invoices = db.sale_invoices.filter(
    (i) => i.status === "posted" && inRange(i.date, range) && (i.salesman_id ?? db.parties.find((p) => p.id === i.party_id)?.salesman_id) === salesmanId,
  );
  const salesGross = round2(invoices.reduce((s, i) => s + i.grand_total, 0));
  const returns = round2(invoices.reduce((s, i) => s + saleReturnedTotal(db, i.id), 0));
  const netSales = round2(salesGross - returns);
  const posted = postedVoucherIds(db);
  const collections = round2(
    db.gl_lines
      .filter((l) => posted.has(l.voucher_id) && inRange(l.date, range))
      .filter((l) => {
        const v = db.vouchers.find((x) => x.id === l.voucher_id);
        return v?.salesman_id === salesmanId && (v.type === "cash_receipt" || v.type === "bank_receipt");
      })
      .filter((l) => l.account_id === acctByCode(db, ACCT.AR).id)
      .reduce((s, l) => s + l.credit, 0),
  );
  const outstandingRows = recoveryPending(db, { salesmanId });
  const outstanding = round2(outstandingRows.reduce((s, r) => s + r.pending, 0));
  const months = (() => {
    if (!range.from || !range.to) return 1;
    const f = new Date(range.from + "T12:00:00");
    const t = new Date(range.to + "T12:00:00");
    return Math.max(1, (t.getFullYear() - f.getFullYear()) * 12 + (t.getMonth() - f.getMonth()) + 1);
  })();
  const salesTarget = round2(salesman.sales_target * months);
  const recoveryTarget = round2(salesman.recovery_target * months);
  const commissionBase = salesman.commission_on === "sales" ? netSales : collections;
  const commission = round2((commissionBase * salesman.commission_pct) / 100);
  const byParty = new Map<string, { party_id: string; party_name: string; sales: number; pending: number }>();
  for (const inv of invoices) {
    const party = db.parties.find((p) => p.id === inv.party_id);
    const row = byParty.get(inv.party_id) ?? { party_id: inv.party_id, party_name: party?.name ?? "", sales: 0, pending: 0 };
    row.sales = round2(row.sales + inv.grand_total - saleReturnedTotal(db, inv.id));
    row.pending = round2(row.pending + salePending(db, inv.id));
    byParty.set(inv.party_id, row);
  }
  return {
    salesman,
    sales_gross: salesGross,
    returns,
    net_sales: netSales,
    collections,
    outstanding,
    invoice_count: invoices.length,
    sales_target: salesTarget,
    sales_achievement_pct: salesTarget > 0 ? round2((netSales / salesTarget) * 100) : null,
    recovery_target: recoveryTarget,
    recovery_achievement_pct: recoveryTarget > 0 ? round2((collections / recoveryTarget) * 100) : null,
    commission_base: commissionBase,
    commission,
    by_party: [...byParty.values()].sort((a, b) => b.sales - a.sales),
    outstanding_rows: outstandingRows,
  };
}

export function dashboard(db: Db, user: SessionUser, range: DateRange) {
  const today = todayPKT();
  const from = range.from ?? today;
  const to = range.to ?? today;
  const scoped = isSalesmanRestricted(user);
  const salesmanId = scoped ? user.salesman_id : null;
  const pl = profitLoss(db, { from, to });
  const seeProfit = canSeeProfit(user);

  const salesInRange = db.sale_invoices.filter(
    (i) => i.status === "posted" && inRange(i.date, { from, to }) && (!salesmanId || (i.salesman_id ?? db.parties.find((p) => p.id === i.party_id)?.salesman_id) === salesmanId),
  );
  const purchasesInRange = db.purchase_invoices.filter((i) => i.status === "posted" && inRange(i.date, { from, to }));
  const salesTotal = round2(salesInRange.reduce((s, i) => s + i.grand_total - saleReturnedTotal(db, i.id), 0));
  const purchasesTotal = round2(purchasesInRange.reduce((s, i) => s + i.grand_total - purchaseReturnedTotal(db, i.id), 0));

  const posted = postedVoucherIds(db);
  const collectionsOn = (date: string) =>
    round2(
      db.gl_lines
        .filter((l) => posted.has(l.voucher_id) && l.date === date && l.account_id === acctByCode(db, ACCT.AR).id && l.credit > 0)
        .filter((l) => {
          const v = db.vouchers.find((x) => x.id === l.voucher_id);
          return v && (v.type === "cash_receipt" || v.type === "bank_receipt") && (!salesmanId || v.salesman_id === salesmanId);
        })
        .reduce((s, l) => s + l.credit, 0),
    );

  // Daily trend (sales vs purchases) across the range, capped at 92 points.
  const trend: { date: string; sales: number; purchases: number }[] = [];
  const span = Math.min(daysBetween(from, to), 91);
  for (let i = 0; i <= span; i++) {
    const date = addDays(from, i);
    trend.push({
      date,
      sales: round2(salesInRange.filter((x) => x.date === date).reduce((s, x) => s + x.grand_total, 0)),
      purchases: round2(purchasesInRange.filter((x) => x.date === date).reduce((s, x) => s + x.grand_total, 0)),
    });
  }

  const productAgg = new Map<string, { product_id: string; name: string; qty_base: number; value: number }>();
  for (const inv of salesInRange) {
    for (const line of db.sale_lines.filter((l) => l.invoice_id === inv.id)) {
      const row = productAgg.get(line.product_id) ?? { product_id: line.product_id, name: db.products.find((p) => p.id === line.product_id)?.name ?? "", qty_base: 0, value: 0 };
      row.qty_base += line.qty_base;
      row.value = round2(row.value + line.amount);
      productAgg.set(line.product_id, row);
    }
  }
  const customerAgg = new Map<string, { party_id: string; name: string; value: number }>();
  for (const inv of salesInRange) {
    const row = customerAgg.get(inv.party_id) ?? { party_id: inv.party_id, name: db.parties.find((p) => p.id === inv.party_id)?.name ?? "", value: 0 };
    row.value = round2(row.value + inv.grand_total);
    customerAgg.set(inv.party_id, row);
  }
  const expenseByHead = db.expenses
    .filter((e) => e.status === "posted" && inRange(e.date, { from, to }))
    .reduce((map, e) => {
      const name = db.accounts.find((a) => a.id === e.head_account_id)?.name ?? "Other";
      map.set(name, round2((map.get(name) ?? 0) + e.amount));
      return map;
    }, new Map<string, number>());

  const lowStock = db.products.filter((p) => p.active && stockState(db, p.id).qty <= p.reorder_level).length;
  const overdue = recoveryPending(db, { salesmanId: salesmanId ?? undefined }).filter((r) => r.overdue_days > 0).length;
  const chequesDue = db.cheques.filter(
    (c) => (c.status === "pending" || c.status === "deposited") && daysBetween(today, c.due_date) <= 7,
  ).length;
  const activeAlerts = db.alerts.filter((a) => a.status === "new" || a.status === "read");

  return {
    range: { from, to },
    cards: {
      total_sales: salesTotal,
      total_purchases: purchasesTotal,
      gross_profit: seeProfit ? pl.gross_profit : null,
      total_expenses: pl.total_expenses,
      net_profit: seeProfit ? pl.net_profit : null,
      receivable: round2(db.parties.reduce((s, p) => s + Math.max(0, partyReceivable(db, p.id)), 0)),
      payable: round2(db.parties.reduce((s, p) => s + Math.max(0, partyPayable(db, p.id)), 0)),
      cash: cashBalance(db),
      bank: round2(db.bank_accounts.filter((b) => b.active).reduce((s, b) => s + accountBalance(db, b.gl_account_id), 0)),
    },
    today: {
      sales: round2(
        db.sale_invoices.filter((i) => i.status === "posted" && i.date === today && (!salesmanId || (i.salesman_id ?? db.parties.find((p) => p.id === i.party_id)?.salesman_id) === salesmanId)).reduce((s, i) => s + i.grand_total, 0) -
        db.sale_returns.filter((r) => r.status === "posted" && r.date === today).reduce((s, r) => s + r.total, 0),
      ),
      collections: collectionsOn(today),
      purchases: round2(db.purchase_invoices.filter((i) => i.status === "posted" && i.date === today).reduce((s, i) => s + i.grand_total, 0)),
      expenses: round2(db.expenses.filter((e) => e.status === "posted" && e.date === today).reduce((s, e) => s + e.amount, 0)),
    },
    trend,
    top_products: [...productAgg.values()].sort((a, b) => b.value - a.value).slice(0, 10),
    top_customers: [...customerAgg.values()].sort((a, b) => b.value - a.value).slice(0, 10),
    expense_by_category: [...expenseByHead.entries()].map(([name, amount]) => ({ name, amount })).sort((a, b) => b.amount - a.amount),
    radar: {
      low_stock_count: lowStock,
      overdue_count: overdue,
      cheques_due_count: chequesDue,
      new_alerts: activeAlerts.filter((a) => a.status === "new").length,
      high_alerts: activeAlerts.filter((a) => a.severity === "high").length,
    },
    fy: fyLabel(today, db.settings.fy_start_month),
  };
}
