// Shared types for Younis Melamine Trading Management Software.
// Field names match ARCHITECTURE.md §6 and the SQL setup file exactly.

export type RoleKey =
  | "admin"
  | "accountant"
  | "sales"
  | "store"
  | "recovery"
  | "viewer";

export type ModuleKey =
  | "dashboard"
  | "inventory"
  | "stock"
  | "sales"
  | "purchase"
  | "parties"
  | "ledger"
  | "cashbank"
  | "reports"
  | "employees"
  | "salesmen"
  | "recovery"
  | "cheques"
  | "radar"
  | "chatbot"
  | "settings"
  | "audit";

export type ActionKey =
  | "view"
  | "add"
  | "edit"
  | "cancel"
  | "print"
  | "export"
  | "approve";

export const MODULE_KEYS: ModuleKey[] = [
  "dashboard",
  "inventory",
  "stock",
  "sales",
  "purchase",
  "parties",
  "ledger",
  "cashbank",
  "reports",
  "employees",
  "salesmen",
  "recovery",
  "cheques",
  "radar",
  "chatbot",
  "settings",
  "audit",
];

export const ACTION_KEYS: ActionKey[] = [
  "view",
  "add",
  "edit",
  "cancel",
  "print",
  "export",
  "approve",
];

export interface RolePerms {
  modules: Record<ModuleKey, ActionKey[]>;
  see_profit: boolean;
  see_cost: boolean;
  see_salary: boolean;
  see_ledger: boolean;
  rate_edit: boolean;
  max_discount_pct: number;
}

export interface Role {
  id: string;
  key: RoleKey;
  name: string;
  perms: RolePerms;
  is_system: boolean;
}

export interface UserProfile {
  id: string;
  email: string;
  display_name: string;
  role_id: string;
  salesman_id: string | null;
  active: boolean;
}

export interface SessionUser {
  id: string;
  email: string;
  display_name: string;
  role: Role;
  salesman_id: string | null;
}

/** Demo-mode login user (local JSON store only; never in Supabase mode). */
export interface DemoUser {
  id: string;
  email: string;
  display_name: string;
  role_id: string;
  salesman_id: string | null;
  active: boolean;
  password_hash: string;
  salt: string;
}

