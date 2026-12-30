// Data layer for Younis Melamine (ARCHITECTURE.md §1, §7, §8).
//
// Two backends, one interface:
//   - Supabase when NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are
//     set: reads via the service-role client (assembled into a Db snapshot
//     so the same pure report functions run); writes ONLY through SECURITY
//     DEFINER RPCs that mirror lib/domain rules.
//   - Local JSON (data/db.json) otherwise: seeded on first run; every
//     mutation validates against a cloned Db and writes only on success,
//     so a failed mutation changes nothing (atomic).

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { promises as fs } from "fs";
import { cookies } from "next/headers";
import { connection } from "next/server";
import path from "path";
import { cache } from "react";
import { randomUUID, scryptSync } from "crypto";
import type {
  Account,
  Alert,
  BankAccount,
  Category,
  ChatAnswer,
  Cheque,
  ChequeInput,
  Db,
  Employee,
  Expense,
  ExpenseInput,
  FollowUp,
  JournalInput,
  OpeningBalancesInput,
  OpeningStockInput,
  Party,
  PartyListRow,
  PhysicalCountInput,
  Product,
  ProductBatch,
  ProductFlow,
  ProductWithStock,
  PurchaseInput,
  PurchaseInvoice,
  PurchaseListRow,
  PurchaseReturn,
  PurchaseReturnInput,
  ReceiptInput,
  Role,
  SaleInput,
  SaleInvoice,
  SaleLineInput,
  SaleListRow,
  SaleReturn,
  SaleReturnInput,
  Salesman,
  Salary,
  SessionUser,
  Settings,
  StockAdjustmentInput,
  SupplierPaymentInput,
  TransferInput,
  Unit,
  UserProfile,
  Voucher,
} from "./types";
import { buildSeedDb } from "./seed";
import { DomainError, newId, round2 } from "./domain/money";
import { batchQtyOnHand, stockState } from "./domain/stock";
import {
  partyPayable,
  partyReceivable,
  purchasePending,
  purchaseReturnedTotal,
  salePending,
  saleReturnedTotal,
} from "./domain/ledger";
import * as doc from "./domain/documents";
import * as rep from "./domain/reports";
import { markAlertRead, runRadarChecks, snoozeAlert, visibleAlerts } from "./domain/radar";
import { answerQuestion } from "./domain/chatbot";
import { canSeeCost, isSalesmanRestricted } from "./permissions";

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

// ---------------------------------------------------------------------------
// Filters
// ---------------------------------------------------------------------------

export interface PageOpts {
  page?: number;
  pageSize?: number;
}

export interface ProductFilters extends PageOpts {
  search?: string;
  categoryId?: string;
  status?: "active" | "inactive" | "all";
  sort?: string;
}

export interface SaleFilters extends PageOpts {
  from?: string;
  to?: string;
  partyId?: string;
  salesmanId?: string;
  status?: string;
  search?: string;
}

export interface PartyFilters extends PageOpts {
  type?: string;
  search?: string;
  status?: "active" | "inactive" | "all";
}

export interface VoucherFilters extends PageOpts {
  type?: string;
  from?: string;
  to?: string;
  search?: string;
}

export interface ExpenseFilters extends PageOpts {
  from?: string;
  to?: string;
  headId?: string;
  search?: string;
}

export interface ChequeFilters extends PageOpts {
  status?: string;
  direction?: string;
  partyId?: string;
  from?: string;
  to?: string;
}

function paginate<T>(rows: T[], opts: PageOpts): { rows: T[]; total: number; page: number; pageSize: number } {
  const page = Math.max(1, opts.page ?? 1);
  const pageSize = Math.min(200, Math.max(1, opts.pageSize ?? 25));
  const start = (page - 1) * pageSize;
  return { rows: rows.slice(start, start + pageSize), total: rows.length, page, pageSize };
}

// ---------------------------------------------------------------------------
// Store interface
// ---------------------------------------------------------------------------

export interface Store {
  // Reads
  getSettings(user: SessionUser): Promise<Settings>;
  getRoles(user: SessionUser): Promise<Role[]>;
  getUsers(user: SessionUser): Promise<UserProfile[]>;
  getAuditLog(user: SessionUser, filters?: { entity?: string; userId?: string; action?: string; from?: string; to?: string } & PageOpts): Promise<{ rows: Db["audit_log"]; total: number }>;
  listProducts(user: SessionUser, filters?: ProductFilters): Promise<{ rows: ProductWithStock[]; total: number; page: number; pageSize: number }>;
  getProduct(user: SessionUser, id: string): Promise<{ product: ProductWithStock; price_history: Db["price_history"]; stock_ledger: ReturnType<typeof rep.stockLedger> } | null>;
  listCategories(user: SessionUser): Promise<Category[]>;
  listUnits(user: SessionUser): Promise<Unit[]>;
  getStockSummary(user: SessionUser, opts?: { search?: string; categoryId?: string; asOf?: string }): Promise<ReturnType<typeof rep.stockSummary>>;
  getStockLedger(user: SessionUser, productId: string, range?: rep.DateRange): Promise<ReturnType<typeof rep.stockLedger>>;
  listSales(user: SessionUser, filters?: SaleFilters): Promise<{ rows: SaleListRow[]; total: number; page: number; pageSize: number }>;
  getSale(user: SessionUser, id: string): Promise<{ invoice: SaleInvoice; lines: Db["sale_lines"]; allocations: Db["payment_allocations"]; returns: (SaleReturn & { lines: Db["sale_return_lines"] })[]; party: Party | null; salesman: Salesman | null; pending: number } | null>;
  listPurchases(user: SessionUser, filters?: SaleFilters): Promise<{ rows: PurchaseListRow[]; total: number; page: number; pageSize: number }>;
  getPurchase(user: SessionUser, id: string): Promise<{ invoice: PurchaseInvoice; lines: Db["purchase_lines"]; allocations: Db["payment_allocations"]; returns: (PurchaseReturn & { lines: Db["purchase_return_lines"] })[]; party: Party | null; pending: number } | null>;
  listParties(user: SessionUser, filters?: PartyFilters): Promise<{ rows: PartyListRow[]; total: number; page: number; pageSize: number }>;
  getParty(user: SessionUser, id: string): Promise<{ party: Party; receivable: number; payable: number; ledger: ReturnType<typeof rep.partyLedger>; aging: ReturnType<typeof rep.aging>; cheques: Cheque[]; followups: FollowUp[] } | null>;
  getPartyLedger(user: SessionUser, partyId: string, range?: rep.DateRange): Promise<ReturnType<typeof rep.partyLedger>>;
  getAging(user: SessionUser, type: "customer" | "supplier"): Promise<ReturnType<typeof rep.aging>>;
  getDeadParties(user: SessionUser, days?: number): Promise<ReturnType<typeof rep.deadParties>>;
  getDealerHistory(user: SessionUser, partyId: string): Promise<ReturnType<typeof rep.dealerHistory>>;
  getSupplierHistory(user: SessionUser, partyId: string): Promise<ReturnType<typeof rep.supplierHistory>>;
  listAccounts(user: SessionUser): Promise<Account[]>;
  listVouchers(user: SessionUser, filters?: VoucherFilters): Promise<{ rows: (Voucher & { total: number })[]; total: number; page: number; pageSize: number }>;
  getVoucher(user: SessionUser, id: string): Promise<{ voucher: Voucher; lines: Db["gl_lines"] } | null>;
  getAccountLedger(user: SessionUser, target: { accountId?: string; partyId?: string }, range?: rep.DateRange): Promise<ReturnType<typeof rep.accountLedger> | ReturnType<typeof rep.partyLedger>>;
  getTrialBalance(user: SessionUser, range?: rep.DateRange): Promise<ReturnType<typeof rep.trialBalance>>;
  getProfitLoss(user: SessionUser, range?: rep.DateRange): Promise<ReturnType<typeof rep.profitLoss> | null>;
  getBalanceSheet(user: SessionUser, asOf?: string): Promise<ReturnType<typeof rep.balanceSheet>>;
  getYearlyLedger(user: SessionUser, target: { accountId?: string; partyId?: string }, fy: string): Promise<ReturnType<typeof rep.yearlyLedger>>;
  getCashBook(user: SessionUser, range?: rep.DateRange): Promise<ReturnType<typeof rep.cashBook>>;
  getBankBook(user: SessionUser, bankAccountId: string, range?: rep.DateRange): Promise<ReturnType<typeof rep.bankBook>>;
  listBankAccounts(user: SessionUser): Promise<(BankAccount & { balance: number })[]>;
  listExpenses(user: SessionUser, filters?: ExpenseFilters): Promise<{ rows: (Expense & { head_name: string })[]; total: number; page: number; pageSize: number }>;
  getDayClosing(user: SessionUser, date: string): Promise<ReturnType<typeof rep.dayClosing>>;
  listEmployees(user: SessionUser): Promise<Employee[]>;
  getEmployee(user: SessionUser, id: string): Promise<{ employee: Employee; attendance_summary: { present: number; absent: number; leave: number; half_day: number; late: number }; advances: Db["employee_advances"]; salaries: Salary[] } | null>;
  getAttendanceSheet(user: SessionUser, month: string): Promise<{ employees: Employee[]; attendance: Db["attendance"]; month: string }>;
  listSalaries(user: SessionUser, month: string): Promise<(Salary & { employee_name: string })[]>;
  getSalary(user: SessionUser, id: string): Promise<(Salary & { employee: Employee | null }) | null>;
  listSalesmen(user: SessionUser): Promise<Salesman[]>;
  getSalesmanReport(user: SessionUser, id: string, range?: rep.DateRange): Promise<ReturnType<typeof rep.salesmanReport>>;
  getRecoveryPending(user: SessionUser, opts?: { salesmanId?: string }): Promise<ReturnType<typeof rep.recoveryPending>>;
  listFollowUps(user: SessionUser, opts?: { date?: string; partyId?: string }): Promise<(FollowUp & { party_name: string })[]>;
  getRecoveryHistory(user: SessionUser, opts?: { from?: string; to?: string; partyId?: string }): Promise<{ voucher: Voucher; party_name: string; amount: number }[]>;
  listCheques(user: SessionUser, filters?: ChequeFilters): Promise<{ rows: (Cheque & { party_name: string })[]; total: number; page: number; pageSize: number }>;
  getCheque(user: SessionUser, id: string): Promise<{ cheque: Cheque; events: Db["cheque_events"]; allocations: Db["payment_allocations"]; party: Party | null } | null>;
  getPartyCheques(user: SessionUser, partyId: string): Promise<Cheque[]>;
  getAlerts(user: SessionUser): Promise<Alert[]>;
  getDashboard(user: SessionUser, range?: rep.DateRange): Promise<ReturnType<typeof rep.dashboard>>;
  getModuleReports(user: SessionUser, range: { from: string; to: string }): Promise<rep.ModuleReports>;
  getChatHistory(user: SessionUser): Promise<Db["chat_messages"]>;
  getPeriodLocks(user: SessionUser): Promise<Db["period_locks"]>;

