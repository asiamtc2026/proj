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
import {
  can,
  canSeeCost,
  canSeeLedger,
  canSeeProfit,
  canSeeSalary,
  isSalesmanRestricted,
} from "../permissions";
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

// ---------------------------------------------------------------------------
// A-to-Z module reports (Reports page): one read-only section per business
// module for a date period (daily / weekly / monthly / custom). Every figure
// reuses the same helpers the module pages use, so totals reconcile with the
// source lists: posted documents only in totals, cancelled documents are
// listed and counted separately, invoice totals and money received/paid are
// separate figures (never added together). A section is included only when
// the role can view that module; profit/cost/salary/ledger figures follow
// the see_* flags; salesman-restricted users see only their own
// sales/parties/recovery/salesman rows.
// ---------------------------------------------------------------------------

export interface ReportStat {
  label: string;
  value: number | null;
  money?: boolean;
  hint?: string;
}

export interface ReportColumn {
  key: string;
  label: string;
  numeric?: boolean;
  money?: boolean;
  date?: boolean;
}

export interface ReportTable {
  key: string;
  title: string;
  columns: ReportColumn[];
  rows: Record<string, string | number | null>[];
  emptyText: string;
}

export interface ReportSection {
  key: string;
  label: string;
  note?: string;
  stats: ReportStat[];
  tables: ReportTable[];
}

export interface ModuleReports {
  range: { from: string; to: string };
  sections: ReportSection[];
}

const sum = <T,>(rows: T[], key: string) =>
  round2(
    rows.reduce(
      (s, r) => s + (Number((r as Record<string, unknown>)[key]) || 0),
      0,
    ),
  );