export interface DemoSession {
  token: string;
  user_id: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Settings & masters
// ---------------------------------------------------------------------------

export interface Settings {
  company_name: string;
  gst_enabled: boolean;
  gst_rate: number;
  dead_party_days: number;
  allow_negative_stock: boolean;
  allow_overdraw: boolean;
  credit_limit_mode: "block" | "warn";
  fy_start_month: number;
  cheque_due_alert_days: number;
  radar: {
    large_discount_pct: number;
    unusual_expense_amount: number;
    toggles: Record<string, boolean>;
  };
}

export interface Category {
  id: string;
  name: string;
  parent_id: string | null;
  active: boolean;
}

export interface Unit {
  id: string;
  name: string;
  active: boolean;
}

export interface Product {
  id: string;
  code: string;
  barcode: string | null;
  name: string;
  category_id: string;
  subcategory_id: string | null;
  brand: string | null;
  size: string | null;
  colour: string | null;
  description: string | null;
  image_url: string | null;
  base_unit_id: string;
  cost_price: number;
  price_retail: number;
  price_wholesale: number;
  price_dealer: number;
  min_price: number;
  reorder_level: number;
  max_level: number;
  active: boolean;
  created_at: string;
}

export interface ProductUnit {
  id: string;
  product_id: string;
  unit_id: string;
  factor: number;
}

/** A named flow of a product (Product -> Flow -> Batch hierarchy). */
export interface ProductFlow {
  id: string;
  product_id: string;
  name: string;
  active: boolean;
  created_at: string;
}

/** A batch under one flow of one product; batch_no unique within the flow. */
export interface ProductBatch {
  id: string;
  product_id: string;
  flow_id: string;
  batch_no: string;
  expiry_date: string | null;
  active: boolean;
  created_at: string;
}

export interface PriceHistory {
  id: string;
  product_id: string;
  field: "cost" | "retail" | "wholesale" | "dealer" | "min";
  old_value: number;
  new_value: number;
  changed_by: string;
  changed_at: string;
  source: string;
}

export type StockDocType =
  | "opening"
  | "purchase"
  | "sale"
  | "sale_return"
  | "purchase_return"
  | "adjustment"
  | "reversal";

export interface StockMovement {
  id: string;
  seq: number;
  product_id: string;
  date: string;
  doc_type: StockDocType;
  doc_id: string;
  doc_number: string;
  qty_in: number;
  qty_out: number;
  /** Cost per base unit for IN movements (and reversal-OUT exact value). */
  unit_cost: number;
  /** Value removed for OUT movements; filled by weighted-average replay. */
  cogs: number;
  /** Amount already posted to the GL Inventory account for this movement. */
  gl_value: number;
  avg_cost_after: number;
  reason: string | null;
  created_by: string;
  /** Flow/batch this movement belongs to (null for non-batch stock). */
  flow_id?: string | null;
  batch_id?: string | null;
}

export type PartyType = "customer" | "dealer" | "supplier" | "both";
export type PriceLevel = "retail" | "wholesale" | "dealer";

export interface Party {
  id: string;
  code: string;
  name: string;
  business_name: string | null;
  type: PartyType;
  city: string | null;
  area: string | null;
  address: string | null;
  phone: string | null;
  whatsapp: string | null;
  contact_person: string | null;
  cnic_ntn: string | null;
  credit_limit: number;
  credit_days: number;
  price_level: PriceLevel;
  salesman_id: string | null;
  active: boolean;
  notes: string | null;
  is_walkin: boolean;
}

// ---------------------------------------------------------------------------
// Sales & purchases
// ---------------------------------------------------------------------------

export type DocStatus = "posted" | "cancelled";

export interface SaleInvoice {
  id: string;
  number: string;
  fy: string;
  date: string;
  party_id: string;
  salesman_id: string | null;
  status: DocStatus;
  gross_total: number;
  discount_total: number;
  other_charges: number;
  gst_amount: number;
  grand_total: number;
  paid_amount: number;
  remarks: string | null;
  cancel_reason: string | null;
  created_by: string;
  created_at: string;
}

export interface SaleLine {
  id: string;
  invoice_id: string;
  product_id: string;
  qty: number;
  unit_id: string;
  factor: number;
  qty_base: number;
  rate: number;
  discount_pct: number;
  discount_amount: number;
  amount: number;
  cogs: number;
  flow_id?: string | null;
  batch_id?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  /** Free quantity in the line unit; stock moves (qty + bonus_qty) x factor. */
  bonus_qty?: number;
  /** Trade-offer amount deducted from this line's amount. */
  trade_offer?: number;
}

export interface SaleReturn {
  id: string;
  number: string;
  date: string;
  invoice_id: string;
  party_id: string;
  reason: string;
  total: number;
  status: DocStatus;
  created_by: string;
}

export interface SaleReturnLine {
  id: string;
  return_id: string;
  sale_line_id: string;
  product_id: string;
  qty_base: number;
  rate: number;
  amount: number;
  action: "restock" | "damage";
  cogs: number;
}

export interface PurchaseInvoice {
  id: string;
  number: string;
  fy: string;
  date: string;
  party_id: string;
  supplier_bill_no: string | null;
  supplier_bill_date: string | null;
  status: DocStatus;
  gross_total: number;
  discount_total: number;
  other_charges: number;
  landed: boolean;
  grand_total: number;
  paid_amount: number;
  remarks: string | null;
  cancel_reason: string | null;
  created_by: string;
  purchase_type?: "credit" | "cash";
  store_name?: string | null;
  despatch?: string | null;
  less_unloading?: number;
  less_freight?: number;
  less_leakage?: number;
  consumer_offer?: number;
  trade_offer?: number;
}

export interface PurchaseLine {
  id: string;
  invoice_id: string;
  product_id: string;
  qty: number;
  unit_id: string;
  factor: number;
  qty_base: number;
  rate: number;
  discount_pct: number;
  discount_amount: number;
  amount: number;
  landed_unit_cost: number;
  flow_id?: string | null;
  batch_id?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  bonus_qty?: number;
  trade_offer?: number;
}

export interface PurchaseReturn {
  id: string;
  number: string;
  date: string;
  invoice_id: string;
  party_id: string;
  reason: string;
  total: number;
  status: DocStatus;
  created_by: string;
}

export interface PurchaseReturnLine {
  id: string;
  return_id: string;
  purchase_line_id: string;
  product_id: string;
  qty_base: number;
  rate: number;
  amount: number;
  cogs: number;
}

// ---------------------------------------------------------------------------
// Ledger
// ---------------------------------------------------------------------------

export type AccountType =
  | "asset"
  | "liability"
  | "equity"
  | "income"
  | "expense";

export interface Account {
  id: string;
  code: string;
  name: string;
  type: AccountType;
  group_name: string;
  is_system: boolean;
  active: boolean;
}

export type VoucherType =
  | "sales"
  | "purchase"
  | "cash_receipt"
  | "cash_payment"
  | "bank_receipt"
  | "bank_payment"
  | "journal"
  | "contra";

export interface Voucher {
  id: string;
  seq?: number;
  number: string;
  type: VoucherType;
  date: string;
  status: DocStatus;
  source_type: string;
  source_id: string;
  narration: string | null;
  created_by: string;
  reversed_by: string | null;
  salesman_id: string | null;
}

export interface GlLine {
  id: string;
  seq?: number;
  voucher_id: string;
  date: string;
  account_id: string;
  party_id: string | null;
  debit: number;
  credit: number;
  narration: string | null;
  cleared: boolean;
}

export interface PaymentAllocation {
  id: string;
  voucher_id: string | null;
  cheque_id: string | null;
  invoice_type: "sale" | "purchase";
  invoice_id: string;
  amount: number;
  status: "active" | "pending_cheque" | "reversed";
}

export interface BankAccount {
  id: string;
  bank_name: string;
  branch: string | null;
  account_title: string;
  account_no: string;
  gl_account_id: string;
  active: boolean;
}

export interface Expense {
  id: string;
  voucher_id: string;
  date: string;
  head_account_id: string;
  amount: number;
  mode: "cash" | "bank";
  bank_account_id: string | null;
  remarks: string | null;
  attachment_name: string | null;
  created_by: string;
  status: DocStatus;
  cancel_reason: string | null;
}

export interface DayClosing {
  id: string;
  date: string;
  system_cash: number;
  counted_cash: number;
  difference: number;
  created_by: string;
  created_at: string;
}

// ---------------------------------------------------------------------------
// Cheques
// ---------------------------------------------------------------------------

export type ChequeStatus =
  | "pending"
  | "deposited"
  | "cleared"
  | "bounced"
  | "cancelled";

export interface Cheque {
  id: string;
  serial: string;
  direction: "received" | "issued";
  cheque_no: string;
  bank: string;
  branch: string | null;
  amount: number;
  cheque_date: string;
  entry_date: string;
  due_date: string;
  party_id: string;
  deposit_bank_account_id: string | null;
  endorsed_supplier_id: string | null;
  status: ChequeStatus;
  bounce_charges: number;
  remarks: string | null;
  created_by: string;
}

export interface ChequeEvent {
  id: string;
  cheque_id: string;
  status: ChequeStatus;
  date: string;
  note: string | null;
  created_by: string;
}

// ---------------------------------------------------------------------------
// Employees, salesmen, recovery
// ---------------------------------------------------------------------------

export interface Employee {
  id: string;
  code: string;
  name: string;
  cnic: string | null;
  phone: string | null;
  address: string | null;
  designation: string | null;
  department: string | null;
  joining_date: string | null;
  salary_type: "monthly" | "daily";
  basic: number;
  allowances: number;
  emergency_contact: string | null;
  documents: string | null;
  status: "active" | "inactive";
  salesman_id: string | null;
}

export interface Attendance {
  id: string;
  employee_id: string;
  date: string;
  status: "present" | "absent" | "leave" | "half_day" | "late";
  remarks: string | null;
}

export interface Salary {
  id: string;
  employee_id: string;
  month: string;
  basic: number;
  allowances: number;
  overtime: number;
  absent_days: number;
  late_days: number;
  deductions: number;
  advance_recovery: number;
  net: number;
  status: "generated" | "paid";
  paid_date: string | null;
  paid_mode: "cash" | "bank" | null;
  bank_account_id: string | null;
  voucher_id: string | null;
}

export interface EmployeeAdvance {
  id: string;
  employee_id: string;
  date: string;
  amount: number;
  installment: number;
  recovered: number;
  status: "open" | "closed";
  remarks: string | null;
}

export interface Salesman {
  id: string;
  code: string;
  name: string;
  employee_id: string | null;
  phone: string | null;
  areas: string | null;
  sales_target: number;
  recovery_target: number;
  commission_pct: number;
  commission_on: "sales" | "recovery";
  status: "active" | "inactive";
}

export interface FollowUp {
  id: string;
  party_id: string;
  date: string;
  promise_date: string | null;
  next_followup_date: string | null;
  status: "pending" | "promised" | "partially_paid" | "disputed" | "paid";
  remarks: string;
  created_by: string;
}

// ---------------------------------------------------------------------------
// Radar, audit, chat, system
// ---------------------------------------------------------------------------

export interface Alert {
  id: string;
  type: string;
  severity: "high" | "medium" | "low";
  message: string;
  record_type: string;
  record_id: string;
  record_label: string;
  dedupe_key: string;
  date: string;
  status: "new" | "read" | "snoozed" | "resolved";
  snooze_until: string | null;
  roles: RoleKey[];
}

export interface AuditLog {
  id: string;
  user_id: string;
  user_email: string;
  action: string;
  entity: string;
  entity_id: string;
  summary: string;
  old_values: string | null;
  new_values: string | null;
  created_at: string;
}

export interface ChatMessage {
  id: string;
  user_id: string;
  role: "user" | "bot";
  text: string;
  created_at: string;
}

export interface PeriodLock {
  year: number;
  month: number;
  locked: boolean;
}

export interface DocCounter {
  type: string;
  fy: string;
  next_number: number;
}

// ---------------------------------------------------------------------------
// The whole database snapshot the pure domain functions work over.
// ---------------------------------------------------------------------------

export interface Db {
  settings: Settings;
  roles: Role[];
  users: UserProfile[];
  demo_users: DemoUser[];
  sessions: DemoSession[];
  categories: Category[];
  units: Unit[];
  products: Product[];
  product_units: ProductUnit[];
  product_flows: ProductFlow[];
  product_batches: ProductBatch[];
  price_history: PriceHistory[];
  stock_movements: StockMovement[];
  parties: Party[];
  sale_invoices: SaleInvoice[];
  sale_lines: SaleLine[];
  sale_returns: SaleReturn[];
  sale_return_lines: SaleReturnLine[];
  purchase_invoices: PurchaseInvoice[];
  purchase_lines: PurchaseLine[];
  purchase_returns: PurchaseReturn[];
  purchase_return_lines: PurchaseReturnLine[];
  accounts: Account[];
  vouchers: Voucher[];
  gl_lines: GlLine[];
  payment_allocations: PaymentAllocation[];
  bank_accounts: BankAccount[];
  expenses: Expense[];
  day_closings: DayClosing[];
  cheques: Cheque[];
  cheque_events: ChequeEvent[];
  employees: Employee[];
  attendance: Attendance[];
  salaries: Salary[];
  employee_advances: EmployeeAdvance[];
  salesmen: Salesman[];
  follow_ups: FollowUp[];
  alerts: Alert[];
  audit_log: AuditLog[];
  chat_messages: ChatMessage[];
  period_locks: PeriodLock[];
  doc_counters: DocCounter[];
}

// ---------------------------------------------------------------------------
// Action inputs & results
// ---------------------------------------------------------------------------

export type ActionResult<T extends object = object> =
  | ({ ok: true } & T)
  | { ok: false; error: string; code?: string };

export interface SaleLineInput {
  product_id: string;
  qty: number;
  unit_id: string;
  rate?: number;
  discount_pct?: number;
  flow_id?: string | null;
  /** Purchase only: create/reuse this flow inline when no flow_id selected. */
  flow_name?: string | null;
  batch_id?: string | null;
  batch_no?: string | null;
  expiry_date?: string | null;
  bonus_qty?: number;
  trade_offer?: number;
}

/** Purchase lines share the sale line shape (flow/batch/bonus/trade offer). */
export type PurchaseLineInput = SaleLineInput;

export interface ChequeOnInvoiceInput {
  cheque_no: string;
  bank: string;
  branch?: string | null;
  amount: number;
  cheque_date: string;
  due_date: string;
}

export interface SaleInput {
  date: string;
  party_id: string;
  salesman_id?: string | null;
  lines: SaleLineInput[];
  invoice_discount_pct?: number;
  invoice_discount_amount?: number;
  other_charges?: number;
  paid_cash?: number;
  paid_bank?: number;
  bank_account_id?: string | null;
  cheque?: ChequeOnInvoiceInput | null;
  remarks?: string | null;
  confirm_credit?: boolean;
  confirm_duplicate_cheque?: boolean;
}

export interface PurchaseInput {
  date: string;
  party_id: string;
  supplier_bill_no?: string | null;
  supplier_bill_date?: string | null;
  lines: SaleLineInput[];
  invoice_discount_pct?: number;
  invoice_discount_amount?: number;
  other_charges?: number;
  landed?: boolean;
  additional_costs?: { label: string; amount: number; landed: boolean }[];
  gst_amount?: number;
  paid_cash?: number;
  paid_bank?: number;
  bank_account_id?: string | null;
  cheque?: ChequeOnInvoiceInput | null;
  remarks?: string | null;
  confirm_duplicate?: boolean;
  confirm_duplicate_cheque?: boolean;
  purchase_type?: "credit" | "cash";
  store_name?: string | null;
  despatch?: string | null;
  less_unloading?: number;
  less_freight?: number;
  less_leakage?: number;
  consumer_offer?: number;
  trade_offer?: number;
}

export interface SaleReturnInput {
  date: string;
  invoice_id: string;
  reason: string;
  lines: { sale_line_id: string; qty_base: number; action: "restock" | "damage" }[];
}

export interface PurchaseReturnInput {
  date: string;
  invoice_id: string;
  reason: string;
  lines: { purchase_line_id: string; qty_base: number }[];
}

export interface ReceiptInput {
  date: string;
  party_id: string;
  amount: number;
  mode: "cash" | "bank" | "cheque";
  bank_account_id?: string | null;
  salesman_id?: string | null;
  allocations?: { invoice_id: string; amount: number }[];
  as_advance?: boolean;
  narration?: string | null;
  cheque?: ChequeOnInvoiceInput | null;
}

export interface SupplierPaymentInput {
  date: string;
  party_id: string;
  amount: number;
  mode: "cash" | "bank" | "cheque";
  bank_account_id?: string | null;
  allocations?: { invoice_id: string; amount: number }[];
  as_advance?: boolean;
  narration?: string | null;
  cheque?: ChequeOnInvoiceInput | null;
}

export interface ExpenseInput {
  date: string;
  head_account_id: string;
  amount: number;
  mode: "cash" | "bank";
  bank_account_id?: string | null;
  remarks?: string | null;
  attachment_name?: string | null;
}

export interface TransferInput {
  date: string;
  from?: string; // 'cash' or bank account id
  to?: string; // 'cash' or bank account id
  from_type?: "cash" | "bank";
  to_type?: "cash" | "bank";
  from_bank_account_id?: string | null;
  to_bank_account_id?: string | null;
  amount: number;
  narration?: string | null;
}

export interface JournalLineInput {
  account_id: string;
  party_id?: string | null;
  debit: number;
  credit: number;
  narration?: string | null;
}

export interface JournalInput {
  date: string;
  type: "journal" | "contra" | "cash_receipt" | "cash_payment" | "bank_receipt" | "bank_payment";
  lines: JournalLineInput[];
  narration?: string | null;
}

export interface ChequeInput {
  direction: "received" | "issued";
  cheque_no: string;
  bank: string;
  branch?: string | null;
  amount: number;
  cheque_date: string;
  entry_date: string;
  due_date: string;
  party_id: string;
  deposit_bank_account_id?: string | null;
  allocations?: { invoice_id: string; amount: number }[];
  remarks?: string | null;
  confirm_duplicate?: boolean;
}

export interface OpeningBalancesInput {
  date: string;
  cash: number;
  banks: { bank_account_id: string; amount: number }[];
  receivables: { party_id: string; amount: number }[];
  payables: { party_id: string; amount: number }[];
}

export interface OpeningStockInput {
  date: string;
  lines: { product_id: string; qty_base?: number; qty?: number; unit_cost: number }[];
}

export interface StockAdjustmentInput {
  date: string;
  product_id?: string;
  type?: "shortage" | "excess";
  qty_base?: number;
  unit_cost?: number;
  reason?: string;
  lines?: {
    product_id: string;
    qty_change?: number;
    qty_base?: number;
    qty?: number;
    type?: string;
    unit_cost?: number;
    reason?: string;
  }[];
}

export interface PhysicalCountInput {
  date: string;
  counts?: { product_id: string; counted_qty: number }[];
  lines?: { product_id: string; counted_qty: number }[];
  reason?: string;
}

// ---------------------------------------------------------------------------
// Read-model (view) types returned by the store read API
// ---------------------------------------------------------------------------

export interface ProductWithStock extends Product {
  qty_on_hand: number;
  /** Null when the role may not see cost figures (server withholds). */
  avg_cost: number | null;
  value: number | null;
  category_name: string;
  base_unit_name: string;
  units: (ProductUnit & { unit_name: string })[];
  flows: (ProductFlow & {
    batches: (ProductBatch & { qty_on_hand: number })[];
  })[];
}

export interface SaleListRow extends SaleInvoice {
  party_name: string;
  salesman_name: string | null;
  pending: number;
  returned_total: number;
}

export interface PurchaseListRow extends PurchaseInvoice {
  party_name: string;
  pending: number;
  returned_total: number;
}

export interface PartyListRow extends Party {
  receivable: number;
  payable: number;
  balance: number;
  salesman_name: string | null;
}

export interface LedgerLineView {
  id: string;
  date: string;
  voucher_id: string;
  voucher_number: string;
  voucher_type: string;
  account_id: string;
  account_code: string;
  account_name: string;
  party_id: string | null;
  party_name: string | null;
  debit: number;
  credit: number;
  narration: string | null;
  cleared: boolean;
  running_balance: number;
  /** Contra (other-side) account of the voucher, for cash/bank book grids. */
  contra_code?: string;
  contra_name?: string;
  cheque_no?: string | null;
  cheque_date?: string | null;
  reference_no?: string | null;
  source_type?: string;
  source_id?: string;
}

export interface AgingRow {
  party_id: string;
  party_name: string;
  bucket_0_30: number;
  bucket_31_60: number;
  bucket_61_90: number;
  bucket_90_plus: number;
  total: number;
}

export interface ChatAnswer {
  text: string;
  table?: { headers: string[]; rows: string[][] };
  link?: { href: string; label: string };
}