  // Mutations (mirror lib/domain/documents)
  updateSettings(user: SessionUser, patch: Partial<Settings>): Promise<Settings>;
  upsertRole(user: SessionUser, input: { id: string; name: string; perms: Role["perms"] }): Promise<Role>;
  setUserRole(user: SessionUser, userId: string, roleId: string, salesmanId?: string | null): Promise<void>;
  createUser(user: SessionUser, input: { email: string; display_name: string; role_id: string; salesman_id?: string | null; password?: string }): Promise<UserProfile>;
  togglePeriodLock(user: SessionUser, year: number, month: number, locked: boolean): Promise<void>;
  yearEndClosing(user: SessionUser, fy: string): Promise<Voucher>;
  backupExport(user: SessionUser): Promise<string>;
  backupRestore(user: SessionUser, json: string): Promise<void>;
  saveProduct(user: SessionUser, input: doc.ProductInput): Promise<Product>;
  deactivateProduct(user: SessionUser, id: string): Promise<Product>;
  deleteProduct(user: SessionUser, id: string): Promise<{ id: string }>;
  saveProductFlow(user: SessionUser, input: { id?: string; product_id: string; name: string; active?: boolean }): Promise<ProductFlow>;
  deleteProductFlow(user: SessionUser, id: string): Promise<{ id: string }>;
  saveProductBatch(user: SessionUser, input: { id?: string; product_id: string; flow_id: string; batch_no: string; expiry_date?: string | null; active?: boolean }): Promise<ProductBatch>;
  deleteProductBatch(user: SessionUser, id: string): Promise<{ id: string }>;
  saveCategory(user: SessionUser, input: { id?: string; name: string; parent_id?: string | null; active?: boolean }): Promise<Category>;
  saveUnit(user: SessionUser, input: { id?: string; name: string; active?: boolean }): Promise<Unit>;
  importProducts(user: SessionUser, rows: doc.ProductInput[]): Promise<{ created: number; updated: number; errors: string[] }>;
  openingStock(user: SessionUser, input: OpeningStockInput): Promise<Voucher>;
  openingBalances(user: SessionUser, input: OpeningBalancesInput): Promise<Voucher>;
  stockAdjustment(user: SessionUser, input: StockAdjustmentInput): Promise<{ number: string }>;
  physicalCount(user: SessionUser, input: PhysicalCountInput): Promise<{ number: string; differences: { product_id: string; system_qty: number; counted_qty: number; diff: number }[] }>;
  createSale(user: SessionUser, input: SaleInput): Promise<{ invoice: SaleInvoice; warnings: string[] }>;
  cancelSale(user: SessionUser, id: string, reason: string): Promise<SaleInvoice>;
  createSaleReturn(user: SessionUser, input: SaleReturnInput): Promise<SaleReturn>;
  cancelSaleReturn(user: SessionUser, id: string, reason: string): Promise<SaleReturn>;
  createPurchase(user: SessionUser, input: PurchaseInput): Promise<{ invoice: PurchaseInvoice; warnings: string[] }>;
  cancelPurchase(user: SessionUser, id: string, reason: string): Promise<PurchaseInvoice>;
  createPurchaseReturn(user: SessionUser, input: PurchaseReturnInput): Promise<PurchaseReturn>;
  cancelPurchaseReturn(user: SessionUser, id: string, reason: string): Promise<PurchaseReturn>;
  saveParty(user: SessionUser, input: doc.PartyInput): Promise<Party>;
  deactivateParty(user: SessionUser, id: string): Promise<Party>;
  addFollowUp(user: SessionUser, input: Parameters<typeof doc.addFollowUp>[2]): Promise<FollowUp>;
  createJournal(user: SessionUser, input: JournalInput): Promise<Voucher>;
  cancelVoucher(user: SessionUser, id: string, reason: string): Promise<Voucher>;
  saveAccount(user: SessionUser, input: Parameters<typeof doc.saveAccount>[2]): Promise<Account>;
  receivePayment(user: SessionUser, input: ReceiptInput): Promise<{ voucher: Voucher | null; cheque: Cheque | null }>;
  paySupplier(user: SessionUser, input: SupplierPaymentInput): Promise<{ voucher: Voucher | null; cheque: Cheque | null }>;
  addExpense(user: SessionUser, input: ExpenseInput): Promise<Expense>;
  cancelExpense(user: SessionUser, id: string, reason: string): Promise<Expense>;
  transfer(user: SessionUser, input: TransferInput): Promise<Voucher>;
  saveBankAccount(user: SessionUser, input: Parameters<typeof doc.saveBankAccount>[2]): Promise<BankAccount>;
  markCleared(user: SessionUser, lineId: string, cleared: boolean): Promise<void>;
  dayClosing(user: SessionUser, date: string, countedCash: number): Promise<Db["day_closings"][number]>;
  saveEmployee(user: SessionUser, input: doc.EmployeeInput): Promise<Employee>;
  markAttendance(user: SessionUser, entries: Parameters<typeof doc.markAttendance>[2]): Promise<number>;
  generateSalary(user: SessionUser, employeeId: string, month: string, opts?: { overtime?: number; date?: string }): Promise<Salary>;
  regenerateSalary(user: SessionUser, salaryId: string, opts?: { overtime?: number }): Promise<Salary>;
  paySalary(user: SessionUser, salaryId: string, mode: "cash" | "bank", bankAccountId?: string | null, date?: string): Promise<Salary>;
  addAdvance(user: SessionUser, input: Parameters<typeof doc.addAdvance>[2]): Promise<Db["employee_advances"][number]>;
  saveSalesman(user: SessionUser, input: doc.SalesmanInput): Promise<Salesman>;
  payCommission(user: SessionUser, salesmanId: string, amount: number, mode: "cash" | "bank", bankAccountId?: string | null, date?: string): Promise<Voucher>;
  createCheque(user: SessionUser, input: ChequeInput): Promise<Cheque>;
  depositCheque(user: SessionUser, id: string, bankAccountId: string, date: string): Promise<Cheque>;
  clearCheque(user: SessionUser, id: string, date: string, bankAccountId?: string): Promise<Cheque>;
  bounceCheque(user: SessionUser, id: string, date: string, charges?: number): Promise<Cheque>;
  cancelCheque(user: SessionUser, id: string, date: string, reason?: string): Promise<Cheque>;
  endorseCheque(user: SessionUser, id: string, supplierId: string, allocations?: { invoice_id: string; amount: number }[], date?: string): Promise<Cheque>;
  runRadarChecks(user: SessionUser): Promise<{ created: number; resolved: number }>;
  markAlertRead(user: SessionUser, alertId: string): Promise<Alert>;
  snoozeAlert(user: SessionUser, alertId: string, until: string): Promise<Alert>;
  askChat(user: SessionUser, question: string): Promise<ChatAnswer>;
  deleteMaster(user: SessionUser, table: string, id: string): Promise<{ id: string }>;
  saveFollowUp(user: SessionUser, input: Parameters<typeof doc.saveFollowUp>[2]): Promise<FollowUp>;
  deleteFollowUp(user: SessionUser, id: string): Promise<{ id: string }>;
  updateCheque(user: SessionUser, id: string, input: Partial<ChequeInput>): Promise<Cheque>;
  deleteCheque(user: SessionUser, id: string): Promise<{ id: string }>;
  editExpense(user: SessionUser, id: string, input: ExpenseInput): Promise<Expense>;
  deleteSalary(user: SessionUser, id: string): Promise<{ id: string }>;
  editAdvance(user: SessionUser, id: string, input: Parameters<typeof doc.addAdvance>[2]): Promise<Db["employee_advances"][number]>;
  deleteAdvance(user: SessionUser, id: string): Promise<{ id: string }>;
  deleteDayClosing(user: SessionUser, date: string): Promise<{ date: string }>;
  deleteRole(user: SessionUser, id: string): Promise<{ id: string }>;
  deleteUser(user: SessionUser, id: string): Promise<{ id: string }>;
  editChatMessage(user: SessionUser, id: string, text: string): Promise<{ id: string }>;
  deleteChatMessage(user: SessionUser, id: string): Promise<{ id: string }>;
  deleteCashEntry(user: SessionUser, voucherId: string, reason: string): Promise<Voucher>;
  editCashEntry(user: SessionUser, voucherId: string, input: { amount: number; date: string; narration?: string }): Promise<Voucher>;
  deleteStockEntry(user: SessionUser, docId: string): Promise<{ id: string }>;
}

export function getStore(): Store {
  return isSupabaseConfigured() ? new SupabaseStore() : new LocalStore();
}

// ---------------------------------------------------------------------------
// Shared read computations over a Db snapshot
// ---------------------------------------------------------------------------

function productWithStock(db: Db, user: SessionUser, product: Product): ProductWithStock {
  const state = stockState(db, product.id);
  const seeCost = canSeeCost(user);
  return {
    ...product,
    qty_on_hand: state.qty,
    avg_cost: seeCost ? round2(state.avg_cost * 10000) / 10000 : null,
    value: seeCost ? state.value : null,
    category_name: db.categories.find((c) => c.id === product.category_id)?.name ?? "",
    base_unit_name: db.units.find((u) => u.id === product.base_unit_id)?.name ?? "",
    units: db.product_units
      .filter((u) => u.product_id === product.id)
      .map((u) => ({ ...u, unit_name: db.units.find((x) => x.id === u.unit_id)?.name ?? "" })),
    flows: (db.product_flows ?? [])
      .filter((f) => f.product_id === product.id)
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((f) => ({
        ...f,
        batches: (db.product_batches ?? [])
          .filter((b) => b.flow_id === f.id && b.product_id === product.id)
          .slice()
          .sort((a, b) => a.batch_no.localeCompare(b.batch_no))
          .map((b) => ({ ...b, qty_on_hand: batchQtyOnHand(db, b.id) })),
      })),
  };
}

function saleRow(db: Db, invoice: SaleInvoice): SaleListRow {
  const party = db.parties.find((p) => p.id === invoice.party_id);
  const salesman = invoice.salesman_id ? db.salesmen.find((s) => s.id === invoice.salesman_id) : null;
  return {
    ...invoice,
    party_name: party?.name ?? "",
    salesman_name: salesman?.name ?? null,
    pending: salePending(db, invoice.id),
    returned_total: saleReturnedTotal(db, invoice.id),
  };
}

function purchaseRow(db: Db, invoice: PurchaseInvoice): PurchaseListRow {
  const party = db.parties.find((p) => p.id === invoice.party_id);
  return {
    ...invoice,
    party_name: party?.name ?? "",
    pending: purchasePending(db, invoice.id),
    returned_total: purchaseReturnedTotal(db, invoice.id),
  };
}

function partyRow(db: Db, party: Party): PartyListRow {
  const receivable = partyReceivable(db, party.id);
  const payable = partyPayable(db, party.id);
  const salesman = party.salesman_id ? db.salesmen.find((s) => s.id === party.salesman_id) : null;
  return {
    ...party,
    receivable,
    payable,
    balance: party.type === "supplier" ? payable : receivable,
    salesman_name: salesman?.name ?? null,
  };
}

function scopeSalesmanId(user: SessionUser): string | null {
  return isSalesmanRestricted(user) ? user.salesman_id : null;
}

abstract class BaseStore implements Store {
  protected abstract loadDb(): Promise<Db>;
  protected abstract mutate<T>(fn: (db: Db) => T): Promise<T>;