export function moduleReports(
  db: Db,
  user: SessionUser,
  range: { from: string; to: string },
): ModuleReports {
  const { from, to } = range;
  const inP = (date: string) => date >= from && date <= to;
  const partyName = (id: string | null | undefined) =>
    db.parties.find((p) => p.id === id)?.name ?? "";
  const salesmanName = (id: string | null | undefined) =>
    id ? (db.salesmen.find((s) => s.id === id)?.name ?? "") : "";
  const scopedSalesman = isSalesmanRestricted(user) ? user.salesman_id : null;
  const saleSalesman = (i: Db["sale_invoices"][number]) =>
    i.salesman_id ?? db.parties.find((p) => p.id === i.party_id)?.salesman_id ?? null;
  const postedVouchers = new Map(
    db.vouchers.filter((v) => v.status === "posted").map((v) => [v.id, v]),
  );
  const glPeriod = db.gl_lines.filter(
    (l) => postedVouchers.has(l.voucher_id) && inP(l.date),
  );
  const arId = acctByCode(db, ACCT.AR).id;
  const apId = acctByCode(db, ACCT.AP).id;
  // Money received from customers in the period (receipt vouchers only —
  // the same basis as Recovery history / salesman collections). Cheques
  // count here only once cleared (they post a bank receipt then).
  const receiptsByParty = new Map<string, number>();
  let receiptsTotal = 0;
  for (const l of glPeriod) {
    const v = postedVouchers.get(l.voucher_id);
    if (!v || (v.type !== "cash_receipt" && v.type !== "bank_receipt")) continue;
    if (l.account_id !== arId || l.credit <= 0) continue;
    if (scopedSalesman && v.salesman_id !== scopedSalesman) continue;
    receiptsTotal = round2(receiptsTotal + l.credit);
    if (l.party_id)
      receiptsByParty.set(l.party_id, round2((receiptsByParty.get(l.party_id) ?? 0) + l.credit));
  }
  // Money paid to suppliers in the period (payment vouchers, AP side).
  const supplierPaymentsByParty = new Map<string, number>();
  let supplierPaymentsTotal = 0;
  for (const l of glPeriod) {
    const v = postedVouchers.get(l.voucher_id);
    if (!v || (v.type !== "cash_payment" && v.type !== "bank_payment")) continue;
    if (l.account_id !== apId || l.debit <= 0) continue;
    supplierPaymentsTotal = round2(supplierPaymentsTotal + l.debit);
    if (l.party_id)
      supplierPaymentsByParty.set(
        l.party_id,
        round2((supplierPaymentsByParty.get(l.party_id) ?? 0) + l.debit),
      );
  }

  const sections: ReportSection[] = [];

  // ---- Sales -------------------------------------------------------------
  if (can(user, "sales", "view")) {
    const invoices = db.sale_invoices
      .filter((i) => inP(i.date) && (!scopedSalesman || saleSalesman(i) === scopedSalesman))
      .sort((a, b) => (a.date === b.date ? (a.number < b.number ? -1 : 1) : a.date < b.date ? -1 : 1));
    const posted = invoices.filter((i) => i.status === "posted");
    const cancelled = invoices.filter((i) => i.status === "cancelled");
    const returns = db.sale_returns
      .filter((r) => {
        if (!inP(r.date)) return false;
        if (!scopedSalesman) return true;
        const inv = db.sale_invoices.find((i) => i.id === r.invoice_id);
        return inv !== undefined && saleSalesman(inv) === scopedSalesman;
      })
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const returnsPosted = returns.filter((r) => r.status === "posted");
    const grand = sum(posted, "grand_total");
    const returnsTotal = sum(returnsPosted, "total");
    sections.push({
      key: "sales",
      label: "Sales",
      note: "Invoice totals and money received are separate figures. Pending is the balance still open on these invoices today.",
      stats: [
        { label: "Invoices (posted)", value: posted.length },
        { label: "Sales total (grand)", value: grand, money: true },
        { label: "Sales returns", value: returnsTotal, money: true, hint: `${returnsPosted.length} return(s)` },
        { label: "Net sales", value: round2(grand - returnsTotal), money: true },
        { label: "Received from customers", value: receiptsTotal, money: true, hint: "Receipt vouchers in period" },
        { label: "Pending on these invoices", value: round2(posted.reduce((s, i) => s + salePending(db, i.id), 0)), money: true },
        { label: "Cancelled invoices", value: cancelled.length, hint: `Rs ${sum(cancelled, "grand_total").toLocaleString("en-PK")} excluded from totals` },
      ],
      tables: [
        {
          key: "sales-invoices",
          title: "Sale invoices in period",
          emptyText: "No sale invoices in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "number", label: "Invoice" },
            { key: "party", label: "Party" },
            { key: "salesman", label: "Salesman" },
            { key: "gross", label: "Gross", numeric: true, money: true },
            { key: "discount", label: "Discount", numeric: true, money: true },
            { key: "grand", label: "Grand Total", numeric: true, money: true },
            { key: "returned", label: "Returned", numeric: true, money: true },
            { key: "pending", label: "Pending (now)", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: invoices.map((i) => ({
            id: i.id, date: i.date, number: i.number, party: partyName(i.party_id),
            salesman: salesmanName(saleSalesman(i)), gross: i.gross_total,
            discount: i.discount_total, grand: i.grand_total,
            returned: saleReturnedTotal(db, i.id), pending: salePending(db, i.id),
            status: i.status,
          })),
        },
        {
          key: "sales-returns",
          title: "Sales returns in period",
          emptyText: "No sales returns in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "number", label: "Return" },
            { key: "invoice", label: "Against Invoice" },
            { key: "party", label: "Party" },
            { key: "reason", label: "Reason" },
            { key: "total", label: "Total", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: returns.map((r) => ({
            id: r.id, date: r.date, number: r.number,
            invoice: db.sale_invoices.find((i) => i.id === r.invoice_id)?.number ?? "",
            party: partyName(r.party_id), reason: r.reason, total: r.total, status: r.status,
          })),
        },
      ],
    });
  }

  // ---- Purchases -----------------------------------------------------------
  if (can(user, "purchase", "view")) {
    const invoices = db.purchase_invoices
      .filter((i) => inP(i.date))
      .sort((a, b) => (a.date === b.date ? (a.number < b.number ? -1 : 1) : a.date < b.date ? -1 : 1));
    const posted = invoices.filter((i) => i.status === "posted");
    const cancelled = invoices.filter((i) => i.status === "cancelled");
    const returns = db.purchase_returns
      .filter((r) => inP(r.date))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const returnsPosted = returns.filter((r) => r.status === "posted");
    const grand = sum(posted, "grand_total");
    const returnsTotal = sum(returnsPosted, "total");
    sections.push({
      key: "purchases",
      label: "Purchases",
      note: "Purchase totals and money paid to suppliers are separate figures. Pending is the balance still open on these bills today.",
      stats: [
        { label: "Bills (posted)", value: posted.length },
        { label: "Purchase total (grand)", value: grand, money: true },
        { label: "Purchase returns", value: returnsTotal, money: true, hint: `${returnsPosted.length} return(s)` },
        { label: "Net purchases", value: round2(grand - returnsTotal), money: true },
        { label: "Paid to suppliers", value: supplierPaymentsTotal, money: true, hint: "Payment vouchers in period" },
        { label: "Pending on these bills", value: round2(posted.reduce((s, i) => s + purchasePending(db, i.id), 0)), money: true },
        { label: "Cancelled bills", value: cancelled.length, hint: `Rs ${sum(cancelled, "grand_total").toLocaleString("en-PK")} excluded from totals` },
      ],
      tables: [
        {
          key: "purchase-invoices",
          title: "Purchase bills in period",
          emptyText: "No purchase bills in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "number", label: "Bill" },
            { key: "supplier", label: "Supplier / Vendor" },
            { key: "supplier_bill", label: "Supplier Bill No." },
            { key: "gross", label: "Gross", numeric: true, money: true },
            { key: "discount", label: "Discount", numeric: true, money: true },
            { key: "grand", label: "Grand Total", numeric: true, money: true },
            { key: "returned", label: "Returned", numeric: true, money: true },
            { key: "pending", label: "Pending (now)", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: invoices.map((i) => ({
            id: i.id, date: i.date, number: i.number, supplier: partyName(i.party_id),
            supplier_bill: i.supplier_bill_no ?? "", gross: i.gross_total,
            discount: i.discount_total, grand: i.grand_total,
            returned: purchaseReturnedTotal(db, i.id), pending: purchasePending(db, i.id),
            status: i.status,
          })),
        },
        {
          key: "purchase-returns",
          title: "Purchase returns in period",
          emptyText: "No purchase returns in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "number", label: "Return" },
            { key: "invoice", label: "Against Bill" },
            { key: "party", label: "Supplier / Vendor" },
            { key: "reason", label: "Reason" },
            { key: "total", label: "Total", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: returns.map((r) => ({
            id: r.id, date: r.date, number: r.number,
            invoice: db.purchase_invoices.find((i) => i.id === r.invoice_id)?.number ?? "",
            party: partyName(r.party_id), reason: r.reason, total: r.total, status: r.status,
          })),
        },
      ],
    });
  }

  // ---- Parties: customers + vendors ---------------------------------------
  if (can(user, "parties", "view")) {
    const salesByParty = new Map<string, number>();
    for (const i of db.sale_invoices.filter((x) => x.status === "posted" && inP(x.date)))
      salesByParty.set(i.party_id, round2((salesByParty.get(i.party_id) ?? 0) + i.grand_total));
    const purchasesByParty = new Map<string, number>();
    for (const i of db.purchase_invoices.filter((x) => x.status === "posted" && inP(x.date)))
      purchasesByParty.set(i.party_id, round2((purchasesByParty.get(i.party_id) ?? 0) + i.grand_total));

    const customers = db.parties
      .filter((p) => p.type !== "supplier")
      .filter((p) => !scopedSalesman || p.salesman_id === scopedSalesman || p.is_walkin)
      .sort((a, b) => a.name.localeCompare(b.name));
    const custRows = customers.map((p) => {
      const receivable = partyReceivable(db, p.id, to);
      return {
        id: p.id, code: p.code, name: p.name, type: p.type, city: p.city ?? "",
        phone: p.phone ?? "", salesman: salesmanName(p.salesman_id),
        period_sales: salesByParty.get(p.id) ?? 0,
        period_receipts: receiptsByParty.get(p.id) ?? 0,
        receivable, credit_limit: p.credit_limit, active: p.active ? "active" : "inactive",
      };
    });
    const agingCust = aging(db, "customer", to).filter(
      (r) => !scopedSalesman || customers.some((p) => p.id === r.party_id),
    );
    sections.push({
      key: "parties",
      label: "Parties (Customers)",
      note: "Receivable is the balance at period end (negative = customer advance). Period sales/receipts cover only the selected dates.",
      stats: [
        { label: "Customers / dealers", value: customers.length },
        { label: "Receivable at period end", value: round2(custRows.reduce((s, r) => s + Math.max(0, r.receivable), 0)), money: true },
        { label: "Customer advances", value: round2(custRows.reduce((s, r) => s + Math.max(0, -r.receivable), 0)), money: true },
        { label: "Sales in period", value: sum(custRows, "period_sales"), money: true },
        { label: "Receipts in period", value: sum(custRows, "period_receipts"), money: true },
      ],
      tables: [
        {
          key: "customers",
          title: "Customers / dealers — period activity & balance",
          emptyText: "No customers found.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Party" },
            { key: "type", label: "Type" },
            { key: "city", label: "City" },
            { key: "phone", label: "Phone" },
            { key: "salesman", label: "Salesman" },
            { key: "period_sales", label: "Sales in Period", numeric: true, money: true },
            { key: "period_receipts", label: "Receipts in Period", numeric: true, money: true },
            { key: "receivable", label: "Receivable (period end)", numeric: true, money: true },
            { key: "credit_limit", label: "Credit Limit", numeric: true, money: true },
            { key: "active", label: "Status" },
          ],
          rows: custRows,
        },
        {
          key: "customer-aging",
          title: "Receivable aging at period end",
          emptyText: "No receivable balances at period end.",
          columns: [
            { key: "party_name", label: "Party" },
            { key: "bucket_0_30", label: "0–30 days", numeric: true, money: true },
            { key: "bucket_31_60", label: "31–60 days", numeric: true, money: true },
            { key: "bucket_61_90", label: "61–90 days", numeric: true, money: true },
            { key: "bucket_90_plus", label: "90+ days", numeric: true, money: true },
            { key: "total", label: "Total", numeric: true, money: true },
          ],
          rows: agingCust.map((r) => ({ id: r.party_id, ...r })),
        },
      ],
    });

    // Salesman-restricted users only see their own customers (above);
    // supplier balances are not theirs to see.
    if (!scopedSalesman) {
    const vendors = db.parties
      .filter((p) => p.type === "supplier" || p.type === "both")
      .sort((a, b) => a.name.localeCompare(b.name));
    const vendorRows = vendors.map((p) => ({
      id: p.id, code: p.code, name: p.name, type: p.type, city: p.city ?? "",
      phone: p.phone ?? "",
      period_purchases: purchasesByParty.get(p.id) ?? 0,
      period_payments: supplierPaymentsByParty.get(p.id) ?? 0,
      payable: partyPayable(db, p.id, to),
      active: p.active ? "active" : "inactive",
    }));
    const agingSupp = aging(db, "supplier", to);
    sections.push({
      key: "vendors",
      label: "Vendors / Suppliers",
      note: "Payable is the balance at period end (negative = advance paid to vendor). Period purchases/payments cover only the selected dates.",
      stats: [
        { label: "Vendors / suppliers", value: vendors.length },
        { label: "Payable at period end", value: round2(vendorRows.reduce((s, r) => s + Math.max(0, r.payable), 0)), money: true },
        { label: "Advances paid", value: round2(vendorRows.reduce((s, r) => s + Math.max(0, -r.payable), 0)), money: true },
        { label: "Purchases in period", value: sum(vendorRows, "period_purchases"), money: true },
        { label: "Payments in period", value: sum(vendorRows, "period_payments"), money: true },
      ],
      tables: [
        {
          key: "vendors",
          title: "Vendors / suppliers — period activity & balance",
          emptyText: "No vendors / suppliers found.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Vendor" },
            { key: "type", label: "Type" },
            { key: "city", label: "City" },
            { key: "phone", label: "Phone" },
            { key: "period_purchases", label: "Purchases in Period", numeric: true, money: true },
            { key: "period_payments", label: "Payments in Period", numeric: true, money: true },
            { key: "payable", label: "Payable (period end)", numeric: true, money: true },
            { key: "active", label: "Status" },
          ],
          rows: vendorRows,
        },
        {
          key: "vendor-aging",
          title: "Payable aging at period end",
          emptyText: "No payable balances at period end.",
          columns: [
            { key: "party_name", label: "Vendor" },
            { key: "bucket_0_30", label: "0–30 days", numeric: true, money: true },
            { key: "bucket_31_60", label: "31–60 days", numeric: true, money: true },
            { key: "bucket_61_90", label: "61–90 days", numeric: true, money: true },
            { key: "bucket_90_plus", label: "90+ days", numeric: true, money: true },
            { key: "total", label: "Total", numeric: true, money: true },
          ],
          rows: agingSupp.map((r) => ({ id: r.party_id, ...r })),
        },
      ],
    });
    }
  }

  // ---- Cheques -------------------------------------------------------------
  if (can(user, "cheques", "view")) {
    const entered = db.cheques
      .filter((c) => inP(c.entry_date))
      .sort((a, b) => (a.entry_date === b.entry_date ? (a.due_date < b.due_date ? -1 : 1) : a.entry_date < b.entry_date ? -1 : 1));
    const live = entered.filter((c) => c.status !== "cancelled");
    const byStatus = (status: string, direction?: string) =>
      live.filter((c) => c.status === status && (!direction || c.direction === direction));
    const dueInPeriodOpen = db.cheques.filter(
      (c) => (c.status === "pending" || c.status === "deposited") && inP(c.due_date),
    );
    sections.push({
      key: "cheques",
      label: "Cheques",
      note: "Cheques entered in the period (the Cheques page list filters by due date, so its total can differ). Cancelled cheques are listed but excluded from amounts.",
      stats: [
        { label: "Received (entered)", value: sum(live.filter((c) => c.direction === "received"), "amount"), money: true, hint: `${live.filter((c) => c.direction === "received").length} cheque(s)` },
        { label: "Issued (entered)", value: sum(live.filter((c) => c.direction === "issued"), "amount"), money: true, hint: `${live.filter((c) => c.direction === "issued").length} cheque(s)` },
        { label: "Pending / deposited", value: round2(sum(byStatus("pending"), "amount") + sum(byStatus("deposited"), "amount")), money: true, hint: `${byStatus("pending").length + byStatus("deposited").length} cheque(s)` },
        { label: "Cleared", value: sum(byStatus("cleared"), "amount"), money: true, hint: `${byStatus("cleared").length} cheque(s)` },
        { label: "Bounced", value: sum(byStatus("bounced"), "amount"), money: true, hint: `${byStatus("bounced").length} cheque(s)` },
        { label: "Open & due in period", value: sum(dueInPeriodOpen, "amount"), money: true, hint: `${dueInPeriodOpen.length} cheque(s) from full register` },
        { label: "Cancelled", value: entered.filter((c) => c.status === "cancelled").length },
      ],
      tables: [
        {
          key: "cheques-entered",
          title: "Cheques entered in period",
          emptyText: "No cheques entered in this period.",
          columns: [
            { key: "entry_date", label: "Entry Date", date: true },
            { key: "serial", label: "Serial" },
            { key: "direction", label: "Direction" },
            { key: "cheque_no", label: "Cheque No." },
            { key: "bank", label: "Bank" },
            { key: "party", label: "Party" },
            { key: "cheque_date", label: "Cheque Date", date: true },
            { key: "due_date", label: "Due Date", date: true },
            { key: "amount", label: "Amount", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: entered.map((c) => ({
            id: c.id, entry_date: c.entry_date, serial: c.serial, direction: c.direction,
            cheque_no: c.cheque_no, bank: c.bank, party: partyName(c.party_id),
            cheque_date: c.cheque_date, due_date: c.due_date, amount: c.amount, status: c.status,
          })),
        },
      ],
    });
  }

  // ---- Receipts & payments ---------------------------------------------------
  if (can(user, "cashbank", "view")) {
    const moneyVouchers = db.vouchers
      .filter(
        (v) =>
          v.status === "posted" &&
          inP(v.date) &&
          ["cash_receipt", "bank_receipt", "cash_payment", "bank_payment"].includes(v.type),
      )
      .sort((a, b) => (a.date === b.date ? (a.number < b.number ? -1 : 1) : a.date < b.date ? -1 : 1));
    const voucherAmount = (v: Db["vouchers"][number]) =>
      round2(db.gl_lines.filter((l) => l.voucher_id === v.id).reduce((s, l) => s + l.debit, 0));
    const voucherParty = (v: Db["vouchers"][number]) => {
      const line = db.gl_lines.find((l) => l.voucher_id === v.id && l.party_id);
      return line?.party_id ? partyName(line.party_id) : "";
    };
    const rows = moneyVouchers.map((v) => ({
      id: v.id, date: v.date, number: v.number,
      kind: v.type.endsWith("receipt") ? "Receipt" : "Payment",
      mode: v.type.startsWith("cash") ? "Cash" : "Bank",
      party: voucherParty(v), source: v.source_type, narration: v.narration ?? "",
      amount: voucherAmount(v),
    }));
    const receiptRows = rows.filter((r) => r.kind === "Receipt");
    const paymentRows = rows.filter((r) => r.kind === "Payment");
    const bySource = (source: string) => sum(rows.filter((r) => r.source === source), "amount");
    sections.push({
      key: "payments",
      label: "Receipts & Payments",
      note: "Posted cash/bank receipt and payment vouchers in the period (same basis as Cash & Bank → Receipts/Payments). Payments include expenses and salary payments — see the breakdown.",
      stats: [
        { label: "Total receipts", value: sum(receiptRows, "amount"), money: true, hint: `${receiptRows.length} voucher(s)` },
        { label: "Total payments", value: sum(paymentRows, "amount"), money: true, hint: `${paymentRows.length} voucher(s)` },
        { label: "Net (receipts − payments)", value: round2(sum(receiptRows, "amount") - sum(paymentRows, "amount")), money: true },
        { label: "of payments: supplier payments", value: bySource("payment"), money: true },
        { label: "of payments: expenses", value: bySource("expense"), money: true },
        { label: "of receipts: customer receipts", value: bySource("receipt"), money: true },
        { label: "of receipts/payments: cheques cleared", value: bySource("cheque_clear"), money: true },
      ],
      tables: [
        {
          key: "receipts-payments",
          title: "Receipt & payment vouchers in period",
          emptyText: "No receipt or payment vouchers in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "number", label: "Voucher" },
            { key: "kind", label: "Kind" },
            { key: "mode", label: "Mode" },
            { key: "party", label: "Party" },
            { key: "source", label: "Source" },
            { key: "narration", label: "Narration" },
            { key: "amount", label: "Amount", numeric: true, money: true },
          ],
          rows,
        },
      ],
    });

    // ---- Cash & Bank (+ expenses) -------------------------------------------
    const cash = cashBook(db, { from, to });
    const bankBooks = db.bank_accounts
      .filter((b) => b.active)
      .map((b) => ({ bank: b, book: bankBook(db, b.id, { from, to }) }));
    const accountRows = [
      {
        id: "cash", account: "Cash in Hand", opening: cash.opening_balance,
        money_in: round2(cash.lines.reduce((s, l) => s + l.debit, 0)),
        money_out: round2(cash.lines.reduce((s, l) => s + l.credit, 0)),
        closing: cash.closing_balance,
      },
      ...bankBooks.map(({ bank, book }) => ({
        id: bank.id, account: `${bank.bank_name} — ${bank.account_title} (${bank.account_no})`,
        opening: book.opening_balance,
        money_in: round2(book.lines.reduce((s, l) => s + l.debit, 0)),
        money_out: round2(book.lines.reduce((s, l) => s + l.credit, 0)),
        closing: book.closing_balance,
      })),
    ];
    const entryRows = [
      ...cash.lines.map((l) => ({ ...l, account_name: "Cash in Hand" })),
      ...bankBooks.flatMap(({ bank, book }) =>
        book.lines.map((l) => ({ ...l, account_name: bank.bank_name })),
      ),
    ]
      .sort((a, b) => (a.date === b.date ? (a.voucher_number < b.voucher_number ? -1 : 1) : a.date < b.date ? -1 : 1))
      .map((l) => ({
        id: l.id, date: l.date, account: l.account_name, voucher: l.voucher_number,
        party: l.party_name ?? "", contra: l.contra_name ?? "",
        narration: l.narration ?? "", money_in: l.debit, money_out: l.credit,
        balance: l.running_balance,
      }));
    const expenses = db.expenses
      .filter((e) => inP(e.date))
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    const expensesPosted = expenses.filter((e) => e.status === "posted");
    sections.push({
      key: "cash-bank",
      label: "Cash & Bank",
      note: "Opening/closing per account reconcile with the Cash Book and Bank Books. Cash⇄bank transfers appear as out of one account and into the other.",
      stats: [
        { label: "Cash closing", value: cash.closing_balance, money: true, hint: `Opening Rs ${cash.opening_balance.toLocaleString("en-PK")}` },
        { label: "Bank closing (all)", value: round2(bankBooks.reduce((s, b) => s + b.book.closing_balance, 0)), money: true },
        { label: "Total money in", value: sum(accountRows, "money_in"), money: true, hint: "All cash + bank accounts" },
        { label: "Total money out", value: sum(accountRows, "money_out"), money: true, hint: "All cash + bank accounts" },
        { label: "Expenses (posted)", value: sum(expensesPosted, "amount"), money: true, hint: `${expensesPosted.length} expense(s)` },
        { label: "Cancelled expenses", value: expenses.filter((e) => e.status === "cancelled").length, hint: "Excluded from expense total" },
      ],
      tables: [
        {
          key: "cash-bank-accounts",
          title: "Account summary",
          emptyText: "No cash or bank accounts.",
          columns: [
            { key: "account", label: "Account" },
            { key: "opening", label: "Opening", numeric: true, money: true },
            { key: "money_in", label: "Money In", numeric: true, money: true },
            { key: "money_out", label: "Money Out", numeric: true, money: true },
            { key: "closing", label: "Closing", numeric: true, money: true },
          ],
          rows: accountRows,
        },
        {
          key: "cash-bank-entries",
          title: "Cash & bank entries in period",
          emptyText: "No cash or bank entries in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "account", label: "Account" },
            { key: "voucher", label: "Voucher" },
            { key: "party", label: "Party" },
            { key: "contra", label: "Against Account" },
            { key: "narration", label: "Narration" },
            { key: "money_in", label: "In", numeric: true, money: true },
            { key: "money_out", label: "Out", numeric: true, money: true },
            { key: "balance", label: "Balance", numeric: true, money: true },
          ],
          rows: entryRows,
        },
        {
          key: "expenses",
          title: "Expenses in period",
          emptyText: "No expenses in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "head", label: "Expense Head" },
            { key: "mode", label: "Mode" },
            { key: "remarks", label: "Remarks" },
            { key: "amount", label: "Amount", numeric: true, money: true },
            { key: "status", label: "Status" },
          ],
          rows: expenses.map((e) => ({
            id: e.id, date: e.date,
            head: db.accounts.find((a) => a.id === e.head_account_id)?.name ?? "",
            mode: e.mode === "bank"
              ? `Bank — ${db.bank_accounts.find((b) => b.id === e.bank_account_id)?.bank_name ?? ""}`
              : "Cash",
            remarks: e.remarks ?? "", amount: e.amount, status: e.status,
          })),
        },
      ],
    });
  }

  // ---- Stock & inventory -----------------------------------------------------
  if (can(user, "stock", "view") || can(user, "inventory", "view")) {
    const summary = stockSummary(db, user, { asOf: to });
    const seeCost = canSeeCost(user);
    const movements = db.stock_movements.filter((m) => inP(m.date));
    const inBy = new Map<string, number>();
    const outBy = new Map<string, number>();
    for (const m of movements) {
      inBy.set(m.product_id, round2((inBy.get(m.product_id) ?? 0) + m.qty_in));
      outBy.set(m.product_id, round2((outBy.get(m.product_id) ?? 0) + m.qty_out));
    }
    const rows = summary.rows.map((r) => ({
      id: r.product.id, code: r.product.code, name: r.product.name,
      category: r.category_name, active: r.product.active ? "active" : "inactive",
      qty_in: inBy.get(r.product.id) ?? 0, qty_out: outBy.get(r.product.id) ?? 0,
      qty_on_hand: r.qty_on_hand, reorder_level: r.product.reorder_level,
      avg_cost: r.avg_cost, value: r.value, status: r.status,
    }));
    const priceChanges = db.price_history.filter((h) => inP(h.changed_at.slice(0, 10)));
    sections.push({
      key: "stock",
      label: "Stock & Inventory",
      note: `Quantity on hand and value are at period end (${to}). In/Out are movements inside the period only.${seeCost ? "" : " Cost/value hidden for your role."}`,
      stats: [
        { label: "Products", value: db.products.length, hint: `${db.products.filter((p) => p.active).length} active` },
        { label: "Total qty on hand", value: round2(summary.total_qty) },
        ...(seeCost ? [{ label: "Stock value", value: summary.total_value, money: true } as ReportStat] : []),
        { label: "Qty in (period)", value: round2(movements.reduce((s, m) => s + m.qty_in, 0)) },
        { label: "Qty out (period)", value: round2(movements.reduce((s, m) => s + m.qty_out, 0)) },
        { label: "Low stock items", value: rows.filter((r) => r.status === "low").length },
        { label: "Out of stock items", value: rows.filter((r) => r.status === "out").length },
        { label: "Price changes (period)", value: priceChanges.length },
      ],
      tables: [
        {
          key: "stock-products",
          title: "Products — period movement & stock at period end",
          emptyText: "No products found.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Product" },
            { key: "category", label: "Category" },
            { key: "qty_in", label: "In (period)", numeric: true },
            { key: "qty_out", label: "Out (period)", numeric: true },
            { key: "qty_on_hand", label: "Qty on Hand", numeric: true },
            { key: "reorder_level", label: "Reorder Level", numeric: true },
            ...(seeCost
              ? [
                  { key: "avg_cost", label: "Avg Cost", numeric: true, money: true } as ReportColumn,
                  { key: "value", label: "Value", numeric: true, money: true } as ReportColumn,
                ]
              : []),
            { key: "status", label: "Status" },
            { key: "active", label: "Active" },
          ],
          rows,
        },
      ],
    });
  }

  // ---- Employees ---------------------------------------------------------------
  if (can(user, "employees", "view")) {
    const seeSalary = canSeeSalary(user);
    const attendance = db.attendance.filter((a) => inP(a.date));
    const salariesPaid = db.salaries.filter(
      (s) => s.status === "paid" && s.paid_date !== null && inP(s.paid_date),
    );
    const advances = db.employee_advances.filter((a) => inP(a.date));
    const rows = db.employees
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((e) => {
        const att = attendance.filter((a) => a.employee_id === e.id);
        const count = (status: string) => att.filter((a) => a.status === status).length;
        return {
          id: e.id, code: e.code, name: e.name, designation: e.designation ?? "",
          department: e.department ?? "", status: e.status,
          present: count("present"), absent: count("absent"), leave: count("leave"),
          half_day: count("half_day"), late: count("late"),
          salary_paid: seeSalary
            ? round2(salariesPaid.filter((s) => s.employee_id === e.id).reduce((s, x) => s + x.net, 0))
            : null,
          advances_given: seeSalary
            ? round2(advances.filter((a) => a.employee_id === e.id).reduce((s, x) => s + x.amount, 0))
            : null,
        };
      });
    const advancesOutstanding = round2(
      db.employee_advances
        .filter((a) => a.status === "open")
        .reduce((s, a) => s + Math.max(0, a.amount - a.recovered), 0),
    );
    sections.push({
      key: "employees",
      label: "Employees",
      note: seeSalary
        ? "Attendance counts and salary/advances paid inside the period."
        : "Attendance counts in the period. Salary figures are hidden for your role.",
      stats: [
        { label: "Employees", value: db.employees.length, hint: `${db.employees.filter((e) => e.status === "active").length} active` },
        { label: "Present days", value: attendance.filter((a) => a.status === "present").length },
        { label: "Absent days", value: attendance.filter((a) => a.status === "absent").length },
        { label: "Leave days", value: attendance.filter((a) => a.status === "leave").length },
        ...(seeSalary
          ? [
              { label: "Salary paid (period)", value: sum(salariesPaid, "net"), money: true, hint: `${salariesPaid.length} payment(s)` } as ReportStat,
              { label: "Advances given (period)", value: sum(advances, "amount"), money: true } as ReportStat,
              { label: "Advances outstanding", value: advancesOutstanding, money: true } as ReportStat,
            ]
          : []),
      ],
      tables: [
        {
          key: "employees",
          title: "Employees — attendance & payments in period",
          emptyText: "No employees found.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Employee" },
            { key: "designation", label: "Designation" },
            { key: "department", label: "Department" },
            { key: "present", label: "Present", numeric: true },
            { key: "absent", label: "Absent", numeric: true },
            { key: "leave", label: "Leave", numeric: true },
            { key: "half_day", label: "Half Day", numeric: true },
            { key: "late", label: "Late", numeric: true },
            ...(seeSalary
              ? [
                  { key: "salary_paid", label: "Salary Paid", numeric: true, money: true } as ReportColumn,
                  { key: "advances_given", label: "Advances Given", numeric: true, money: true } as ReportColumn,
                ]
              : []),
            { key: "status", label: "Status" },
          ],
          rows,
        },
      ],
    });
  }

  // ---- Salesmen ------------------------------------------------------------------
  if (can(user, "salesmen", "view")) {
    const list = db.salesmen
      .filter((s) => !scopedSalesman || s.id === scopedSalesman)
      .sort((a, b) => a.name.localeCompare(b.name));
    const rows = list.map((s) => {
      const r = salesmanReport(db, s.id, { from, to });
      return {
        id: s.id, code: s.code, name: s.name, status: s.status,
        invoices: r.invoice_count, gross: r.sales_gross, returns: r.returns,
        net_sales: r.net_sales, collections: r.collections, outstanding: r.outstanding,
        commission: r.commission,
        sales_ach: r.sales_achievement_pct, recovery_ach: r.recovery_achievement_pct,
      };
    });
    sections.push({
      key: "salesmen",
      label: "Salesmen",
      note: "Net sales and collections are for the period; outstanding is the pending balance on the salesman's invoices today.",
      stats: [
        { label: "Salesmen", value: list.length },
        { label: "Net sales (period)", value: sum(rows, "net_sales"), money: true },
        { label: "Collections (period)", value: sum(rows, "collections"), money: true },
        { label: "Outstanding (now)", value: sum(rows, "outstanding"), money: true },
        { label: "Commission (period)", value: sum(rows, "commission"), money: true },
      ],
      tables: [
        {
          key: "salesmen",
          title: "Salesman performance in period",
          emptyText: "No salesmen found.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Salesman" },
            { key: "invoices", label: "Invoices", numeric: true },
            { key: "gross", label: "Gross Sales", numeric: true, money: true },
            { key: "returns", label: "Returns", numeric: true, money: true },
            { key: "net_sales", label: "Net Sales", numeric: true, money: true },
            { key: "collections", label: "Collections", numeric: true, money: true },
            { key: "outstanding", label: "Outstanding (now)", numeric: true, money: true },
            { key: "commission", label: "Commission", numeric: true, money: true },
            { key: "sales_ach", label: "Sales Target %", numeric: true },
            { key: "recovery_ach", label: "Recovery Target %", numeric: true },
            { key: "status", label: "Status" },
          ],
          rows,
        },
      ],
    });
  }

  // ---- Recovery --------------------------------------------------------------------
  if (can(user, "recovery", "view")) {
    const pending = recoveryPending(db, {
      salesmanId: scopedSalesman ?? undefined,
      asOf: to,
    });
    const followUps = db.follow_ups
      .filter((f) => inP(f.date))
      .filter(
        (f) =>
          !scopedSalesman ||
          db.parties.find((p) => p.id === f.party_id)?.salesman_id === scopedSalesman,
      )
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    sections.push({
      key: "recovery",
      label: "Recovery",
      note: "Pending is the open balance on sale invoices today (aging as of period end); collections and follow-ups cover the selected period.",
      stats: [
        { label: "Total pending", value: sum(pending, "pending"), money: true, hint: `${pending.length} invoice(s)` },
        { label: "Overdue pending", value: round2(pending.filter((r) => r.overdue_days > 0).reduce((s, r) => s + r.pending, 0)), money: true, hint: `${pending.filter((r) => r.overdue_days > 0).length} invoice(s)` },
        { label: "90+ days pending", value: round2(pending.filter((r) => r.bucket === "bucket_90_plus").reduce((s, r) => s + r.pending, 0)), money: true },
        { label: "Collections (period)", value: receiptsTotal, money: true },
        { label: "Follow-ups (period)", value: followUps.length },
      ],
      tables: [
        {
          key: "recovery-pending",
          title: "Pending invoices (recovery list)",
          emptyText: "No pending sale invoices. Recovery is clear.",
          columns: [
            { key: "date", label: "Invoice Date", date: true },
            { key: "invoice_number", label: "Invoice" },
            { key: "party_name", label: "Party" },
            { key: "salesman_name", label: "Salesman" },
            { key: "due_date", label: "Due Date", date: true },
            { key: "grand_total", label: "Grand Total", numeric: true, money: true },
            { key: "pending", label: "Pending", numeric: true, money: true },
            { key: "overdue_days", label: "Overdue Days", numeric: true },
          ],
          rows: pending.map((r) => ({
            id: r.invoice_id, date: r.date, invoice_number: r.invoice_number,
            party_name: r.party_name, salesman_name: r.salesman_name ?? "",
            due_date: r.due_date, grand_total: r.grand_total, pending: r.pending,
            overdue_days: r.overdue_days,
          })),
        },
        {
          key: "recovery-followups",
          title: "Follow-ups in period",
          emptyText: "No follow-ups recorded in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "party", label: "Party" },
            { key: "status", label: "Status" },
            { key: "promise_date", label: "Promise Date", date: true },
            { key: "next_followup_date", label: "Next Follow-up", date: true },
            { key: "remarks", label: "Remarks" },
          ],
          rows: followUps.map((f) => ({
            id: f.id, date: f.date, party: partyName(f.party_id), status: f.status,
            promise_date: f.promise_date, next_followup_date: f.next_followup_date,
            remarks: f.remarks,
          })),
        },
      ],
    });
  }

  // ---- Ledger -----------------------------------------------------------------------
  if (can(user, "ledger", "view") && canSeeLedger(user)) {
    const tb = trialBalance(db, { from, to });
    const pl = canSeeProfit(user) ? profitLoss(db, { from, to }) : null;
    const bs = balanceSheet(db, to);
    const vouchersInPeriod = db.vouchers.filter((v) => v.status === "posted" && inP(v.date));
    sections.push({
      key: "ledger",
      label: "Ledger",
      note: "Trial balance for the period; balance-sheet figures are at period end. Full account/party ledgers are in the Ledger module.",
      stats: [
        { label: "Trial balance debit", value: tb.total_debit, money: true, hint: tb.balanced ? "Balanced" : "NOT balanced" },
        { label: "Trial balance credit", value: tb.total_credit, money: true },
        { label: "Vouchers posted (period)", value: vouchersInPeriod.length },
        ...(pl
          ? [
              { label: "Net sales (P&L)", value: pl.net_sales, money: true } as ReportStat,
              { label: "Gross profit", value: pl.gross_profit, money: true } as ReportStat,
              { label: "Total expenses (P&L)", value: pl.total_expenses, money: true } as ReportStat,
              { label: "Net profit", value: pl.net_profit, money: true } as ReportStat,
            ]
          : []),
        { label: "Total assets (period end)", value: bs.assets.total, money: true },
        { label: "Liabilities + equity", value: bs.total_liabilities_equity, money: true, hint: bs.balanced ? "Balanced" : "NOT balanced" },
      ],
      tables: [
        {
          key: "trial-balance",
          title: "Trial balance",
          emptyText: "No account balances in this period.",
          columns: [
            { key: "code", label: "Code" },
            { key: "name", label: "Account" },
            { key: "type", label: "Type" },
            { key: "opening_debit", label: "Opening Dr", numeric: true, money: true },
            { key: "opening_credit", label: "Opening Cr", numeric: true, money: true },
            { key: "period_debit", label: "Period Dr", numeric: true, money: true },
            { key: "period_credit", label: "Period Cr", numeric: true, money: true },
            { key: "debit", label: "Closing Dr", numeric: true, money: true },
            { key: "credit", label: "Closing Cr", numeric: true, money: true },
          ],
          rows: tb.rows.map((r) => ({
            id: r.account_id, code: r.code, name: r.name, type: r.type,
            opening_debit: r.opening_debit, opening_credit: r.opening_credit,
            period_debit: r.period_debit, period_credit: r.period_credit,
            debit: r.debit, credit: r.credit,
          })),
        },
      ],
    });
  }

  // ---- Radar ---------------------------------------------------------------------------
  if (can(user, "radar", "view")) {
    const alerts = db.alerts
      .filter((a) => inP(a.date))
      .sort((a, b) => (a.date === b.date ? (a.severity < b.severity ? -1 : 1) : a.date < b.date ? 1 : -1));
    sections.push({
      key: "radar",
      label: "Radar / Alerts",
      note: "Business alerts raised in the period.",
      stats: [
        { label: "Alerts (period)", value: alerts.length },
        { label: "High severity", value: alerts.filter((a) => a.severity === "high").length },
        { label: "Still new / unread", value: alerts.filter((a) => a.status === "new").length },
        { label: "Resolved", value: alerts.filter((a) => a.status === "resolved").length },
      ],
      tables: [
        {
          key: "radar-alerts",
          title: "Alerts in period",
          emptyText: "No alerts raised in this period.",
          columns: [
            { key: "date", label: "Date", date: true },
            { key: "severity", label: "Severity" },
            { key: "type", label: "Type" },
            { key: "message", label: "Alert" },
            { key: "record_label", label: "Record" },
            { key: "status", label: "Status" },
          ],
          rows: alerts.map((a) => ({
            id: a.id, date: a.date, severity: a.severity, type: a.type,
            message: a.message, record_label: a.record_label, status: a.status,
          })),
        },
      ],
    });
  }

  return { range: { from, to }, sections };
}