  async getSettings(): Promise<Settings> {
    return (await this.loadDb()).settings;
  }
  async getRoles(): Promise<Role[]> {
    return (await this.loadDb()).roles;
  }
  async getUsers(user: SessionUser): Promise<UserProfile[]> {
    if (user.role.key !== "admin") throw new DomainError("Only Admin can view users.");
    return (await this.loadDb()).users;
  }
  async getAuditLog(user: SessionUser, filters: { entity?: string; userId?: string; action?: string; from?: string; to?: string } & PageOpts = {}) {
    if (user.role.key !== "admin" && !user.role.perms.modules.audit.includes("view"))
      throw new DomainError("Your role cannot view the audit log.");
    const db = await this.loadDb();
    let rows = db.audit_log.slice().sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
    if (filters.entity) rows = rows.filter((r) => r.entity === filters.entity);
    if (filters.action) rows = rows.filter((r) => r.action.toLowerCase().includes(filters.action!.toLowerCase()));
    if (filters.userId) rows = rows.filter((r) => r.user_id === filters.userId);
    if (filters.from) rows = rows.filter((r) => r.created_at.slice(0, 10) >= filters.from!);
    if (filters.to) rows = rows.filter((r) => r.created_at.slice(0, 10) <= filters.to!);
    const page = paginate(rows, filters);
    return { rows: page.rows, total: page.total };
  }
  async listProducts(user: SessionUser, filters: ProductFilters = {}) {
    const db = await this.loadDb();
    let rows = db.products.slice();
    const status = filters.status ?? "all";
    if (status === "active") rows = rows.filter((p) => p.active);
    if (status === "inactive") rows = rows.filter((p) => !p.active);
    if (filters.categoryId) rows = rows.filter((p) => p.category_id === filters.categoryId);
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || (p.barcode ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    if (filters.sort === "code") rows.sort((a, b) => a.code.localeCompare(b.code));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((p) => productWithStock(db, user, p)) };
  }
  async getProduct(user: SessionUser, id: string) {
    const db = await this.loadDb();
    const product = db.products.find((p) => p.id === id);
    if (!product) return null;
    return {
      product: productWithStock(db, user, product),
      price_history: db.price_history.filter((h) => h.product_id === id).sort((a, b) => (a.changed_at < b.changed_at ? 1 : -1)),
      stock_ledger: rep.stockLedger(db, id, {}),
    };
  }
  async listCategories(): Promise<Category[]> {
    return (await this.loadDb()).categories.slice().sort((a, b) => a.name.localeCompare(b.name));
  }
  async listUnits(): Promise<Unit[]> {
    return (await this.loadDb()).units.slice().sort((a, b) => a.name.localeCompare(b.name));
  }
  async getStockSummary(user: SessionUser, opts: { search?: string; categoryId?: string; asOf?: string } = {}) {
    return rep.stockSummary(await this.loadDb(), user, opts);
  }
  async getStockLedger(_user: SessionUser, productId: string, range: rep.DateRange = {}) {
    return rep.stockLedger(await this.loadDb(), productId, range);
  }
  async listSales(user: SessionUser, filters: SaleFilters = {}) {
    const db = await this.loadDb();
    let rows = db.sale_invoices.slice();
    const scoped = scopeSalesmanId(user);
    if (scoped) rows = rows.filter((i) => (i.salesman_id ?? db.parties.find((p) => p.id === i.party_id)?.salesman_id) === scoped);
    if (filters.from) rows = rows.filter((i) => i.date >= filters.from!);
    if (filters.to) rows = rows.filter((i) => i.date <= filters.to!);
    if (filters.partyId) rows = rows.filter((i) => i.party_id === filters.partyId);
    if (filters.salesmanId) rows = rows.filter((i) => i.salesman_id === filters.salesmanId);
    if (filters.status) rows = rows.filter((i) => i.status === filters.status);
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((i) => i.number.toLowerCase().includes(q) || (db.parties.find((p) => p.id === i.party_id)?.name ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((i) => saleRow(db, i)) };
  }
  async getSale(user: SessionUser, id: string) {
    const db = await this.loadDb();
    const invoice = db.sale_invoices.find((i) => i.id === id);
    if (!invoice) return null;
    const scoped = scopeSalesmanId(user);
    if (scoped && (invoice.salesman_id ?? db.parties.find((p) => p.id === invoice.party_id)?.salesman_id) !== scoped) return null;
    return {
      invoice,
      lines: db.sale_lines.filter((l) => l.invoice_id === id),
      allocations: db.payment_allocations.filter((a) => a.invoice_type === "sale" && a.invoice_id === id),
      returns: db.sale_returns.filter((r) => r.invoice_id === id).map((r) => ({ ...r, lines: db.sale_return_lines.filter((l) => l.return_id === r.id) })),
      party: db.parties.find((p) => p.id === invoice.party_id) ?? null,
      salesman: invoice.salesman_id ? (db.salesmen.find((s) => s.id === invoice.salesman_id) ?? null) : null,
      pending: salePending(db, id),
    };
  }
  async listPurchases(_user: SessionUser, filters: SaleFilters = {}) {
    const db = await this.loadDb();
    let rows = db.purchase_invoices.slice();
    if (filters.from) rows = rows.filter((i) => i.date >= filters.from!);
    if (filters.to) rows = rows.filter((i) => i.date <= filters.to!);
    if (filters.partyId) rows = rows.filter((i) => i.party_id === filters.partyId);
    if (filters.status) rows = rows.filter((i) => i.status === filters.status);
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((i) => i.number.toLowerCase().includes(q) || (i.supplier_bill_no ?? "").toLowerCase().includes(q) || (db.parties.find((p) => p.id === i.party_id)?.name ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((i) => purchaseRow(db, i)) };
  }
  async getPurchase(_user: SessionUser, id: string) {
    const db = await this.loadDb();
    const invoice = db.purchase_invoices.find((i) => i.id === id);
    if (!invoice) return null;
    return {
      invoice,
      lines: db.purchase_lines.filter((l) => l.invoice_id === id),
      allocations: db.payment_allocations.filter((a) => a.invoice_type === "purchase" && a.invoice_id === id),
      returns: db.purchase_returns.filter((r) => r.invoice_id === id).map((r) => ({ ...r, lines: db.purchase_return_lines.filter((l) => l.return_id === r.id) })),
      party: db.parties.find((p) => p.id === invoice.party_id) ?? null,
      pending: purchasePending(db, id),
    };
  }
  async listParties(user: SessionUser, filters: PartyFilters = {}) {
    const db = await this.loadDb();
    let rows = db.parties.slice();
    const scoped = scopeSalesmanId(user);
    if (scoped) rows = rows.filter((p) => p.salesman_id === scoped || p.is_walkin);
    const status = filters.status ?? "all";
    if (status === "active") rows = rows.filter((p) => p.active);
    if (status === "inactive") rows = rows.filter((p) => !p.active);
    if (filters.type) rows = rows.filter((p) => p.type === filters.type || (filters.type === "customer" && p.type === "both"));
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((p) => p.name.toLowerCase().includes(q) || p.code.toLowerCase().includes(q) || (p.phone ?? "").includes(q));
    }
    rows.sort((a, b) => a.name.localeCompare(b.name));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((p) => partyRow(db, p)) };
  }
  async getParty(_user: SessionUser, id: string) {
    const db = await this.loadDb();
    const party = db.parties.find((p) => p.id === id);
    if (!party) return null;
    return {
      party,
      receivable: partyReceivable(db, id),
      payable: partyPayable(db, id),
      ledger: rep.partyLedger(db, id, {}),
      aging: rep.aging(db, party.type === "supplier" ? "supplier" : "customer").filter((r) => r.party_id === id),
      cheques: db.cheques.filter((c) => c.party_id === id).sort((a, b) => (a.due_date < b.due_date ? -1 : 1)),
      followups: db.follow_ups.filter((f) => f.party_id === id).sort((a, b) => (a.date < b.date ? 1 : -1)),
    };
  }
  async getPartyLedger(_user: SessionUser, partyId: string, range: rep.DateRange = {}) {
    return rep.partyLedger(await this.loadDb(), partyId, range);
  }
  async getAging(_user: SessionUser, type: "customer" | "supplier") {
    return rep.aging(await this.loadDb(), type);
  }
  async getDeadParties(_user: SessionUser, days?: number) {
    return rep.deadParties(await this.loadDb(), days);
  }
  async getDealerHistory(_user: SessionUser, partyId: string) {
    return rep.dealerHistory(await this.loadDb(), partyId);
  }
  async getSupplierHistory(_user: SessionUser, partyId: string) {
    return rep.supplierHistory(await this.loadDb(), partyId);
  }
  async listAccounts(): Promise<Account[]> {
    return (await this.loadDb()).accounts.slice().sort((a, b) => a.code.localeCompare(b.code));
  }
  async listVouchers(_user: SessionUser, filters: VoucherFilters = {}) {
    const db = await this.loadDb();
    let rows = db.vouchers.slice();
    if (filters.type) rows = rows.filter((v) => v.type === filters.type);
    if (filters.from) rows = rows.filter((v) => v.date >= filters.from!);
    if (filters.to) rows = rows.filter((v) => v.date <= filters.to!);
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((v) => v.number.toLowerCase().includes(q) || (v.narration ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => (a.date === b.date ? (a.number < b.number ? 1 : -1) : a.date < b.date ? 1 : -1));
    const page = paginate(rows, filters);
    return {
      ...page,
      rows: page.rows.map((v) => ({
        ...v,
        total: round2(db.gl_lines.filter((l) => l.voucher_id === v.id).reduce((s, l) => s + l.debit, 0)),
      })),
    };
  }
  async getVoucher(_user: SessionUser, id: string) {
    const db = await this.loadDb();
    const voucher = db.vouchers.find((v) => v.id === id);
    if (!voucher) return null;
    return { voucher, lines: db.gl_lines.filter((l) => l.voucher_id === id) };
  }
  async getAccountLedger(_user: SessionUser, target: { accountId?: string; partyId?: string }, range: rep.DateRange = {}) {
    const db = await this.loadDb();
    if (target.partyId) return rep.partyLedger(db, target.partyId, range);
    if (!target.accountId) throw new DomainError("Select an account or a party.");
    return rep.accountLedger(db, target.accountId, range);
  }
  async getTrialBalance(_user: SessionUser, range: rep.DateRange = {}) {
    return rep.trialBalance(await this.loadDb(), range);
  }
  async getProfitLoss(user: SessionUser, range: rep.DateRange = {}) {
    const { canSeeProfit } = await import("./permissions");
    if (!canSeeProfit(user)) return null;
    return rep.profitLoss(await this.loadDb(), range);
  }
  async getBalanceSheet(_user: SessionUser, asOf?: string) {
    return rep.balanceSheet(await this.loadDb(), asOf);
  }
  async getYearlyLedger(_user: SessionUser, target: { accountId?: string; partyId?: string }, fy: string) {
    return rep.yearlyLedger(await this.loadDb(), { account_id: target.accountId, party_id: target.partyId }, fy);
  }
  async getCashBook(_user: SessionUser, range: rep.DateRange = {}) {
    return rep.cashBook(await this.loadDb(), range);
  }
  async getBankBook(_user: SessionUser, bankAccountId: string, range: rep.DateRange = {}) {
    return rep.bankBook(await this.loadDb(), bankAccountId, range);
  }
  async listBankAccounts() {
    const db = await this.loadDb();
    const { accountBalance } = await import("./domain/ledger");
    return db.bank_accounts.map((b) => ({ ...b, balance: accountBalance(db, b.gl_account_id) }));
  }
  async listExpenses(_user: SessionUser, filters: ExpenseFilters = {}) {
    const db = await this.loadDb();
    let rows = db.expenses.slice();
    if (filters.from) rows = rows.filter((e) => e.date >= filters.from!);
    if (filters.to) rows = rows.filter((e) => e.date <= filters.to!);
    if (filters.headId) rows = rows.filter((e) => e.head_account_id === filters.headId);
    if (filters.search) {
      const q = filters.search.toLowerCase();
      rows = rows.filter((e) => (e.remarks ?? "").toLowerCase().includes(q) || (db.accounts.find((a) => a.id === e.head_account_id)?.name ?? "").toLowerCase().includes(q));
    }
    rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((e) => ({ ...e, head_name: db.accounts.find((a) => a.id === e.head_account_id)?.name ?? "" })) };
  }
  async getDayClosing(_user: SessionUser, date: string) {
    return rep.dayClosing(await this.loadDb(), date);
  }
  async listEmployees(user: SessionUser): Promise<Employee[]> {
    const db = await this.loadDb();
    const rows = db.employees.slice().sort((a, b) => a.name.localeCompare(b.name));
    const { canSeeSalary } = await import("./permissions");
    if (!canSeeSalary(user)) return rows.map((e) => ({ ...e, basic: 0, allowances: 0 }));
    return rows;
  }
  async getEmployee(user: SessionUser, id: string) {
    const db = await this.loadDb();
    const employee = db.employees.find((e) => e.id === id);
    if (!employee) return null;
    const { canSeeSalary } = await import("./permissions");
    const seeSalary = canSeeSalary(user);
    const attendance = db.attendance.filter((a) => a.employee_id === id);
    return {
      employee: seeSalary ? employee : { ...employee, basic: 0, allowances: 0 },
      attendance_summary: {
        present: attendance.filter((a) => a.status === "present").length,
        absent: attendance.filter((a) => a.status === "absent").length,
        leave: attendance.filter((a) => a.status === "leave").length,
        half_day: attendance.filter((a) => a.status === "half_day").length,
        late: attendance.filter((a) => a.status === "late").length,
      },
      advances: seeSalary ? db.employee_advances.filter((a) => a.employee_id === id) : [],
      salaries: seeSalary ? db.salaries.filter((s) => s.employee_id === id) : [],
    };
  }
  async getAttendanceSheet(_user: SessionUser, month: string) {
    const db = await this.loadDb();
    return {
      employees: db.employees.filter((e) => e.status === "active").sort((a, b) => a.name.localeCompare(b.name)),
      attendance: db.attendance.filter((a) => a.date.startsWith(month)),
      month,
    };
  }
  async listSalaries(user: SessionUser, month: string) {
    const { canSeeSalary } = await import("./permissions");
    if (!canSeeSalary(user)) throw new DomainError("Your role cannot view salaries.");
    const db = await this.loadDb();
    return db.salaries
      .filter((s) => s.month === month)
      .map((s) => ({ ...s, employee_name: db.employees.find((e) => e.id === s.employee_id)?.name ?? "" }));
  }
  async getSalary(user: SessionUser, id: string) {
    const { canSeeSalary } = await import("./permissions");
    if (!canSeeSalary(user)) throw new DomainError("Your role cannot view salaries.");
    const db = await this.loadDb();
    const salary = db.salaries.find((s) => s.id === id);
    if (!salary) return null;
    return { ...salary, employee: db.employees.find((e) => e.id === salary.employee_id) ?? null };
  }
  async listSalesmen(): Promise<Salesman[]> {
    return (await this.loadDb()).salesmen.slice().sort((a, b) => a.name.localeCompare(b.name));
  }
  async getSalesmanReport(user: SessionUser, id: string, range: rep.DateRange = {}) {
    const scoped = scopeSalesmanId(user);
    if (scoped && scoped !== id) throw new DomainError("You can only view your own report.");
    return rep.salesmanReport(await this.loadDb(), id, range);
  }
  async getRecoveryPending(user: SessionUser, opts: { salesmanId?: string } = {}) {
    const scoped = scopeSalesmanId(user);
    return rep.recoveryPending(await this.loadDb(), { salesmanId: scoped ?? opts.salesmanId });
  }
  async listFollowUps(_user: SessionUser, opts: { date?: string; partyId?: string } = {}) {
    const db = await this.loadDb();
    let rows = db.follow_ups.slice();
    if (opts.date) rows = rows.filter((f) => f.next_followup_date === opts.date || f.date === opts.date);
    if (opts.partyId) rows = rows.filter((f) => f.party_id === opts.partyId);
    rows.sort((a, b) => (a.date < b.date ? 1 : -1));
    return rows.map((f) => ({ ...f, party_name: db.parties.find((p) => p.id === f.party_id)?.name ?? "" }));
  }
  async getRecoveryHistory(_user: SessionUser, opts: { from?: string; to?: string; partyId?: string } = {}) {
    const db = await this.loadDb();
    const arId = db.accounts.find((a) => a.code === "1010")?.id;
    return db.vouchers
      .filter((v) => v.status === "posted" && (v.type === "cash_receipt" || v.type === "bank_receipt"))
      .filter((v) => (!opts.from || v.date >= opts.from) && (!opts.to || v.date <= opts.to))
      .map((v) => {
        const arLine = db.gl_lines.find((l) => l.voucher_id === v.id && l.account_id === arId);
        return { voucher: v, party_name: arLine?.party_id ? (db.parties.find((p) => p.id === arLine.party_id)?.name ?? "") : "", amount: arLine?.credit ?? 0, party_id: arLine?.party_id ?? null };
      })
      .filter((r) => !opts.partyId || r.party_id === opts.partyId)
      .sort((a, b) => (a.voucher.date < b.voucher.date ? 1 : -1))
      .map(({ voucher, party_name, amount }) => ({ voucher, party_name, amount }));
  }
  async listCheques(_user: SessionUser, filters: ChequeFilters = {}) {
    const db = await this.loadDb();
    let rows = db.cheques.slice();
    if (filters.status) rows = rows.filter((c) => c.status === filters.status);
    if (filters.direction) rows = rows.filter((c) => c.direction === filters.direction);
    if (filters.partyId) rows = rows.filter((c) => c.party_id === filters.partyId);
    if (filters.from) rows = rows.filter((c) => c.due_date >= filters.from!);
    if (filters.to) rows = rows.filter((c) => c.due_date <= filters.to!);
    rows.sort((a, b) => (a.due_date < b.due_date ? -1 : 1));
    const page = paginate(rows, filters);
    return { ...page, rows: page.rows.map((c) => ({ ...c, party_name: db.parties.find((p) => p.id === c.party_id)?.name ?? "" })) };
  }
  async getCheque(_user: SessionUser, id: string) {
    const db = await this.loadDb();
    const cheque = db.cheques.find((c) => c.id === id);
    if (!cheque) return null;
    return {
      cheque,
      events: db.cheque_events.filter((e) => e.cheque_id === id).sort((a, b) => (a.date < b.date ? -1 : 1)),
      allocations: db.payment_allocations.filter((a) => a.cheque_id === id),
      party: db.parties.find((p) => p.id === cheque.party_id) ?? null,
    };
  }
  async getPartyCheques(_user: SessionUser, partyId: string): Promise<Cheque[]> {
    return (await this.loadDb()).cheques.filter((c) => c.party_id === partyId);
  }
  async getAlerts(user: SessionUser): Promise<Alert[]> {
    return visibleAlerts(await this.loadDb(), user);
  }
  async getDashboard(user: SessionUser, range: rep.DateRange = {}) {
    return rep.dashboard(await this.loadDb(), user, range);
  }
  async getModuleReports(user: SessionUser, range: { from: string; to: string }) {
    const { can } = await import("./permissions");
    if (!can(user, "reports", "view"))
      throw new DomainError("Your role cannot view Reports.");
    return rep.moduleReports(await this.loadDb(), user, range);
  }
  async getChatHistory(user: SessionUser) {
    return (await this.loadDb()).chat_messages.filter((m) => m.user_id === user.id);
  }
  async getPeriodLocks() {
    return (await this.loadDb()).period_locks;
  }

  // Mutations delegate to the backend-specific mutate().
  updateSettings(user: SessionUser, patch: Partial<Settings>) { return this.mutate((db) => doc.updateSettings(db, user, patch)); }
  upsertRole(user: SessionUser, input: { id: string; name: string; perms: Role["perms"] }) { return this.mutate((db) => doc.upsertRole(db, user, input)); }
  async setUserRole(user: SessionUser, userId: string, roleId: string, salesmanId?: string | null): Promise<void> {
    await this.mutate((db) => {
      if (user.role.key !== "admin") throw new DomainError("Only Admin can change user roles.");
      const profile = db.users.find((u) => u.id === userId);
      if (!profile) throw new DomainError("User not found.");
      if (!db.roles.some((r) => r.id === roleId)) throw new DomainError("Role not found.");
      profile.role_id = roleId;
      profile.salesman_id = salesmanId ?? null;
      const demo = db.demo_users.find((u) => u.id === userId);
      if (demo) {
        demo.role_id = roleId;
        demo.salesman_id = salesmanId ?? null;
      }
    });
  }
  createUser(user: SessionUser, input: { email: string; display_name: string; role_id: string; salesman_id?: string | null; password?: string }) {
    return this.mutate((db) => {
      if (user.role.key !== "admin") throw new DomainError("Only Admin can create users.");
      const email = input.email.trim().toLowerCase();
      if (!email) throw new DomainError("Email is required.");
      if (db.users.some((u) => u.email === email)) throw new DomainError("A user with this email already exists.");
      if (!db.roles.some((r) => r.id === input.role_id)) throw new DomainError("Role not found.");
      const profile: UserProfile = { id: newId(), email, display_name: input.display_name.trim() || email, role_id: input.role_id, salesman_id: input.salesman_id ?? null, active: true };
      db.users.push(profile);
      if (!isSupabaseConfigured()) {
        const salt = randomUUID();
        db.demo_users.push({ ...profile, password_hash: scryptSync(input.password || "demo1234", salt, 64).toString("hex"), salt });
      }
      return profile;
    });
  }
  async togglePeriodLock(user: SessionUser, year: number, month: number, locked: boolean): Promise<void> {
    await this.mutate((db) => doc.togglePeriodLock(db, user, year, month, locked));
  }
  yearEndClosing(user: SessionUser, fy: string) { return this.mutate((db) => doc.yearEndClosing(db, user, fy)); }
  backupExport(user: SessionUser) { return this.mutate((db) => doc.backupExport(db, user)); }
  async backupRestore(user: SessionUser, json: string): Promise<void> {
    await this.mutate((db) => doc.backupRestore(db, user, json));
  }
  saveProduct(user: SessionUser, input: doc.ProductInput) { return this.mutate((db) => doc.saveProduct(db, user, input)); }
  deactivateProduct(user: SessionUser, id: string) { return this.mutate((db) => doc.deactivateProduct(db, user, id)); }
  deleteProduct(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteProduct(db, user, id)); }
  saveProductFlow(user: SessionUser, input: { id?: string; product_id: string; name: string; active?: boolean }) { return this.mutate((db) => doc.saveProductFlow(db, user, input)); }
  deleteProductFlow(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteProductFlow(db, user, id)); }
  saveProductBatch(user: SessionUser, input: { id?: string; product_id: string; flow_id: string; batch_no: string; expiry_date?: string | null; active?: boolean }) { return this.mutate((db) => doc.saveProductBatch(db, user, input)); }
  deleteProductBatch(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteProductBatch(db, user, id)); }
  saveCategory(user: SessionUser, input: { id?: string; name: string; parent_id?: string | null; active?: boolean }) { return this.mutate((db) => doc.saveCategory(db, user, input)); }
  saveUnit(user: SessionUser, input: { id?: string; name: string; active?: boolean }) { return this.mutate((db) => doc.saveUnit(db, user, input)); }
  importProducts(user: SessionUser, rows: doc.ProductInput[]) { return this.mutate((db) => doc.importProducts(db, user, rows)); }
  openingStock(user: SessionUser, input: OpeningStockInput) { return this.mutate((db) => doc.openingStock(db, user, input)); }
  openingBalances(user: SessionUser, input: OpeningBalancesInput) { return this.mutate((db) => doc.openingBalances(db, user, input)); }
  stockAdjustment(user: SessionUser, input: StockAdjustmentInput) { return this.mutate((db) => ({ number: doc.stockAdjustment(db, user, input).number })); }
  physicalCount(user: SessionUser, input: PhysicalCountInput) { return this.mutate((db) => { const r = doc.physicalCount(db, user, input); return { number: r.number, differences: r.differences }; }); }
  createSale(user: SessionUser, input: SaleInput) { return this.mutate((db) => doc.createSale(db, user, input)); }
  cancelSale(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelSale(db, user, id, reason)); }
  createSaleReturn(user: SessionUser, input: SaleReturnInput) { return this.mutate((db) => doc.createSaleReturn(db, user, input)); }
  cancelSaleReturn(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelSaleReturn(db, user, id, reason)); }
  createPurchase(user: SessionUser, input: PurchaseInput) { return this.mutate((db) => doc.createPurchase(db, user, input)); }
  cancelPurchase(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelPurchase(db, user, id, reason)); }
  createPurchaseReturn(user: SessionUser, input: PurchaseReturnInput) { return this.mutate((db) => doc.createPurchaseReturn(db, user, input)); }
  cancelPurchaseReturn(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelPurchaseReturn(db, user, id, reason)); }
  saveParty(user: SessionUser, input: doc.PartyInput) { return this.mutate((db) => doc.saveParty(db, user, input)); }
  deactivateParty(user: SessionUser, id: string) { return this.mutate((db) => doc.deactivateParty(db, user, id)); }
  addFollowUp(user: SessionUser, input: Parameters<typeof doc.addFollowUp>[2]) { return this.mutate((db) => doc.addFollowUp(db, user, input)); }
  createJournal(user: SessionUser, input: JournalInput) { return this.mutate((db) => doc.createJournal(db, user, input)); }
  cancelVoucher(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelVoucher(db, user, id, reason)); }
  saveAccount(user: SessionUser, input: Parameters<typeof doc.saveAccount>[2]) { return this.mutate((db) => doc.saveAccount(db, user, input)); }
  receivePayment(user: SessionUser, input: ReceiptInput) { return this.mutate((db) => doc.receivePayment(db, user, input)); }
  paySupplier(user: SessionUser, input: SupplierPaymentInput) { return this.mutate((db) => doc.paySupplier(db, user, input)); }
  addExpense(user: SessionUser, input: ExpenseInput) { return this.mutate((db) => doc.addExpense(db, user, input)); }
  cancelExpense(user: SessionUser, id: string, reason: string) { return this.mutate((db) => doc.cancelExpense(db, user, id, reason)); }
  transfer(user: SessionUser, input: TransferInput) { return this.mutate((db) => doc.transfer(db, user, input)); }
  saveBankAccount(user: SessionUser, input: Parameters<typeof doc.saveBankAccount>[2]) { return this.mutate((db) => doc.saveBankAccount(db, user, input)); }
  async markCleared(user: SessionUser, lineId: string, cleared: boolean): Promise<void> {
    await this.mutate((db) => doc.markCleared(db, user, lineId, cleared));
  }
  dayClosing(user: SessionUser, date: string, countedCash: number) { return this.mutate((db) => doc.dayClosing(db, user, date, countedCash)); }
  saveEmployee(user: SessionUser, input: doc.EmployeeInput) { return this.mutate((db) => doc.saveEmployee(db, user, input)); }
  markAttendance(user: SessionUser, entries: Parameters<typeof doc.markAttendance>[2]) { return this.mutate((db) => doc.markAttendance(db, user, entries)); }
  generateSalary(user: SessionUser, employeeId: string, month: string, opts?: { overtime?: number; date?: string }) { return this.mutate((db) => doc.generateSalary(db, user, employeeId, month, opts)); }
  regenerateSalary(user: SessionUser, salaryId: string, opts?: { overtime?: number }) { return this.mutate((db) => doc.regenerateSalary(db, user, salaryId, opts)); }
  paySalary(user: SessionUser, salaryId: string, mode: "cash" | "bank", bankAccountId?: string | null, date?: string) { return this.mutate((db) => doc.paySalary(db, user, salaryId, mode, bankAccountId, date)); }
  addAdvance(user: SessionUser, input: Parameters<typeof doc.addAdvance>[2]) { return this.mutate((db) => doc.addAdvance(db, user, input)); }
  saveSalesman(user: SessionUser, input: doc.SalesmanInput) { return this.mutate((db) => doc.saveSalesman(db, user, input)); }
  payCommission(user: SessionUser, salesmanId: string, amount: number, mode: "cash" | "bank", bankAccountId?: string | null, date?: string) { return this.mutate((db) => doc.payCommission(db, user, salesmanId, amount, mode, bankAccountId, date)); }
  createCheque(user: SessionUser, input: ChequeInput) { return this.mutate((db) => doc.createCheque(db, user, input)); }
  depositCheque(user: SessionUser, id: string, bankAccountId: string, date: string) { return this.mutate((db) => doc.depositCheque(db, user, id, bankAccountId, date)); }
  clearCheque(user: SessionUser, id: string, date: string, bankAccountId?: string) { return this.mutate((db) => doc.clearCheque(db, user, id, date, bankAccountId)); }
  bounceCheque(user: SessionUser, id: string, date: string, charges?: number) { return this.mutate((db) => doc.bounceCheque(db, user, id, date, charges)); }
  cancelCheque(user: SessionUser, id: string, date: string, reason?: string) { return this.mutate((db) => doc.cancelCheque(db, user, id, date, reason)); }
  endorseCheque(user: SessionUser, id: string, supplierId: string, allocations?: { invoice_id: string; amount: number }[], date?: string) { return this.mutate((db) => doc.endorseCheque(db, user, id, supplierId, allocations, date)); }
  runRadarChecks(user: SessionUser) { void user; return this.mutate((db) => runRadarChecks(db)); }
  markAlertRead(user: SessionUser, alertId: string) { return this.mutate((db) => markAlertRead(db, user, alertId)); }
  snoozeAlert(user: SessionUser, alertId: string, until: string) { return this.mutate((db) => snoozeAlert(db, user, alertId, until)); }
  askChat(user: SessionUser, question: string) {
    return this.mutate((db) => {
      const answer = answerQuestion(db, user, question);
      const now = new Date().toISOString();
      db.chat_messages.push({ id: newId(), user_id: user.id, role: "user", text: question, created_at: now });
      db.chat_messages.push({ id: newId(), user_id: user.id, role: "bot", text: answer.text, created_at: now });
      return answer;
    });
  }
  deleteMaster(user: SessionUser, table: string, id: string) { return this.mutate((db) => doc.deleteMaster(db, user, table, id)); }
  saveFollowUp(user: SessionUser, input: Parameters<typeof doc.saveFollowUp>[2]) { return this.mutate((db) => doc.saveFollowUp(db, user, input)); }
  deleteFollowUp(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteFollowUp(db, user, id)); }
  updateCheque(user: SessionUser, id: string, input: Partial<ChequeInput>) { return this.mutate((db) => doc.updateCheque(db, user, id, input)); }
  deleteCheque(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteCheque(db, user, id)); }
  editExpense(user: SessionUser, id: string, input: ExpenseInput) { return this.mutate((db) => doc.editExpense(db, user, id, input)); }
  deleteSalary(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteSalary(db, user, id)); }
  editAdvance(user: SessionUser, id: string, input: Parameters<typeof doc.addAdvance>[2]) { return this.mutate((db) => doc.editAdvance(db, user, id, input)); }
  deleteAdvance(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteAdvance(db, user, id)); }
  deleteDayClosing(user: SessionUser, date: string) { return this.mutate((db) => doc.deleteDayClosing(db, user, date)); }
  deleteRole(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteRole(db, user, id)); }
  deleteUser(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteUser(db, user, id)); }
  editChatMessage(user: SessionUser, id: string, text: string) { return this.mutate((db) => doc.editChatMessage(db, user, id, text)); }
  deleteChatMessage(user: SessionUser, id: string) { return this.mutate((db) => doc.deleteChatMessage(db, user, id)); }
  deleteCashEntry(user: SessionUser, voucherId: string, reason: string) { return this.mutate((db) => doc.deleteCashEntry(db, user, voucherId, reason)); }
  editCashEntry(user: SessionUser, voucherId: string, input: { amount: number; date: string; narration?: string }) { return this.mutate((db) => doc.editCashEntry(db, user, voucherId, input)); }
  deleteStockEntry(user: SessionUser, docId: string) { return this.mutate((db) => doc.deleteStockEntry(db, user, docId)); }
}

// ---------------------------------------------------------------------------
// Local JSON backend (demo mode)
// ---------------------------------------------------------------------------

const LOCAL_DB_PATH = path.join(process.cwd(), "data", "db.json");

export async function readLocalDb(): Promise<Db> {
  try {
    const raw = await fs.readFile(LOCAL_DB_PATH, "utf-8");
    const parsed = JSON.parse(raw) as Db;
    if (!parsed.settings || !Array.isArray(parsed.products)) throw new Error("bad db");
    // Older local db.json files predate product flows/batches.
    if (!Array.isArray(parsed.product_flows)) parsed.product_flows = [];
    if (!Array.isArray(parsed.product_batches)) parsed.product_batches = [];
    return parsed;
  } catch {
    const seeded = buildSeedDb();
    await writeLocalDb(seeded);
    return seeded;
  }
}

export async function writeLocalDb(db: Db): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_DB_PATH), { recursive: true });
  const tmp = `${LOCAL_DB_PATH}.tmp`;
  await fs.writeFile(tmp, JSON.stringify(db, null, 2), "utf-8");
  await fs.rename(tmp, LOCAL_DB_PATH);
}

class LocalStore extends BaseStore {
  protected async loadDb(): Promise<Db> {
    return readLocalDb();
  }
  protected async mutate<T>(fn: (db: Db) => T): Promise<T> {
    const db = await readLocalDb();
    const clone = structuredClone(db) as Db;
    const result = fn(clone);
    await writeLocalDb(clone);
    return result;
  }
}

// ---------------------------------------------------------------------------
// Supabase backend
// ---------------------------------------------------------------------------

function supabaseAdmin(): SupabaseClient {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Supabase is not configured (missing env values).");
  return createClient(url, key, { auth: { persistSession: false } });
}

// Reads and RPC writes run with the signed-in user's own token whenever a
// request carries one: RLS allows authenticated SELECTs and every RPC is
// SECURITY DEFINER granted to authenticated, so the app never depends on
// the service key being present or correct. The service client remains
// only as a fallback for contexts without a session cookie.
async function supabaseForRequest(): Promise<SupabaseClient> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const token = (await cookies()).get("ym_session")?.value;
  if (url && anon && token) {
    return createClient(url, anon, {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
  }
  return supabaseAdmin();
}

const NUMERIC_KEYS = new Set([
  "gst_rate", "dead_party_days", "fy_start_month", "cheque_due_alert_days",
  "cost_price", "price_retail", "price_wholesale", "price_dealer", "min_price",
  "reorder_level", "max_level", "factor", "old_value", "new_value", "seq",
  "qty_in", "qty_out", "unit_cost", "cogs", "gl_value", "avg_cost_after",
  "credit_limit", "credit_days", "gross_total", "discount_total", "other_charges",
  "gst_amount", "grand_total", "paid_amount", "qty", "qty_base", "rate",
  "discount_pct", "discount_amount", "amount", "total", "landed_unit_cost",
  "debit", "credit", "bounce_charges", "basic", "allowances", "overtime",
  "absent_days", "late_days", "deductions", "advance_recovery", "net",
  "installment", "recovered", "sales_target", "recovery_target", "commission_pct",
  "next_number", "year", "month", "system_cash", "counted_cash", "difference",
  "bonus_qty", "trade_offer", "less_unloading", "less_freight", "less_leakage",
  "consumer_offer",
]);

function numifyRow(row: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    out[key] = NUMERIC_KEYS.has(key) && value !== null && value !== undefined ? Number(value) : value;
  }
  return out;
}

async function fetchTable(sb: SupabaseClient, table: string, orderBy?: string): Promise<Record<string, unknown>[]> {
  // Reads retry transient failures: one flaky table must not fail the
  // whole 38-table snapshot (which would make every render retry it).
  let lastError: Error | null = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    // Paginate: PostgREST caps a single select at 1000 rows, which would
    // silently truncate gl_lines/stock_movements and corrupt every figure.
    const all: Record<string, unknown>[] = [];
    let error: { message: string } | null = null;
    for (let from = 0; ; from += 1000) {
      let q = sb.from(table).select("*");
      if (orderBy) q = q.order(orderBy, { ascending: true });
      const res = await q.range(from, from + 999);
      if (res.error) { error = res.error; break; }
      const rows = (res.data ?? []) as Record<string, unknown>[];
      all.push(...rows);
      if (rows.length < 1000) break;
    }
    if (!error) return all.map(numifyRow);
    lastError = new Error(`${table}: ${error.message}`);
    if (attempt < 2)
      await new Promise((res) => setTimeout(res, 100 + Math.random() * 250));
  }
  throw lastError ?? new Error(`${table}: fetch failed`);
}

/** Like fetchTable, but a not-yet-created table reads as empty so the app
 * keeps working before the flow/batch SQL file has been run. */
async function fetchTableOptional(sb: SupabaseClient, table: string): Promise<Record<string, unknown>[]> {
  for (let attempt = 0; attempt < 2; attempt++) {
    const { data, error } = await sb.from(table).select("*");
    if (!error) return ((data ?? []) as Record<string, unknown>[]).map(numifyRow);
    const msg = `${error.code ?? ""} ${error.message ?? ""}`;
    if (/does not exist|schema cache|PGRST205|42P01/i.test(msg)) return [];
    if (attempt === 1) throw new Error(`${table}: ${error.message}`);
    await new Promise((res) => setTimeout(res, 100 + Math.random() * 250));
  }
  return [];
}

// Memoized per request for reads: layout, page and actions in one request
// share a single snapshot instead of each re-fetching all 38 tables (which
// also keeps concurrent load on the database pooler low).
async function loadSupabaseDbFresh(): Promise<Db> {
  const sb = await supabaseForRequest();
  const [
    settingsRows, roles, users, categories, units, products, productUnits,
    priceHistory, stockMovements, parties, saleInvoices, saleLines,
    saleReturns, saleReturnLines, purchaseInvoices, purchaseLines,
    purchaseReturns, purchaseReturnLines, accounts, vouchers, glLines,
    allocations, bankAccounts, expenses, dayClosings, cheques, chequeEvents,
    employees, attendance, salaries, advances, salesmen, followUps, alerts,
    auditLog, chatMessages, periodLocks, docCounters, productFlows, productBatches,
  ] = await Promise.all([
    fetchTable(sb, "settings"), fetchTable(sb, "roles"), fetchTable(sb, "profiles"),
    fetchTable(sb, "categories"), fetchTable(sb, "units"), fetchTable(sb, "products"),
    fetchTable(sb, "product_units"), fetchTable(sb, "price_history"),
    fetchTable(sb, "stock_movements", "seq"), fetchTable(sb, "parties"),
    fetchTable(sb, "sale_invoices"), fetchTable(sb, "sale_lines"),
    fetchTable(sb, "sale_returns"), fetchTable(sb, "sale_return_lines"),
    fetchTable(sb, "purchase_invoices"), fetchTable(sb, "purchase_lines"),
    fetchTable(sb, "purchase_returns"), fetchTable(sb, "purchase_return_lines"),
    fetchTable(sb, "accounts"), fetchTable(sb, "vouchers", "seq"), fetchTable(sb, "gl_lines", "seq"),
    fetchTable(sb, "payment_allocations"), fetchTable(sb, "bank_accounts"),
    fetchTable(sb, "expenses"), fetchTable(sb, "day_closings"), fetchTable(sb, "cheques"),
    fetchTable(sb, "cheque_events"), fetchTable(sb, "employees"),
    fetchTable(sb, "attendance"), fetchTable(sb, "salaries"),
    fetchTable(sb, "employee_advances"), fetchTable(sb, "salesmen"),
    fetchTable(sb, "follow_ups"), fetchTable(sb, "alerts"), fetchTable(sb, "audit_log"),
    fetchTable(sb, "chat_messages"), fetchTable(sb, "period_locks"), fetchTable(sb, "doc_counters"),
    fetchTableOptional(sb, "product_flows"), fetchTableOptional(sb, "product_batches"),
  ]);
  const settingsRow = settingsRows[0] ?? {};
  const settings: Settings = {
    company_name: String(settingsRow.company_name ?? "Younis Melamine"),
    gst_enabled: Boolean(settingsRow.gst_enabled),
    gst_rate: Number(settingsRow.gst_rate ?? 18),
    dead_party_days: Number(settingsRow.dead_party_days ?? 90),
    allow_negative_stock: Boolean(settingsRow.allow_negative_stock),
    allow_overdraw: Boolean(settingsRow.allow_overdraw),
    credit_limit_mode: settingsRow.credit_limit_mode === "warn" ? "warn" : "block",
    fy_start_month: Number(settingsRow.fy_start_month ?? 7),
    cheque_due_alert_days: Number(settingsRow.cheque_due_alert_days ?? 3),
    radar: (settingsRow.radar as Settings["radar"]) ?? {
      large_discount_pct: 10,
      unusual_expense_amount: 50000,
      toggles: {},
    },
  };
  return {
    settings,
    roles: roles as unknown as Db["roles"],
    users: users as unknown as Db["users"],
    demo_users: [],
    sessions: [],
    categories: categories as unknown as Db["categories"],
    units: units as unknown as Db["units"],
    products: products as unknown as Db["products"],
    product_units: productUnits as unknown as Db["product_units"],
    product_flows: productFlows as unknown as Db["product_flows"],
    product_batches: productBatches as unknown as Db["product_batches"],
    price_history: priceHistory as unknown as Db["price_history"],
    stock_movements: stockMovements as unknown as Db["stock_movements"],
    parties: parties as unknown as Db["parties"],
    sale_invoices: saleInvoices as unknown as Db["sale_invoices"],
    sale_lines: saleLines as unknown as Db["sale_lines"],
    sale_returns: saleReturns as unknown as Db["sale_returns"],
    sale_return_lines: saleReturnLines as unknown as Db["sale_return_lines"],
    purchase_invoices: purchaseInvoices as unknown as Db["purchase_invoices"],
    purchase_lines: purchaseLines as unknown as Db["purchase_lines"],
    purchase_returns: purchaseReturns as unknown as Db["purchase_returns"],
    purchase_return_lines: purchaseReturnLines as unknown as Db["purchase_return_lines"],
    accounts: accounts as unknown as Db["accounts"],
    vouchers: vouchers as unknown as Db["vouchers"],
    gl_lines: glLines as unknown as Db["gl_lines"],
    payment_allocations: allocations as unknown as Db["payment_allocations"],
    bank_accounts: bankAccounts as unknown as Db["bank_accounts"],
    expenses: expenses as unknown as Db["expenses"],
    day_closings: dayClosings as unknown as Db["day_closings"],
    cheques: cheques as unknown as Db["cheques"],
    cheque_events: chequeEvents as unknown as Db["cheque_events"],
    employees: employees as unknown as Db["employees"],
    attendance: attendance as unknown as Db["attendance"],
    salaries: salaries as unknown as Db["salaries"],
    employee_advances: advances as unknown as Db["employee_advances"],
    salesmen: salesmen as unknown as Db["salesmen"],
    follow_ups: followUps as unknown as Db["follow_ups"],
    alerts: alerts as unknown as Db["alerts"],
    audit_log: auditLog as unknown as Db["audit_log"],
    chat_messages: chatMessages as unknown as Db["chat_messages"],
    period_locks: periodLocks as unknown as Db["period_locks"],
    doc_counters: docCounters as unknown as Db["doc_counters"],
  };
}

// Snapshot reads are cached two ways:
// 1. Cross-request single-flight cache (5s TTL): a burst of page renders
//    and prefetches shares ONE 38-table load instead of each firing its
//    own — hundreds of parallel queries saturate the database pooler and
//    renders start timing out. Any write invalidates the cache.
// 2. Per-request memoization on top (layout + page + actions share it).
// Post-write reads bypass both via loadSupabaseDbFresh.
const SNAPSHOT_TTL_MS = 5_000;
let snapshotCache: { db: Db; exp: number } | null = null;
let snapshotInFlight: Promise<Db> | null = null;

function invalidateSnapshotCache(): void {
  snapshotCache = null;
}

async function loadSupabaseDbCached(): Promise<Db> {
  await connection();
  if (snapshotCache && snapshotCache.exp > Date.now()) return snapshotCache.db;
  if (!snapshotInFlight) {
    snapshotInFlight = loadSupabaseDbFresh()
      .then((db) => {
        snapshotCache = { db, exp: Date.now() + SNAPSHOT_TTL_MS };
        return db;
      })
      .finally(() => {
        snapshotInFlight = null;
      });
  }
  return snapshotInFlight;
}

const loadSupabaseDb = cache(loadSupabaseDbCached);

interface RpcResult {
  id?: string;
  number?: string;
  warnings?: string[];
  [key: string]: unknown;
}

async function callRpc(name: string, payload: Record<string, unknown>): Promise<RpcResult> {
  const sb = await supabaseForRequest();
  const { data, error } = await sb.rpc(name, { p_payload: payload });
  if (error) {
    const code = (error as { details?: string }).details || undefined;
    const raw = `${error.code ?? ""} ${error.message ?? ""}`;
    if (/could not find the function|PGRST202|function .* does not exist/i.test(raw)) {
      throw new DomainError(
        `Database update pending: run the SQL file younis-flow-batch-2026-12-22.sql (in your_files) in the Supabase SQL Editor, then try again. (Missing RPC: ${name})`,
        "missing_rpc",
      );
    }
    throw new DomainError(error.message, code);
  }
  invalidateSnapshotCache();
  return (data ?? {}) as RpcResult;
}

class SupabaseStore extends BaseStore {
  protected async loadDb(): Promise<Db> {
    return loadSupabaseDb();
  }

  // Supabase mutations never run the JS domain against a snapshot; each
  // public mutation below maps to its RPC. mutate() exists only for the
  // few snapshot-safe operations (backup export read, chat logging).
  protected async mutate<T>(fn: (db: Db) => T): Promise<T> {
    const db = await loadSupabaseDbFresh();
    return fn(structuredClone(db) as Db);
  }

  private async rpcEntity<T>(
    name: string,
    user: SessionUser,
    payload: Record<string, unknown>,
    pick: (db: Db, result: RpcResult) => T,
  ): Promise<T> {
    const result = await callRpc(name, { ...payload, actor_id: user.id });
    const db = await loadSupabaseDbFresh();
    return pick(db, result);
  }

  override updateSettings(user: SessionUser, patch: Partial<Settings>) {
    return this.rpcEntity("save_master", user, { table: "settings", data: patch }, (db) => db.settings);
  }
  override upsertRole(user: SessionUser, input: { id: string; name: string; perms: Role["perms"] }) {
    return this.rpcEntity("save_master", user, { table: "roles", data: input }, (db) => {
      const role = db.roles.find((r) => r.id === input.id);
      if (!role) throw new DomainError("Role not found.");
      return role;
    });
  }
  override async setUserRole(user: SessionUser, userId: string, roleId: string, salesmanId?: string | null): Promise<void> {
    await callRpc("save_master", { table: "profiles", data: { id: userId, role_id: roleId, salesman_id: salesmanId ?? null }, actor_id: user.id });
  }
  override createUser(user: SessionUser, input: { email: string; display_name: string; role_id: string; salesman_id?: string | null; password?: string }) {
    return this.rpcEntity("create_profile", user, { ...input }, (db, result) => {
      const profile = db.users.find((u) => u.id === result.id);
      if (!profile) throw new DomainError("Profile was not created. The Auth user must exist first (Supabase dashboard > Authentication).");
      return profile;
    });
  }
  override async togglePeriodLock(user: SessionUser, year: number, month: number, locked: boolean): Promise<void> {
    await callRpc("toggle_period_lock", { year, month, locked, actor_id: user.id });
  }
  override yearEndClosing(user: SessionUser, fy: string) {
    return this.rpcEntity("year_end_closing", user, { fy }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Closing voucher not found.");
      return v;
    });
  }
  override async backupExport(user: SessionUser): Promise<string> {
    const result = await callRpc("backup_export", { actor_id: user.id });
    return JSON.stringify(result, null, 2);
  }
  override async backupRestore(user: SessionUser, json: string): Promise<void> {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(json) as Record<string, unknown>;
    } catch {
      throw new DomainError("Backup file is not valid JSON.");
    }
    await callRpc("backup_restore", { backup: parsed, actor_id: user.id });
  }
  override saveProduct(user: SessionUser, input: doc.ProductInput) {
    return this.rpcEntity("save_product", user, { ...input }, (db, result) => {
      const p = db.products.find((x) => x.id === (result.id ?? input.id));
      if (!p) throw new DomainError("Product not found after save.");
      return p;
    });
  }
  override deactivateProduct(user: SessionUser, id: string) {
    return this.rpcEntity("save_product", user, { id, active: false, deactivate: true }, (db) => {
      const p = db.products.find((x) => x.id === id);
      if (!p) throw new DomainError("Product not found.");
      return p;
    });
  }
  override async deleteProduct(user: SessionUser, id: string): Promise<{ id: string }> {
    await callRpc("delete_product", { id, actor_id: user.id });
    return { id };
  }
  override saveProductFlow(user: SessionUser, input: { id?: string; product_id: string; name: string; active?: boolean }) {
    return this.rpcEntity("save_product_flow", user, { ...input }, (db, result) => {
      const f = db.product_flows.find((x) => x.id === (result.id ?? input.id));
      if (!f) throw new DomainError("Flow not found after save. Run younis-flow-batch-2026-12-22.sql in Supabase if you have not yet.");
      return f;
    });
  }
  override async deleteProductFlow(user: SessionUser, id: string): Promise<{ id: string }> {
    await callRpc("delete_product_flow", { id, actor_id: user.id });
    return { id };
  }
  override saveProductBatch(user: SessionUser, input: { id?: string; product_id: string; flow_id: string; batch_no: string; expiry_date?: string | null; active?: boolean }) {
    return this.rpcEntity("save_product_batch", user, { ...input }, (db, result) => {
      const b = db.product_batches.find((x) => x.id === (result.id ?? input.id));
      if (!b) throw new DomainError("Batch not found after save. Run younis-flow-batch-2026-12-22.sql in Supabase if you have not yet.");
      return b;
    });
  }
  override async deleteProductBatch(user: SessionUser, id: string): Promise<{ id: string }> {
    await callRpc("delete_product_batch", { id, actor_id: user.id });
    return { id };
  }
  override saveCategory(user: SessionUser, input: { id?: string; name: string; parent_id?: string | null; active?: boolean }) {
    return this.rpcEntity("save_master", user, { table: "categories", data: input }, (db, result) => {
      const c = db.categories.find((x) => x.id === (result.id ?? input.id));
      if (!c) throw new DomainError("Category not found after save.");
      return c;
    });
  }
  override saveUnit(user: SessionUser, input: { id?: string; name: string; active?: boolean }) {
    return this.rpcEntity("save_master", user, { table: "units", data: input }, (db, result) => {
      const u = db.units.find((x) => x.id === (result.id ?? input.id));
      if (!u) throw new DomainError("Unit not found after save.");
      return u;
    });
  }
  override async importProducts(user: SessionUser, rows: doc.ProductInput[]) {
    let created = 0;
    let updated = 0;
    const errors: string[] = [];
    for (let i = 0; i < rows.length; i++) {
      try {
        const before = (await this.loadDb()).products.some((p) => p.code === rows[i].code);
        await this.saveProduct(user, rows[i]);
        if (before) updated += 1;
        else created += 1;
      } catch (err) {
        errors.push(`Row ${i + 1}: ${err instanceof Error ? err.message : "failed"}`);
      }
    }
    return { created, updated, errors };
  }
  override openingStock(user: SessionUser, input: OpeningStockInput) {
    return this.rpcEntity("opening_stock", user, { ...input }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Opening stock voucher not found.");
      return v;
    });
  }
  override openingBalances(user: SessionUser, input: OpeningBalancesInput) {
    return this.rpcEntity("opening_balances", user, { ...input }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Opening voucher not found.");
      return v;
    });
  }
  override stockAdjustment(user: SessionUser, input: StockAdjustmentInput) {
    return this.rpcEntity("stock_adjustment", user, { ...input }, (_db, result) => ({ number: String(result.number ?? "") }));
  }
  override physicalCount(user: SessionUser, input: PhysicalCountInput) {
    return this.rpcEntity("stock_adjustment", user, { physical_count: input }, (_db, result) => ({
      number: String(result.number ?? ""),
      differences: (result.differences as { product_id: string; system_qty: number; counted_qty: number; diff: number }[]) ?? [],
    }));
  }
  // Typed batch must save on live even when the newest ym_resolve_flow_batch
  // SQL has not been run yet (the older RPC rejects a typed batch with
  // "Select a flow before entering batch"). So resolve typed batch_no /
  // flow_name to real flow_id/batch_id here first, through the older
  // save_product_flow / save_product_batch RPCs, and only then post the
  // invoice. Existing batch by name wins (any flow); purchase creates the
  // batch inline; sale batch must already exist in inventory. Batch is
  // compulsory: a line with no batch_id and no typed batch_no is rejected
  // here too, so live cannot save bina batch even on the older RPC.
  // Sequential + name-keyed cache
  // so a slow/double submit reuses instead of duplicating.
  private async resolveTypedBatches<T extends { lines: SaleLineInput[] }>(
    user: SessionUser,
    input: T,
    mode: "sale" | "purchase",
  ): Promise<T> {
    for (const l of input.lines) {
      if (!l.batch_id?.trim() && !l.batch_no?.trim())
        throw new DomainError(
          "Batch number is required on every line. Type the batch number in the Batch column — bina batch invoice save nahi hogi.",
          "batch_required",
        );
    }
    const needs = input.lines.some(
      (l) => (!l.batch_id && l.batch_no?.trim()) || (!l.flow_id && l.flow_name?.trim()),
    );
    if (!needs) return input;
    let db = await loadSupabaseDbFresh();
    const flowCache = new Map<string, string>();
    const batchCache = new Map<string, { flow_id: string; batch_id: string }>();
    const lines: SaleLineInput[] = [];
    for (const raw of input.lines) {
      const l: SaleLineInput = { ...raw };
      const batchNo = l.batch_no?.trim() || null;
      if (!l.batch_id && batchNo) {
        const key = `${l.product_id}|${batchNo.toLowerCase()}`;
        const cached = batchCache.get(key);
        if (cached) {
          l.flow_id = cached.flow_id;
          l.batch_id = cached.batch_id;
        } else {
          const named = (db.product_batches ?? []).filter(
            (b) => b.product_id === l.product_id && b.batch_no.toLowerCase() === batchNo.toLowerCase(),
          );
          const existing = named.find((b) => l.flow_id && b.flow_id === l.flow_id) ?? named[0];
          if (existing) {
            l.flow_id = existing.flow_id;
            l.batch_id = existing.id;
            batchCache.set(key, { flow_id: existing.flow_id, batch_id: existing.id });
          } else if (mode === "purchase") {
            // Ensure flow: selected, else typed name / "General" (reuse by name).
            let flowId = l.flow_id?.trim() || null;
            if (!flowId) {
              const flowName = l.flow_name?.trim() || "General";
              const fKey = `${l.product_id}|${flowName.toLowerCase()}`;
              flowId = flowCache.get(fKey) ?? null;
              if (!flowId) {
                const foundFlow = (db.product_flows ?? []).find(
                  (f) => f.product_id === l.product_id && f.name.toLowerCase() === flowName.toLowerCase(),
                );
                if (foundFlow) {
                  flowId = foundFlow.id;
                } else {
                  try {
                    flowId = (await this.saveProductFlow(user, { product_id: l.product_id, name: flowName })).id;
                  } catch {
                    db = await loadSupabaseDbFresh();
                    flowId = (db.product_flows ?? []).find(
                      (f) => f.product_id === l.product_id && f.name.toLowerCase() === flowName.toLowerCase(),
                    )?.id ?? null;
                    if (!flowId) throw new DomainError(`Could not create flow ${flowName}. Try saving again.`);
                  }
                }
                flowCache.set(fKey, flowId);
              }
            }
            try {
              const batch = await this.saveProductBatch(user, {
                product_id: l.product_id, flow_id: flowId, batch_no: batchNo,
                expiry_date: l.expiry_date ?? null, active: true,
              });
              l.flow_id = flowId;
              l.batch_id = batch.id;
              batchCache.set(key, { flow_id: flowId, batch_id: batch.id });
            } catch {
              // Slow/duplicate race: batch may already exist now — reuse it.
              db = await loadSupabaseDbFresh();
              const again = (db.product_batches ?? []).find(
                (b) => b.product_id === l.product_id && b.batch_no.toLowerCase() === batchNo.toLowerCase(),
              );
              if (!again) throw new DomainError(`Could not save batch ${batchNo}. Try saving again.`);
              l.flow_id = again.flow_id;
              l.batch_id = again.id;
              batchCache.set(key, { flow_id: again.flow_id, batch_id: again.id });
            }
          }
          else if (mode === "sale") {
            throw new DomainError(
              `Batch ${batchNo} is not in inventory for this product. Pehle purchase mein ye batch add karo, phir sale mein use hoga.`,
              "batch_not_found",
            );
          }
        }
      } else if (mode === "purchase" && !l.flow_id && l.flow_name?.trim()) {
        const flowName = l.flow_name.trim();
        const fKey = `${l.product_id}|${flowName.toLowerCase()}`;
        let flowId = flowCache.get(fKey) ?? (db.product_flows ?? []).find(
          (f) => f.product_id === l.product_id && f.name.toLowerCase() === flowName.toLowerCase(),
        )?.id ?? null;
        if (!flowId) {
          flowId = (await this.saveProductFlow(user, { product_id: l.product_id, name: flowName })).id;
        }
        flowCache.set(fKey, flowId);
        l.flow_id = flowId;
      }
      lines.push(l);
    }
    return { ...input, lines };
  }

  override async createSale(user: SessionUser, input: SaleInput) {
    input = await this.resolveTypedBatches(user, input, "sale");
    return this.rpcEntity("process_sale", user, { ...input }, (db, result) => {
      const invoice = db.sale_invoices.find((x) => x.id === result.id);
      if (!invoice) throw new DomainError("Sale invoice not found after posting.");
      return { invoice, warnings: result.warnings ?? [] };
    });
  }
  override cancelSale(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "sale", id, reason }, (db) => {
      const invoice = db.sale_invoices.find((x) => x.id === id);
      if (!invoice) throw new DomainError("Sale invoice not found.");
      return invoice;
    });
  }
  override createSaleReturn(user: SessionUser, input: SaleReturnInput) {
    return this.rpcEntity("process_sale_return", user, { ...input }, (db, result) => {
      const ret = db.sale_returns.find((x) => x.id === result.id);
      if (!ret) throw new DomainError("Sales return not found after posting.");
      return ret;
    });
  }
  override cancelSaleReturn(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "sale_return", id, reason }, (db) => {
      const ret = db.sale_returns.find((x) => x.id === id);
      if (!ret) throw new DomainError("Sales return not found.");
      return ret;
    });
  }
  override async createPurchase(user: SessionUser, input: PurchaseInput) {
    input = await this.resolveTypedBatches(user, input, "purchase");
    return this.rpcEntity("process_purchase", user, { ...input }, (db, result) => {
      const invoice = db.purchase_invoices.find((x) => x.id === result.id);
      if (!invoice) throw new DomainError("Purchase invoice not found after posting.");
      return { invoice, warnings: result.warnings ?? [] };
    });
  }
  override cancelPurchase(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "purchase", id, reason }, (db) => {
      const invoice = db.purchase_invoices.find((x) => x.id === id);
      if (!invoice) throw new DomainError("Purchase invoice not found.");
      return invoice;
    });
  }
  override createPurchaseReturn(user: SessionUser, input: PurchaseReturnInput) {
    return this.rpcEntity("process_purchase_return", user, { ...input }, (db, result) => {
      const ret = db.purchase_returns.find((x) => x.id === result.id);
      if (!ret) throw new DomainError("Purchase return not found after posting.");
      return ret;
    });
  }
  override cancelPurchaseReturn(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "purchase_return", id, reason }, (db) => {
      const ret = db.purchase_returns.find((x) => x.id === id);
      if (!ret) throw new DomainError("Purchase return not found.");
      return ret;
    });
  }
  override saveParty(user: SessionUser, input: doc.PartyInput) {
    return this.rpcEntity("save_party", user, { ...input }, (db, result) => {
      const p = db.parties.find((x) => x.id === (result.id ?? input.id));
      if (!p) throw new DomainError("Party not found after save.");
      return p;
    });
  }
  override deactivateParty(user: SessionUser, id: string) {
    return this.rpcEntity("save_party", user, { id, active: false, deactivate: true }, (db) => {
      const p = db.parties.find((x) => x.id === id);
      if (!p) throw new DomainError("Party not found.");
      return p;
    });
  }
  override addFollowUp(user: SessionUser, input: Parameters<typeof doc.addFollowUp>[2]) {
    return this.rpcEntity("add_followup", user, { ...input }, (db, result) => {
      const f = db.follow_ups.find((x) => x.id === result.id);
      if (!f) throw new DomainError("Follow-up not found after save.");
      return f;
    });
  }
  override createJournal(user: SessionUser, input: JournalInput) {
    return this.rpcEntity("post_journal", user, { ...input }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Voucher not found after posting.");
      return v;
    });
  }
  override cancelVoucher(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "voucher", id, reason }, (db) => {
      const v = db.vouchers.find((x) => x.id === id);
      if (!v) throw new DomainError("Voucher not found.");
      return v;
    });
  }
  override saveAccount(user: SessionUser, input: Parameters<typeof doc.saveAccount>[2]) {
    return this.rpcEntity("save_master", user, { table: "accounts", data: input }, (db, result) => {
      const a = db.accounts.find((x) => x.id === (result.id ?? input.id));
      if (!a) throw new DomainError("Account not found after save.");
      return a;
    });
  }
  override receivePayment(user: SessionUser, input: ReceiptInput) {
    return this.rpcEntity("receive_payment", user, { ...input }, (db, result) => ({
      voucher: db.vouchers.find((x) => x.id === result.id) ?? null,
      cheque: db.cheques.find((x) => x.id === result.cheque_id) ?? null,
    }));
  }
  override paySupplier(user: SessionUser, input: SupplierPaymentInput) {
    return this.rpcEntity("pay_supplier", user, { ...input }, (db, result) => ({
      voucher: db.vouchers.find((x) => x.id === result.id) ?? null,
      cheque: db.cheques.find((x) => x.id === result.cheque_id) ?? null,
    }));
  }
  override addExpense(user: SessionUser, input: ExpenseInput) {
    return this.rpcEntity("post_expense", user, { ...input }, (db, result) => {
      const e = db.expenses.find((x) => x.id === result.id);
      if (!e) throw new DomainError("Expense not found after posting.");
      return e;
    });
  }
  override cancelExpense(user: SessionUser, id: string, reason: string) {
    return this.rpcEntity("cancel_document", user, { kind: "expense", id, reason }, (db) => {
      const e = db.expenses.find((x) => x.id === id);
      if (!e) throw new DomainError("Expense not found.");
      return e;
    });
  }
  override transfer(user: SessionUser, input: TransferInput) {
    return this.rpcEntity("post_transfer", user, { ...input }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Transfer voucher not found.");
      return v;
    });
  }
  override saveBankAccount(user: SessionUser, input: Parameters<typeof doc.saveBankAccount>[2]) {
    return this.rpcEntity("save_master", user, { table: "bank_accounts", data: input }, (db, result) => {
      const b = db.bank_accounts.find((x) => x.id === (result.id ?? input.id));
      if (!b) throw new DomainError("Bank account not found after save.");
      return b;
    });
  }
  override async markCleared(user: SessionUser, lineId: string, cleared: boolean): Promise<void> {
    await callRpc("mark_cleared", { line_id: lineId, cleared, actor_id: user.id });
  }
  override dayClosing(user: SessionUser, date: string, countedCash: number) {
    return this.rpcEntity("save_master", user, { table: "day_closings", data: { date, counted_cash: countedCash } }, (db) => {
      const record = db.day_closings.find((d) => d.date === date);
      if (!record) throw new DomainError("Day closing not recorded.");
      return record;
    });
  }
  override saveEmployee(user: SessionUser, input: doc.EmployeeInput) {
    return this.rpcEntity("save_employee", user, { ...input }, (db, result) => {
      const e = db.employees.find((x) => x.id === (result.id ?? input.id));
      if (!e) throw new DomainError("Employee not found after save.");
      return e;
    });
  }
  override markAttendance(user: SessionUser, entries: Parameters<typeof doc.markAttendance>[2]) {
    return this.rpcEntity("mark_attendance", user, { entries }, (_db, result) => Number(result.count ?? entries.length));
  }
  override generateSalary(user: SessionUser, employeeId: string, month: string, opts?: { overtime?: number; date?: string }) {
    return this.rpcEntity("generate_salary", user, { employee_id: employeeId, month, overtime: opts?.overtime ?? 0, date: opts?.date }, (db, result) => {
      const s = db.salaries.find((x) => x.id === result.id);
      if (!s) throw new DomainError("Salary not found after generation.");
      return s;
    });
  }
  override regenerateSalary(user: SessionUser, salaryId: string, opts?: { overtime?: number }) {
    return this.rpcEntity("generate_salary", user, { regenerate_id: salaryId, overtime: opts?.overtime }, (db, result) => {
      const s = db.salaries.find((x) => x.id === result.id);
      if (!s) throw new DomainError("Salary not found after regeneration.");
      return s;
    });
  }
  override paySalary(user: SessionUser, salaryId: string, mode: "cash" | "bank", bankAccountId?: string | null, date?: string) {
    return this.rpcEntity("pay_salary", user, { salary_id: salaryId, mode, bank_account_id: bankAccountId ?? null, date }, (db) => {
      const s = db.salaries.find((x) => x.id === salaryId);
      if (!s) throw new DomainError("Salary not found.");
      return s;
    });
  }
  override addAdvance(user: SessionUser, input: Parameters<typeof doc.addAdvance>[2]) {
    return this.rpcEntity("add_advance", user, { ...input }, (db, result) => {
      const a = db.employee_advances.find((x) => x.id === result.id);
      if (!a) throw new DomainError("Advance not found after posting.");
      return a;
    });
  }
  override saveSalesman(user: SessionUser, input: doc.SalesmanInput) {
    return this.rpcEntity("save_salesman", user, { ...input }, (db, result) => {
      const s = db.salesmen.find((x) => x.id === (result.id ?? input.id));
      if (!s) throw new DomainError("Salesman not found after save.");
      return s;
    });
  }
  override payCommission(user: SessionUser, salesmanId: string, amount: number, mode: "cash" | "bank", bankAccountId?: string | null, date?: string) {
    return this.rpcEntity("pay_commission", user, { salesman_id: salesmanId, amount, mode, bank_account_id: bankAccountId ?? null, date }, (db, result) => {
      const v = db.vouchers.find((x) => x.id === result.id);
      if (!v) throw new DomainError("Commission voucher not found.");
      return v;
    });
  }
  override createCheque(user: SessionUser, input: ChequeInput) {
    return this.rpcEntity("cheque_transition", user, { action: "create", ...input }, (db, result) => {
      const c = db.cheques.find((x) => x.id === result.id);
      if (!c) throw new DomainError("Cheque not found after save.");
      return c;
    });
  }
  override depositCheque(user: SessionUser, id: string, bankAccountId: string, date: string) {
    return this.rpcEntity("cheque_transition", user, { action: "deposit", id, bank_account_id: bankAccountId, date }, (db) => {
      const c = db.cheques.find((x) => x.id === id);
      if (!c) throw new DomainError("Cheque not found.");
      return c;
    });
  }
  override clearCheque(user: SessionUser, id: string, date: string, bankAccountId?: string) {
    return this.rpcEntity("cheque_transition", user, { action: "clear", id, date, bank_account_id: bankAccountId }, (db) => {
      const c = db.cheques.find((x) => x.id === id);
      if (!c) throw new DomainError("Cheque not found.");
      return c;
    });
  }
  override bounceCheque(user: SessionUser, id: string, date: string, charges?: number) {
    return this.rpcEntity("cheque_transition", user, { action: "bounce", id, date, charges: charges ?? 0 }, (db) => {
      const c = db.cheques.find((x) => x.id === id);
      if (!c) throw new DomainError("Cheque not found.");
      return c;
    });
  }
  override cancelCheque(user: SessionUser, id: string, date: string, reason?: string) {
    return this.rpcEntity("cheque_transition", user, { action: "cancel", id, date, reason }, (db) => {
      const c = db.cheques.find((x) => x.id === id);
      if (!c) throw new DomainError("Cheque not found.");
      return c;
    });
  }
  override endorseCheque(user: SessionUser, id: string, supplierId: string, allocations?: { invoice_id: string; amount: number }[], date?: string) {
    return this.rpcEntity("cheque_transition", user, { action: "endorse", id, supplier_id: supplierId, allocations, date }, (db) => {
      const c = db.cheques.find((x) => x.id === id);
      if (!c) throw new DomainError("Cheque not found.");
      return c;
    });
  }
  override async runRadarChecks(user: SessionUser) {
    const result = await callRpc("run_radar_checks", { actor_id: user.id });
    return { created: Number(result.created ?? 0), resolved: Number(result.resolved ?? 0) };
  }
  override markAlertRead(user: SessionUser, alertId: string) {
    return this.rpcEntity("mark_alert", user, { id: alertId, action: "read" }, (db) => {
      const a = db.alerts.find((x) => x.id === alertId);
      if (!a) throw new DomainError("Alert not found.");
      return a;
    });
  }
  override snoozeAlert(user: SessionUser, alertId: string, until: string) {
    return this.rpcEntity("mark_alert", user, { id: alertId, action: "snooze", until }, (db) => {
      const a = db.alerts.find((x) => x.id === alertId);
      if (!a) throw new DomainError("Alert not found.");
      return a;
    });
  }
  override async deleteMaster(user: SessionUser, table: string, id: string) { await callRpc("delete_master", { table, id, actor_id: user.id }); return { id }; }
  override saveFollowUp(user: SessionUser, input: Parameters<typeof doc.saveFollowUp>[2]) { return this.rpcEntity("save_follow_up", user, { ...input }, (db, r) => { const f = db.follow_ups.find((x) => x.id === (r.id ?? input.id)); if (!f) throw new DomainError("Follow-up not found after save."); return f; }); }
  override async deleteFollowUp(user: SessionUser, id: string) { await callRpc("delete_master", { table: "follow_ups", id, actor_id: user.id }); return { id }; }
  override updateCheque(user: SessionUser, id: string, input: Partial<ChequeInput>) { return this.rpcEntity("update_cheque", user, { id, ...input }, (db) => { const c = db.cheques.find((x) => x.id === id); if (!c) throw new DomainError("Cheque not found."); return c; }); }
  override async deleteCheque(user: SessionUser, id: string) { await callRpc("delete_master", { table: "cheques", id, actor_id: user.id }); return { id }; }
  override editExpense(user: SessionUser, id: string, input: ExpenseInput) { return this.rpcEntity("edit_expense", user, { id, ...input }, (db, r) => { const e = db.expenses.find((x) => x.id === r.id); if (!e) throw new DomainError("Expense not found after edit."); return e; }); }
  override async deleteSalary(user: SessionUser, id: string) { await callRpc("delete_salary", { id, actor_id: user.id }); return { id }; }
  override editAdvance(user: SessionUser, id: string, input: Parameters<typeof doc.addAdvance>[2]) { return this.rpcEntity("edit_advance", user, { id, ...input }, (db, r) => { const a = db.employee_advances.find((x) => x.id === r.id); if (!a) throw new DomainError("Advance not found after edit."); return a; }); }
  override async deleteAdvance(user: SessionUser, id: string) { await callRpc("delete_advance", { id, actor_id: user.id }); return { id }; }
  override async deleteDayClosing(user: SessionUser, date: string) { await callRpc("delete_master", { table: "day_closings", id: date, actor_id: user.id }); return { date }; }
  override async deleteRole(user: SessionUser, id: string) { await callRpc("delete_master", { table: "roles", id, actor_id: user.id }); return { id }; }
  override async deleteUser(user: SessionUser, id: string) { await callRpc("delete_master", { table: "profiles", id, actor_id: user.id }); return { id }; }
  override async editChatMessage(user: SessionUser, id: string, text: string) { await callRpc("edit_chat_message", { id, text, actor_id: user.id }); return { id }; }
  override async deleteChatMessage(user: SessionUser, id: string) { await callRpc("delete_master", { table: "chat_messages", id, actor_id: user.id }); return { id }; }
  override deleteCashEntry(user: SessionUser, voucherId: string, reason: string) { return this.rpcEntity("delete_cash_entry", user, { voucher_id: voucherId, reason }, (db) => { const v = db.vouchers.find((x) => x.id === voucherId); if (!v) throw new DomainError("Entry not found."); return v; }); }
  override editCashEntry(user: SessionUser, voucherId: string, input: { amount: number; date: string; narration?: string }) { return this.rpcEntity("edit_cash_entry", user, { voucher_id: voucherId, ...input }, (db, r) => { const v = db.vouchers.find((x) => x.id === r.id); if (!v) throw new DomainError("Entry not found after edit."); return v; }); }
  override async deleteStockEntry(user: SessionUser, docId: string) { await callRpc("delete_stock_entry", { doc_id: docId, actor_id: user.id }); return { id: docId }; }
  override async askChat(user: SessionUser, question: string): Promise<ChatAnswer> {
    const db = await this.loadDb();
    const answer = answerQuestion(db, user, question);
    await callRpc("log_chat", { question, answer: answer.text, actor_id: user.id });
    return answer;
  }
}

// ---------------------------------------------------------------------------
// Flat read-API exports (ARCHITECTURE.md §7: "lib/store.ts exports").
// Pages may call these with or without an explicit session user; when the
// user is omitted it is resolved from the session cookie.
// ---------------------------------------------------------------------------

function isSessionUser(value: unknown): value is SessionUser {
  return (
    typeof value === "object" &&
    value !== null &&
    "role" in value &&
    "email" in value &&
    "id" in value
  );
}

async function resolveUser(maybe?: unknown): Promise<SessionUser> {
  if (isSessionUser(maybe)) return maybe;
  const { getSession } = await import("./auth");
  const session = await getSession();
  if (!session) throw new DomainError("Please sign in to continue.", "signed_out");
  return session;
}

export async function getSession(): Promise<SessionUser | null> {
  const { getSession: session } = await import("./auth");
  return session();
}

export async function getSettings(user?: SessionUser) {
  const store = getStore();
  const resolved = await resolveUser(user);
  const [settings, periods] = await Promise.all([
    store.getSettings(resolved),
    store.getPeriodLocks(resolved),
  ]);
  return { ...settings, periods };
}

export async function getRoles(user?: SessionUser) {
  return getStore().getRoles(await resolveUser(user));
}

export async function getUsers(user?: SessionUser) {
  return getStore().getUsers(await resolveUser(user));
}

export async function getAuditLog(
  filters?: { entity?: string; userId?: string; action?: string; from?: string; to?: string } & PageOpts,
) {
  return getStore().getAuditLog(await resolveUser(), filters);
}

export async function listProducts(
  a?: SessionUser | ProductFilters,
  b?: ProductFilters,
) {
  const user = await resolveUser(a);
  return getStore().listProducts(user, isSessionUser(a) ? b : (a as ProductFilters | undefined));
}

export async function getProduct(id: string) {
  return getStore().getProduct(await resolveUser(), id);
}

export async function listCategories(user?: SessionUser) {
  return getStore().listCategories(await resolveUser(user));
}

export async function listUnits(user?: SessionUser) {
  return getStore().listUnits(await resolveUser(user));
}

export async function listAccounts(user?: SessionUser) {
  return getStore().listAccounts(await resolveUser(user));
}

export async function getStockSummary(
  opts?: { search?: string; categoryId?: string; asOf?: string },
) {
  return getStore().getStockSummary(await resolveUser(), opts);
}

export async function getStockLedger(productId: string, range?: rep.DateRange) {
  return getStore().getStockLedger(await resolveUser(), productId, range);
}

export async function listSales(a?: SessionUser | SaleFilters, b?: SaleFilters) {
  const user = await resolveUser(a);
  return getStore().listSales(user, isSessionUser(a) ? b : (a as SaleFilters | undefined));
}

export async function getSale(id: string) {
  return getStore().getSale(await resolveUser(), id);
}

export async function listPurchases(a?: SessionUser | SaleFilters, b?: SaleFilters) {
  const user = await resolveUser(a);
  return getStore().listPurchases(user, isSessionUser(a) ? b : (a as SaleFilters | undefined));
}

export async function getPurchase(id: string) {
  return getStore().getPurchase(await resolveUser(), id);
}

export async function listParties(a?: SessionUser | PartyFilters, b?: PartyFilters) {
  const user = await resolveUser(a);
  return getStore().listParties(user, isSessionUser(a) ? b : (a as PartyFilters | undefined));
}

export async function getParty(id: string) {
  return getStore().getParty(await resolveUser(), id);
}

export async function getPartyLedger(partyId: string, range?: rep.DateRange) {
  return getStore().getPartyLedger(await resolveUser(), partyId, range);
}

export async function getAging(
  typeOrOpts?: "customer" | "supplier" | { type?: "customer" | "supplier" },
) {
  const type = typeof typeOrOpts === "string" ? typeOrOpts : (typeOrOpts?.type ?? "customer");
  return getStore().getAging(await resolveUser(), type);
}

export async function getDeadParties(days?: number) {
  return getStore().getDeadParties(await resolveUser(), days);
}

export async function getDealerHistory(partyId: string) {
  return getStore().getDealerHistory(await resolveUser(), partyId);
}

export async function getSupplierHistory(partyId: string) {
  return getStore().getSupplierHistory(await resolveUser(), partyId);
}

export async function listVouchers(a?: SessionUser | VoucherFilters, b?: VoucherFilters) {
  const user = await resolveUser(a);
  return getStore().listVouchers(user, isSessionUser(a) ? b : (a as VoucherFilters | undefined));
}

export async function getVoucher(id: string) {
  return getStore().getVoucher(await resolveUser(), id);
}

async function resolveLedgerTarget(
  user: SessionUser,
  target: string | { accountId?: string; partyId?: string; account_id?: string; party_id?: string },
): Promise<{ accountId?: string; partyId?: string }> {
  if (typeof target === "object") {
    return {
      accountId: target.accountId ?? target.account_id,
      partyId: target.partyId ?? target.party_id,
    };
  }
  const accounts = await getStore().listAccounts(user);
  const account = accounts.find((a) => a.id === target || a.code === target);
  if (account) return { accountId: account.id };
  return { partyId: target };
}

export async function getAccountLedger(
  target: string | { accountId?: string; partyId?: string; account_id?: string; party_id?: string },
  range?: rep.DateRange,
) {
  const user = await resolveUser();
  return getStore().getAccountLedger(user, await resolveLedgerTarget(user, target), range);
}

export async function getTrialBalance(range?: rep.DateRange) {
  return getStore().getTrialBalance(await resolveUser(), range);
}

export async function getProfitLoss(range?: rep.DateRange) {
  return getStore().getProfitLoss(await resolveUser(), range);
}

export async function getBalanceSheet(
  arg?: string | { asOf?: string; as_of?: string },
) {
  const asOf = typeof arg === "string" ? arg : (arg?.asOf ?? arg?.as_of);
  return getStore().getBalanceSheet(await resolveUser(), asOf);
}

export async function getYearlyLedger(
  target: string | { accountId?: string; partyId?: string; account_id?: string; party_id?: string },
  fy?: string,
) {
  const user = await resolveUser();
  let fyLabelValue = fy;
  if (!fyLabelValue) {
    const settings = await getStore().getSettings(user);
    const { fyLabel } = await import("./domain/money");
    const { todayPKT } = await import("./format");
    fyLabelValue = fyLabel(todayPKT(), settings.fy_start_month);
  }
  return getStore().getYearlyLedger(user, await resolveLedgerTarget(user, target), fyLabelValue);
}

export async function getCashBook(range?: rep.DateRange) {
  return getStore().getCashBook(await resolveUser(), range);
}

export async function getBankBook(bankAccountId: string, range?: rep.DateRange) {
  return getStore().getBankBook(await resolveUser(), bankAccountId, range);
}

export async function listBankAccounts(user?: SessionUser) {
  return getStore().listBankAccounts(await resolveUser(user));
}

export async function listExpenses(a?: SessionUser | ExpenseFilters, b?: ExpenseFilters) {
  const user = await resolveUser(a);
  return getStore().listExpenses(user, isSessionUser(a) ? b : (a as ExpenseFilters | undefined));
}

export async function getDayClosing(date: string) {
  return getStore().getDayClosing(await resolveUser(), date);
}

export async function listEmployees(user?: SessionUser) {
  return getStore().listEmployees(await resolveUser(user));
}

export async function getEmployee(id: string) {
  return getStore().getEmployee(await resolveUser(), id);
}

export async function getAttendanceSheet(month: string) {
  return getStore().getAttendanceSheet(await resolveUser(), month);
}

export async function listSalaries(month: string) {
  return getStore().listSalaries(await resolveUser(), month);
}

export async function getSalary(id: string) {
  return getStore().getSalary(await resolveUser(), id);
}

export async function listSalesmen(user?: SessionUser) {
  return getStore().listSalesmen(await resolveUser(user));
}

export async function getSalesmanReport(id: string, range?: rep.DateRange) {
  return getStore().getSalesmanReport(await resolveUser(), id, range);
}

export async function getRecoveryPending(
  a?: SessionUser | { salesmanId?: string },
  b?: { salesmanId?: string },
) {
  const user = await resolveUser(a);
  return getStore().getRecoveryPending(user, isSessionUser(a) ? b : (a as { salesmanId?: string } | undefined));
}

export async function listFollowUps(opts?: { date?: string; partyId?: string }) {
  return getStore().listFollowUps(await resolveUser(), opts);
}

export async function getRecoveryHistory(opts?: { from?: string; to?: string; partyId?: string }) {
  return getStore().getRecoveryHistory(await resolveUser(), opts);
}

export async function listCheques(a?: SessionUser | ChequeFilters, b?: ChequeFilters) {
  const user = await resolveUser(a);
  return getStore().listCheques(user, isSessionUser(a) ? b : (a as ChequeFilters | undefined));
}

export async function getCheque(id: string) {
  return getStore().getCheque(await resolveUser(), id);
}

export async function getPartyCheques(partyId: string) {
  return getStore().getPartyCheques(await resolveUser(), partyId);
}

export async function getAlerts(user?: SessionUser) {
  return getStore().getAlerts(await resolveUser(user));
}

export async function getDashboard(
  a?: SessionUser | rep.DateRange,
  b?: rep.DateRange,
) {
  const user = await resolveUser(a);
  return getStore().getDashboard(user, isSessionUser(a) ? b : (a as rep.DateRange | undefined));
}

export async function getModuleReports(
  a: SessionUser | { from: string; to: string },
  b?: { from: string; to: string },
) {
  const user = await resolveUser(a);
  const range = isSessionUser(a) ? b : (a as { from: string; to: string });
  if (!range) throw new DomainError("Select a report period.");
  return getStore().getModuleReports(user, range);
}

export async function getChatHistory(userOrId?: SessionUser | string) {
  const user = await resolveUser(isSessionUser(userOrId) ? userOrId : undefined);
  const rows = await getStore().getChatHistory(user);
  if (typeof userOrId === "string" && userOrId !== user.id && user.role.key !== "admin")
    return rows;
  return rows;
}

export async function getPeriodLocks(user?: SessionUser) {
  return getStore().getPeriodLocks(await resolveUser(user));
}
