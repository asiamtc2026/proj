# Younis Melamine — Architecture & Interface Contract

This file is the contract between the backend builder (lib/, SQL, actions)
and the UI builder (components/, pages). Both code to it exactly. The spec
is `~/workspace/user/files/Younis_Melamine_Trading_Company.pdf`; the
canonical acceptance scenario figures are in the goal notes. Next.js 16:
read `node_modules/next/dist/docs/` before writing Next code.

## 1. Stack & layout

- Next.js 16.4.6 App Router, React 19, Tailwind 4, TypeScript.
- Dual-mode data layer (pattern from Smart View `lib/store.ts`):
  - Supabase mode when `NEXT_PUBLIC_SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`
    are set: reads via service-role client; writes ONLY through SECURITY
    DEFINER RPCs (atomic). Session = Supabase access token cookie, verified
    per request; profile row gives role + salesman link.
  - Demo mode otherwise: local JSON store at `data/db.json` (gitignored),
    seeded on first run; session = random token in the JSON db; demo users
    below. Demo mutations are single atomic read-modify-write of the db
    object (validate fully before mutating; throw → nothing written).
- Business rules live in `lib/domain/` as pure functions over a `Db`
  snapshot; the demo store applies them directly; SQL RPCs mirror them.
  Identical inputs must produce identical stock/GL/balance results.

File ownership:
- Backend builder: `lib/**`, `app/actions/**`, `app/api/**`,
  `~/workspace/your_files/younis-melamine-setup.sql`, `scripts/**`.
- UI builder: `app/**` pages + layout, `components/**`, `app/globals.css`.
- Shared (backend writes first, UI imports): `lib/types.ts` (all types),
  `lib/format.ts` (money/date formatting), `lib/permissions.ts`.

## 2. Money, dates, rounding

- Money numeric(14,2) PKR. JS: numbers rounded to 2dp at every posting
  boundary (`round2`). Display: thousand separators, 2 decimals.
- Dates stored `YYYY-MM-DD`, displayed `DD-MM-YYYY`.
- Weighted-average cost: full precision internally. Avg cost is DERIVED by
  replaying a product's stock movements in (date, seq) order:
  IN adds qty×unit_cost to value; OUT removes qty×current_avg (COGS).
  COGS per sale line = round2(qty_base × avg_at_that_point).
  A back-dated movement triggers replay; changed COGS on later sales is
  corrected with adjustment GL lines (Dr/Cr COGS vs Inventory) and the
  sale line's stored cogs updated. Opening stock enters at its cost.
- Quantities: base-unit quantities are integers (pieces). Unit conversion:
  qty_base = qty × factor (factor integer ≥ 1). Line rate is per chosen
  unit; amount = qty × rate.

## 3. Chart of accounts (seeded; codes are stable identifiers)

Assets: 1001 Cash in Hand · 1002 Bank (group; each bank account gets its
own GL account 1002-01, 1002-02… created with the bank master) ·
1010 Accounts Receivable (control; party_id on lines) · 1020 Inventory ·
1030 Cheques Receivable · 1031 Employee Advances.
Liabilities: 2001 Accounts Payable (control; party_id) · 2010 Cheques
Payable · 2020 Salary Payable · 2021 GST Payable · 1026 GST Input (asset).
Equity: 3001 Capital · 3002 Retained Earnings.
Income: 4001 Sales · 4002 Sales Returns (contra) · 4003 Discounts Allowed
(contra) · 4004 Bounce Charges Income · 4005 Other Income ·
4006 Discounts Received · 4007 Freight Income · 4008 Stock Adjustment Gain.
Expenses: 5001 COGS · 5101 Rent · 5102 Electricity · 5103 Transport ·
5104 Labour · 5105 Tea & Refreshment · 5106 Repairs & Maintenance ·
5107 Salary Expense · 5108 Bounce Charges Expense · 5109 Freight Inward ·
5110 Commission Expense · 5111 Stock Adjustment Loss · 5199 Other Expenses.
Expense heads (Module 8) map 1:1 to expense accounts; Admin can add heads
(creates account under Expenses). Account fields: id, code, name, type
(asset|liability|equity|income|expense), group_name, is_system, active.

GL model: `vouchers` (id, number, type, date, status posted|cancelled,
source_type, source_id, narration, created_by, created_at, reversed_by) +
`gl_lines` (id, voucher_id, date, account_id, party_id|null, debit, credit,
narration, cleared boolean for bank recon). Every voucher: sum(debit) =
sum(credit) > 0 else rejected. Party balance = sum over AR/AP lines by
party (AR debit-positive = receivable; AP credit-positive = payable).
Account balance: assets/expenses debit-positive; liabilities/equity/income
credit-positive. Trial balance lists every account with balance ≠ 0 in
period scope; total Dr = total Cr always.

## 4. Posting rules (the heart — implement exactly)

Notation: AR(p)=1010 with party p; AP(p)=2001 with party p; Cash=1001;
Bank(b)=bank account's GL account.

- Opening balances (setup action, JV type 'journal', source 'opening'):
  Dr Cash/Bank/AR(p)/Inventory as entered; Cr Capital for the total of
  assets; Dr Capital / Cr AP(p) for opening payables. One balanced voucher.
- Sale invoice (SI): lines net of line discount; invoice discount allocated
  pro-rata to lines for COGS-independent revenue split (discount total is
  its own GL line); other_charges (freight) → Freight Income; GST (if on):
  gst = round2(taxable × rate%) → Cr GST Payable; taxable = net lines +
  charges − invoice discount.
  Lines: Dr AR(p) grand_total · Cr Sales (gross lines total) ·
  Dr Discounts Allowed (line discounts + invoice discount) ·
  Cr Freight Income (charges) · Cr GST Payable (gst) ·
  Dr COGS Σcogs · Cr Inventory Σcogs.
  Payment on invoice (cash/bank part): Dr Cash/Bank · Cr AR(p), recorded
  as a receipt voucher (CRV/BRV) allocated to this invoice. Cheque part:
  creates a received cheque (pending; NO GL) allocated to this invoice.
  Walk-in: party_id null; invoice must be fully paid (cash/bank/cheque);
  no AR line for walk-in when fully paid by cash/bank (Dr Cash Cr Sales
  directly via the same lines with AR skipped and paid part covering all).
  Implementation: always post Dr AR then receipt Cr AR, walk-in uses a
  system party "Walk-in Customer" (seeded, type customer, no credit).
  Simpler and uniform. Walk-in credit is rejected.
- Sales return (SR) vs invoice: value at original line rates (net of that
  line's discount share; invoice-discount share pro-rata). Dr Sales Returns
  · Cr AR(p). Restock lines: Dr Inventory (qty × original line cogs/unit)
  · Cr COGS. Damage lines: no stock IN; value written off:
  Dr Stock Adjustment Loss (cogs value) · Cr COGS (so COGS reduces and the
  loss is visible; inventory untouched). Return reduces invoice pending;
  if return value > invoice pending (already paid), the excess becomes
  party advance (AR goes credit) — allowed, shown as advance.
- Purchase invoice (PI): lines net of discounts; additional costs with
  landed=true are allocated pro-rata by line value into unit costs
  (inventory value = net + landed); landed=false → Dr Freight Inward.
  Dr Inventory (net + landed) · Dr Freight Inward (non-landed charges) ·
  Cr AP(p) grand_total. Payment on invoice: Dr AP · Cr Cash/Bank (CPV/BPV
  allocated). Stock IN per line at landed unit cost; product cost_price
  updated to latest landed unit cost + price_history row. Duplicate
  (supplier, supplier_bill_no) → warning flag returned (UI confirms;
  action accepts `confirm_duplicate`).
- Purchase return (PR): value at original purchase rates. Dr AP(p) ·
  Cr Inventory (qty × current avg cost; difference between return value
  and avg-cost value → Cr/Dr COGS? No: purchase return removes stock at
  avg cost; AP reduced by return value; the difference (return value −
  avg value) posts to COGS (Dr if return value < avg value... define:
  Dr AP return_value · Cr Inventory avg_value · difference: if
  return_value > avg_value → Cr COGS (gain reduces COGS); else Dr COGS.
  Keeps inventory valuation exact.) Stock must suffice (negative-stock
  rule applies).
- Receipt (CRV cash / BRV bank): Dr Cash/Bank · Cr AR(p). Allocations to
  invoices (auto oldest-first when `allocations` omitted); remainder =
  advance. Amount > party pending is allowed ONLY as advance (explicit
  flag `as_advance` or allocations sum < amount → remainder advance;
  never an error). Salesman/collector tagged.
- Payment to supplier (CPV/BPV): Dr AP(p) · Cr Cash/Bank. Allocations to
  purchase invoices; remainder advance. Cash/bank overdraw blocked unless
  setting allow_overdraw.
- Expense: Dr expense account · Cr Cash/Bank (CPV/BPV voucher type
  cash_payment/bank_payment with source 'expense'). Optional attachment
  (file name only in demo; Supabase Storage path in Supabase mode —
  store `attachment_name`; upload UI may store data-URL-free placeholder:
  keep attachment as filename string; real upload is out of scope, note
  in report).
- Contra/transfer: Dr Bank/Cash · Cr Cash/Bank (JV type 'contra').
- Manual JV: arbitrary balanced lines (account + optional party);
  types: journal, contra, cash_receipt, cash_payment, bank_receipt,
  bank_payment, sales, purchase (sales/purchase types are system-only;
  manual JV UI offers journal/contra/cash/bank types). Unbalanced → reject.
- Cheques received: create (pending, NO GL). Deposit: status only.
  Clear: Dr Bank(deposit account) · Cr AR(p); allocations settle invoices
  (allocation rows created at receive time with status pending; they count
  toward invoice pending ONLY when cleared). Bounce before clear: no GL
  reversal; optional charges: Dr AR(p) · Cr Bounce Charges Income.
  Bounce after clear: Dr AR(p) · Cr Bank (reverse) + charges as above.
  Endorse to supplier: cheque.linked_supplier_id set; on clear:
  Dr AP(supplier) · Cr AR(customer) (no bank movement); bounce after
  endorse-clear reverses both + charges Dr AR(customer).
  Cheques issued: issue → Dr AP(p) · Cr Cheques Payable (allocations
  settle supplier invoices immediately? NO — mirror received: supplier
  invoice pending settles on clear; but AP GL moves at issue into
  Cheques Payable so AP balance drops while invoice pending shows
  "cheque pending". Party balance (AP) reflects issued cheques; invoice
  pending counts them as pending-until-cleared. Hmm — inconsistency with
  received side. DECISION (uniform, matches scenario): issued cheque:
  NO GL at issue; clear → Dr AP · Cr Bank; bounce → charges Dr Bounce
  Charges Expense · Cr AP(p) (supplier may charge us; default charges 0).
  Cheques Payable account seeded for manual use. Party balance moves only
  on clear, both directions. Invoice pending (both sides) counts pending
  cheques as NOT settled.
- Salary: generate (once per employee/month): Dr Salary Expense (net +
  advance recovery? No: Dr Salary Expense gross_earnings · Cr Employee
  Advances recovery · Cr Salary Payable net). Pay: Dr Salary Payable ·
  Cr Cash/Bank. Advance give: Dr Employee Advances · Cr Cash/Bank.
  Commission pay: Dr Commission Expense · Cr Cash/Bank (payment voucher).
- Stock adjustment (ADJ): shortage/damage/breakage: Dr Stock Adjustment
  Loss (qty × avg) · Cr Inventory. Excess/count-gain: Dr Inventory ·
  Cr Stock Adjustment Gain. Opening stock: Dr Inventory · Cr Capital.
  Physical count → generates one ADJ with per-product diff lines.
- Cancel document: creates reversing voucher (same lines negated, type
  same, source 'reversal', reversed_by link), reverses stock movements
  (movement rows with negative of original, doc_type 'reversal'), frees
  allocations, status=cancelled with reason + audit. Numbers never reused.
- Period lock: postings with date in a locked period (periods table:
  year, month, locked) rejected; Admin can unlock. FY: settings
  fy_start_month (default 7). Year-end closing: closing voucher moves
  income/expense balances to Retained Earnings; balances carry forward
  (balance queries are cumulative from epoch, so closing is presentational
  + locks the year; P&L for a year = income/expense lines in that FY).

Rule checks (every posting path, both modes):
- Negative stock: resulting qty < 0 → reject unless settings.allow_negative_stock.
- Credit limit: customer balance after invoice > credit_limit (limit > 0)
  → settings.credit_limit_mode 'block' rejects, 'warn' returns warning
  flag and proceeds only with `confirm_credit` true.
- Discount limit: effective discount % (total discount / gross) >
  role.max_discount_pct → reject (Admin unlimited). Rate edit: line rate
  ≠ price-level price requires permission flag rate_edit.
- Minimum selling price: line rate (per base unit) < product.min_price →
  reject unless Admin.
- Cash/bank overdraw: payment > account balance → reject unless
  settings.allow_overdraw.
- Period lock, cancelled-document edits, return qty > invoiced−returned,
  payment allocation > invoice pending (per invoice), salary double-gen,
  attendance uniqueness (employee+date), cheque duplicate (bank+party+
  cheque_no) → warning flag like duplicate bill.

## 5. Document numbering

Per type per FY: SI, PI, SR, PR, CRV, BRV, CPV, BPV, JV, ADJ, EXP? No —
expenses use CPV/BPV vouchers. Cheque register serial: CHQ-R-#### /
CHQ-I-####. Format `SI-0001` (4-digit pad, grows naturally). Counters
table (type, fy, next). FY label from date + fy_start_month.

## 6. Types (lib/types.ts — backend writes, UI imports)

All ids string (uuid). Dates `YYYY-MM-DD`. Timestamps ISO strings.

```ts
export type RoleKey = 'admin'|'accountant'|'sales'|'store'|'recovery'|'viewer';
export type ModuleKey = 'dashboard'|'inventory'|'stock'|'sales'|'purchase'|'parties'|'ledger'|'cashbank'|'reports'|'employees'|'salesmen'|'recovery'|'cheques'|'radar'|'chatbot'|'settings'|'audit';
export type ActionKey = 'view'|'add'|'edit'|'cancel'|'print'|'export'|'approve';
export interface RolePerms { modules: Record<ModuleKey, ActionKey[]>; see_profit: boolean; see_cost: boolean; see_salary: boolean; see_ledger: boolean; rate_edit: boolean; max_discount_pct: number; }
export interface Role { id: string; key: RoleKey; name: string; perms: RolePerms; is_system: boolean; }
export interface UserProfile { id: string; email: string; display_name: string; role_id: string; salesman_id: string|null; active: boolean; }
export interface SessionUser { id: string; email: string; display_name: string; role: Role; salesman_id: string|null; }
```

Entities (fields; `?` = nullable):
- Settings: company_name, gst_enabled, gst_rate, dead_party_days,
  allow_negative_stock, allow_overdraw, credit_limit_mode ('block'|'warn'),
  fy_start_month, cheque_due_alert_days, radar: {large_discount_pct,
  unusual_expense_amount, toggles: Record<string,boolean>}.
- Category: id, name, parent_id?, active.
- Unit: id, name (Piece/Dozen/Carton/Set…), active.
- Product: id, code (unique), barcode?, name, category_id, subcategory_id?,
  brand?, size?, colour?, description?, image_url?, base_unit_id,
  cost_price, price_retail, price_wholesale, price_dealer, min_price,
  reorder_level, max_level, active, created_at. ProductUnit: id,
  product_id, unit_id, factor. PriceHistory: id, product_id, field
  ('cost'|'retail'|'wholesale'|'dealer'|'min'), old_value, new_value,
  changed_by, changed_at, source.
- StockMovement: id, seq, product_id, date, doc_type
  ('opening'|'purchase'|'sale'|'sale_return'|'purchase_return'|'adjustment'|'reversal'),
  doc_id, doc_number, qty_in, qty_out, unit_cost (for IN), cogs (for OUT,
  filled by replay), avg_cost_after, reason?, created_by.
  Derived per product: qty_on_hand, avg_cost, value.
- Party: id, code, name, business_name?, type
  ('customer'|'dealer'|'supplier'|'both'), city?, area?, address?,
  phone?, whatsapp?, contact_person?, cnic_ntn?, credit_limit,
  credit_days, price_level ('retail'|'wholesale'|'dealer'),
  salesman_id?, active, notes?, is_walkin.
- SaleInvoice: id, number, fy, date, party_id, salesman_id?, status
  ('posted'|'cancelled'), gross_total, discount_total, other_charges,
  gst_amount, grand_total, paid_amount (cash/bank at invoice), remarks?,
  cancel_reason?, created_by, created_at.
  SaleLine: id, invoice_id, product_id, qty, unit_id, factor, qty_base,
  rate, discount_pct, discount_amount, amount, cogs, flow_id?, batch_id?,
  batch_no?, expiry_date?, bonus_qty?, trade_offer?.
- SaleReturn: id, number, date, invoice_id, party_id, reason, total,
  status, created_by. SaleReturnLine: id, return_id, sale_line_id,
  product_id, qty_base, rate, amount, action ('restock'|'damage'), cogs.
- PurchaseInvoice: id, number, fy, date, party_id, supplier_bill_no?,
  supplier_bill_date?, status, gross_total, discount_total, other_charges,
  landed (bool), grand_total, paid_amount, remarks?, cancel_reason?,
  created_by, purchase_type? ('credit'|'cash'), store_name?, despatch?,
  less_unloading?, less_freight?, less_leakage?, consumer_offer?,
  trade_offer?. PurchaseLine: like SaleLine + landed_unit_cost (no cogs).
- ProductFlow: id, product_id, name (unique per product), active,
  created_at. ProductBatch: id, product_id, flow_id, batch_no (unique per
  flow), expiry_date?, active, created_at. Db adds product_flows +
  product_batches; StockMovement adds flow_id?/batch_id?.
  ProductWithStock.flows: (ProductFlow & {batches: (ProductBatch &
  {qty_on_hand})[]})[] — batch qty derived from movements' batch_id.
  Store adds deleteProduct(user,id)→{id} (blocked with counts when any
  sale/purchase/return line or stock movement references the product;
  else removes product/units/price_history/flows/batches + audit),
  saveProductFlow/deleteProductFlow, saveProductBatch/deleteProductBatch
  (ownership + uniqueness validated; delete blocked when lines/movements
  reference them; deleting a flow also removes its unreferenced batches).
  Sale/purchase lines: flow must belong to product, batch to flow+product;
  purchase batch_no without batch_id finds/creates the batch under the
  flow (flow required). Stock moves (qty+bonus_qty)×factor (qty_base
  includes bonus); line amount = qty×rate − discount − trade_offer;
  discount_total = line discounts + line trade offers + invoice discount.
  Sale with a batch selected cannot exceed that batch's on-hand qty
  (unless allow_negative_stock). Purchase footer deductions
  (less_unloading/freight/leakage + consumer_offer + trade_offer) reduce
  grand_total and credit Discounts Received; purchase_type 'cash'
  requires paid (cash+bank+cheque) ≥ grand_total. Return/cancel reversal
  movements carry the original flow_id/batch_id. Supabase: run
  ~/workspace/your_files/younis-flow-batch-2026-12-22.sql after the setup
  SQL (tables/columns/RPCs delete_product, save/delete_product_flow,
  save/delete_product_batch + replaced process_sale/process_purchase/
  returns/cancel_document); reads tolerate the tables missing (→ [])
  until it is run.
- PurchaseReturn: like SaleReturn (vs purchase invoice).
- Voucher: id, number, type ('sales'|'purchase'|'cash_receipt'|
  'cash_payment'|'bank_receipt'|'bank_payment'|'journal'|'contra'),
  date, status, source_type, source_id, narration?, created_by,
  reversed_by?. GlLine: id, voucher_id, date, account_id, party_id?,
  debit, credit, narration?, cleared.
- PaymentAllocation: id, voucher_id (receipt/payment) OR cheque_id,
  invoice_type ('sale'|'purchase'), invoice_id, amount, status
  ('active'|'pending_cheque'|'reversed').
- BankAccount: id, bank_name, branch?, account_title, account_no,
  gl_account_id, active.
- Expense: id, voucher_id, date, head_account_id, amount, mode
  ('cash'|'bank'), bank_account_id?, remarks?, attachment_name?, created_by.
- Cheque: id, serial, direction ('received'|'issued'), cheque_no, bank,
  branch?, amount, cheque_date, entry_date, due_date, party_id,
  deposit_bank_account_id?, endorsed_supplier_id?, status
  ('pending'|'deposited'|'cleared'|'bounced'|'cancelled'), bounce_charges,
  remarks?, created_by. ChequeEvent: id, cheque_id, status, date, note?,
  created_by.
- Employee: id, code, name, cnic?, phone?, address?, designation?,
  department?, joining_date?, salary_type ('monthly'|'daily'), basic,
  allowances, emergency_contact?, documents?, status
  ('active'|'inactive'), salesman_id?.
- Attendance: id, employee_id, date, status
  ('present'|'absent'|'leave'|'half_day'|'late'), remarks?.
- Salary: id, employee_id, month (YYYY-MM), basic, allowances, overtime,
  absent_days, late_days, deductions, advance_recovery, net, status
  ('generated'|'paid'), paid_date?, paid_mode?, bank_account_id?,
  voucher_id?.
- EmployeeAdvance: id, employee_id, date, amount, installment, recovered,
  status ('open'|'closed'), remarks?.
- Salesman: id, code, name, employee_id?, phone?, areas?, sales_target,
  recovery_target, commission_pct, commission_on ('sales'|'recovery'),
  status.
- FollowUp: id, party_id, date, promise_date?, next_followup_date?,
  status ('pending'|'promised'|'partially_paid'|'disputed'|'paid'),
  remarks, created_by. (append-only)
- Alert: id, type, severity ('high'|'medium'|'low'), message, record_type,
  record_id, record_label, dedupe_key, date, status
  ('new'|'read'|'snoozed'|'resolved'), snooze_until?, roles (RoleKey[]).
- AuditLog: id, user_id, user_email, action, entity, entity_id, summary,
  old_values?, new_values?, created_at.
- ChatMessage: id, user_id, role ('user'|'bot'), text, created_at.
- PeriodLock: year, month, locked. DocCounter: type, fy, next_number.

## 7. Store read API (lib/store.ts exports; UI pages call via server components)

All reads take the session user for scoping (salesman-restricted sales role
sees only own salesman data where noted). Return plain JSON-able data.

- getSettings(), getRoles(), getUsers() (admin), getAuditLog(filters)
- listProducts({search, categoryId, status, page, pageSize, sort}) →
  {rows: ProductWithStock[], total}; ProductWithStock adds qty_on_hand,
  avg_cost, value. getProduct(id) (+units, price history, stock ledger)
- listCategories(), listUnits()
- getStockSummary({search, categoryId, asOf?}) → rows + totals
- getStockLedger(productId, {from,to}) → movements with running balance
- listSales({from,to,partyId,salesmanId,status,search,page,pageSize}) →
  rows with pending amount; getSale(id) → invoice+lines+allocations+returns
- listPurchases(...), getPurchase(id)
- listParties({type, search, status, page...}) → rows with balance;
  getParty(id) → profile + ledger lines + aging + cheques + followups
- getPartyLedger(partyId, {from,to}) → lines with running balance
- getAging({type}) → per party buckets 0-30/31-60/61-90/90+ (FIFO by
  invoice date over pending)
- getDeadParties(days) ; getDealerHistory(partyId); getSupplierHistory(partyId)
- listVouchers({type,from,to,search,page}); getVoucher(id)
- getAccountLedger(accountId|partyId, {from,to}); getTrialBalance({from,to});
  getProfitLoss({from,to}); getBalanceSheet({asOf}); getYearlyLedger(accountId|partyId, fy)
- getCashBook({date|from,to}); getBankBook(bankAccountId,{from,to});
  listBankAccounts(); listExpenses({from,to,headId,search,page});
  getDayClosing(date)
- listEmployees(); getEmployee(id) (+attendance summary, advances, salaries)
- getAttendanceSheet(month) → grid; listSalaries(month); getSalary(id)
- listSalesmen(); getSalesmanReport(id,{from,to}) → sales, collections,
  outstanding, target vs achievement, commission statement
- getRecoveryPending({salesmanId?}) → invoice-wise pending + buckets;
  listFollowUps({date?}); getRecoveryHistory({from,to,partyId?})
- listCheques({status,direction,partyId,from,to,page}); getCheque(id)
  (+events, allocations); getPartyCheques(partyId)
- getAlerts(user) → visible alerts; runRadarChecks() (also an action)
- getDashboard(user, {from,to}) → cards, today widgets, trend series,
  top products/customers, expense-by-category, radar counts (profit/cost
  fields null when role lacks see_profit)
- getChatHistory(userId)
- getModuleReports(user, {from,to}) → read-only A-to-Z reports (one
  section per business module: sales, purchases, parties/customers,
  vendors, cheques, receipts/payments, cash & bank + expenses, stock &
  inventory, employees, salesmen, recovery, ledger trial balance/P&L/
  balance sheet, radar). Each section is included only when the role can
  view that module; profit/cost/salary/ledger figures follow the
  see_profit/see_cost/see_salary/see_ledger flags; salesman-restricted
  users are scoped to their own sales/parties/recovery. Totals use the
  same domain helpers as the module pages (posted only; cancelled shown
  separately). No schema change: computed from the Db snapshot.

Implementation notes (as built):
- lib/store.ts exports a `getStore()` Store object AND flat named read
  functions (getSettings, listProducts, getSale, …) that pages import
  directly. The flat functions accept an optional session user; when
  omitted they resolve the session from the cookie themselves.
- Paginated lists return {rows, total, page, pageSize}.
- The flat getSettings() also includes `periods` (period-lock rows) so the
  settings page can render locks without a second call.
- Trial-balance rows carry flattened account_id/code/name/type next to the
  nested `account`, plus a top-level `totals: {debit, credit}`.
- Account/party ledger results expose the same array as both `lines` and
  `rows`. getAccountLedger accepts an account id, an account code, or a
  party id. getBalanceSheet accepts a date string or {asOf}.
  getYearlyLedger defaults to the current FY when none is given.
- ProductWithStock.avg_cost and .value are `number | null`: cost figures
  are withheld (null) from roles without see_cost.
- getChatHistory accepts a session user or a user-id string and returns
  the signed-in user's own history.

## 8. Server actions (app/actions/*.ts; all check session + permission; return {ok:true,...}|{ok:false,error})

- auth: loginAction(email,password), logoutAction()
- settings: updateSettingsAction, upsertRoleAction, setUserRoleAction,
  createUserAction (demo: creates demo user; supabase: profile row for an
  existing Auth user by email — note in UI), togglePeriodLockAction,
  yearEndClosingAction, backupExportAction (returns JSON string),
  backupRestoreAction(json)
- inventory: saveProductAction, deactivateProductAction,
  saveCategoryAction, saveUnitAction, importProductsAction(rows),
  openingStockAction
- stock: stockAdjustmentAction, physicalCountAction (creates ADJ)
- sales: createSaleAction(input) → {invoice, warnings?} (warnings:
  credit_limit when mode=warn & not confirmed → ok:false code
  'credit_limit' so UI can confirm), cancelSaleAction(id, reason),
  createSaleReturnAction, cancelSaleReturnAction
- purchases: createPurchaseAction (duplicate-bill → ok:false code
  'duplicate_bill' unless confirm_duplicate; cost-change warning in
  result.warnings), cancelPurchaseAction, createPurchaseReturnAction
- parties: savePartyAction, deactivatePartyAction, addFollowUpAction
- ledger: createJournalAction(lines), cancelVoucherAction (manual only),
  saveAccountAction
- cashbank: receivePaymentAction, paySupplierAction, addExpenseAction,
  cancelExpenseAction, transferAction, saveBankAccountAction,
  markClearedAction(lineId, cleared), dayClosingAction(counted)
- employees: saveEmployeeAction, markAttendanceAction(entries[]),
  generateSalaryAction(employeeId, month, {overtime}), regenerateSalaryAction,
  paySalaryAction(salaryId, mode, bankAccountId?), addAdvanceAction
- salesmen: saveSalesmanAction, payCommissionAction(salesmanId, amount, mode)
- cheques: createChequeAction, depositChequeAction, clearChequeAction,
  bounceChequeAction(charges), cancelChequeAction, endorseChequeAction
- radar: runRadarChecksAction, markAlertReadAction, snoozeAlertAction
- chat: askChatAction(question) → {text, table?, link?} (logs question)

Sale input shape:
```ts
interface SaleInput { date: string; party_id: string; salesman_id?: string|null;
  lines: {product_id: string; qty: number; unit_id: string; rate?: number; discount_pct?: number}[];
  invoice_discount_pct?: number; invoice_discount_amount?: number;
  other_charges?: number; paid_cash?: number; paid_bank?: number; bank_account_id?: string|null;
  cheque?: {cheque_no: string; bank: string; branch?: string; amount: number; cheque_date: string; due_date: string} | null;
  remarks?: string; confirm_credit?: boolean; }
```
Rate omitted → price-level price. Purchase input analogous (+ supplier_bill_no/date, landed flag, additional_costs).

Implementation notes (as built):
- Actions return {ok:false, error, code?}; domain error codes pass through
  (credit_limit, duplicate_bill, duplicate_cheque, negative_stock,
  discount_limit, period_locked, unbalanced, overdraw, …) so the UI can
  offer confirm flows.
- Cancel actions accept an optional reason; when omitted the action layer
  supplies "Cancelled by user" (the domain still requires a reason).
- logoutAction is form-action compatible: it accepts optional FormData,
  signs out, and redirects to /login.
- createSaleAction/createPurchaseAction accept the typed input or an
  untyped record built by the form; the domain validates everything.
- Receipts and supplier payments accept mode 'cheque' with a cheque
  object; cheque mode records a pending cheque and posts no GL. The store
  returns {voucher, cheque} with one of them null.
- transferAction accepts {from, to} objects or the flat
  {from_type, from_bank_account_id, to_type, to_bank_account_id} shape.
- stockAdjustmentAction accepts a single-product input or
  {lines: [{product_id, qty_change, type, reason}]}; physicalCountAction
  accepts counts or lines; openingStockAction lines accept qty_base or qty.
- Cheque actions default dates to today: deposit(id, bankAccountId),
  clear(id), bounce(id, charges) or (id, date, charges),
  cancel(id, reason) or (id, date, reason), endorse(id, supplierId).
- dayClosingAction accepts {date, counted}, {date, counted_cash}, or a
  numeric counted value. regenerateSalaryAction accepts a salary id or
  (employeeId, month). togglePeriodLockAction accepts (year, month,
  locked) or an object. yearEndClosingAction accepts an FY string, an FY
  start year, or {fy}.
- savePartyAction accepts create-only opening_balance/opening_type and
  posts the opening AR/AP against Capital. saveBankAccountAction accepts
  opening_balance and posts Dr Bank / Cr Capital on create.
- Settings/role actions normalize loose UI strings (credit_limit_mode,
  permission modules, party/salesman/employee enums) into the typed
  shapes before calling the store; the domain re-validates.

## 9. SQL (single file, idempotent)

Tables mirror §6 types (snake_case). RLS ON everywhere: anon = no access;
authenticated = SELECT only; all writes via SECURITY DEFINER RPCs that
resolve the caller's profile from auth.uid() and enforce permissions +
rules. RPCs: process_sale(jsonb), process_purchase(jsonb),
process_sale_return(jsonb), process_purchase_return(jsonb),
receive_payment(jsonb), pay_supplier(jsonb), post_expense(jsonb),
post_transfer(jsonb), post_journal(jsonb), cheque_transition(jsonb),
pay_salary(jsonb), generate_salary(jsonb), stock_adjustment(jsonb),
opening_stock(jsonb), opening_balances(jsonb), cancel_document(jsonb),
save_product(jsonb), save_party(jsonb), save_employee(jsonb),
mark_attendance(jsonb), save_salesman(jsonb), add_followup(jsonb),
mark_alert(jsonb), run_radar_checks(), backup_export() → jsonb,
backup_restore(jsonb). Master-data saves (categories/units/accounts/
bank accounts/settings/roles) via RPCs too (save_master(jsonb) generic
with table whitelist) so RLS stays write-deny. Seeds: accounts, roles+
permissions, expense heads (= expense accounts), units (Piece, Dozen,
Carton, Set), walk-in party, settings defaults, doc counters. Profiles
link final step commented. Header: run instructions + env list
(NEXT_PUBLIC_SUPABASE_URL, NEXT_PUBLIC_SUPABASE_ANON_KEY,
SUPABASE_SERVICE_ROLE_KEY). Starts with `reset role;`.

Implementation notes (as built):
- Extra RPCs beyond the list above, used by SupabaseStore: create_profile,
  toggle_period_lock, year_end_closing, mark_cleared, add_advance,
  pay_commission, log_chat. run_radar_checks and backup_export accept the
  standard p_payload jsonb argument (defaulted) like every other RPC.
- Actor resolution: RPCs prefer auth.uid(). Because the app calls RPCs
  with the service-role key (which carries no end-user uid), the payload
  also carries actor_id; it is honoured only when there is no auth.uid()
  and the request is not a plain authenticated JWT (service-role claim or
  direct SQL session). The profile must exist and be active either way.
- Rule failures raise with the machine code in the exception DETAIL
  (credit_limit, negative_stock, …); the store maps it to ActionResult.code.
- Reversed vouchers keep status 'posted' with reversed_by set — exactly
  like lib/domain — so balances include original + reversal (net zero).
- sale_lines/purchase_lines carry a line_no column used to match replayed
  movement COGS back to lines in order.
- backup_restore keeps existing profiles so the admin login survives.

## 10. UI contract

- Layout: left sidebar (grouped Core / Business Mgmt per guide §1) +
  topbar (company name, alert bell with count, theme toggle, user menu).
  Mobile: sidebar becomes drawer. Flat colours from the YM logo (navy +
  vivid blue, changed 2026-12-03): light theme primary #0056dd, sidebar
  deep navy #081a3d, page bg #f3f6fb, cards white, borders #d5e0f0;
  semantic green #15803d / amber #b45309 / red #b91c1c kept for
  money/status. Dark theme: bg #060d1d, surface #0c1830, sidebar
  #050c1c, primary #2e8cff. No gradients anywhere. Logo assets:
  public/logo-mark.png (navy), public/logo-mark-light.png (white/blue
  for the sidebar), public/logo-full.png (lockup for login),
  app/icon.png, app/opengraph-image.png.
- Shared components: `DataTable` (search, filter slot, sortable headers,
  pagination, Excel export button via xlsx), `Modal`, `ConfirmDialog`,
  `FormField`, `Money` (format), `PartyPicker`, `ProductPicker` (shows
  live stock + price by level), `DateRangeFilter`, `PrintShell`
  (company header + date + page numbers via CSS counters), `BarChart` /
  `LineChart` (hand-rolled SVG, flat).
- Every entity page: list + create/edit in modals; detail views with tabs.
  Sale/purchase entry: full-screen modal form with line editor (product
  picker, unit select, qty, rate, discount, live stock + totals).
- Print: /sales/[id]/print (A4), /sales/[id]/print?thermal=1 (80mm),
  purchase print, party statement print, salary slip, stock count sheet,
  barcode labels page, voucher print. Print CSS: @page margins, header
  repeated, page numbers "Page X" via counter (browser print), hide app
  chrome.
- Chat: floating button on every page → panel; /chat full page. Answers
  render text + optional table + link.
- Permission-aware UI: hide/disable actions the role lacks; hide profit/
  cost/salary figures when flags off (server also withholds).
- Demo banner: when in demo mode show a slim "Demo mode — local data"
  strip; login page lists demo users.

## 11. Chatbot (lib/domain/chatbot.ts — pure, shared)

Rule-based intent matching (EN + Roman Urdu keywords). Intents: today
sales/collections/purchases/expenses; product stock by name (fuzzy);
low/out-of-stock list; party balance by name; overdue customers; supplier
payable (total + by name); cheque due/status; top products; top customers;
P&L (see_profit only); aging summary; salary (see_salary only, else
refuse politely); help. Unknown → "I could not find that…" + suggestions.
Returns {text, table?: {headers, rows}, link?: {href, label}}.

## 12. Demo seed (demo mode only; lib/seed.ts)

Opening: Cash 500,000, Bank 1,000,000 (Main Bank), Capital 1,500,000.
Products: Dinner Set 24pc (Piece/Dozen/Carton; retail 150 wholesale 135
dealer 120 min 110; opening stock 0 — scenario purchases it), Melamine
Plate 10", Bowl Set, Tea Cup Set, Serving Tray (each with prices + small
opening stock via opening entry). Parties: Dealer B (dealer, limit
200,000, days 30, salesman S1), City Crockery (wholesale), Walk-in
(seeded system party), Supplier: Karachi Melamine Wholesale, Lahore
Plastics. Salesmen S1 Ahmed Raza (commission 2% on sales), S2 Bilal Khan.
Employees: 3 (incl. one basic 30,000). Demo users per §1 roles with
password demo1234. Seed must NOT pre-post the acceptance scenario — the
tester drives it. (Opening stock for non-scenario products is fine.)

## 13. Verification (tester)

- Fresh local Postgres: db ym_test, roles anon/authenticated/service_role,
  auth stub (auth.users + auth.uid() fixed uuid + profile row admin).
  Run setup SQL twice (idempotent). Drive RPCs through the canonical
  scenario; assert every figure. Rule tests via RPCs too.
- Demo-mode UI: Playwright (scripts in ~/workspace/.shot, run from there):
  login as admin, create purchase/sale/return/cheques/expense/salary via
  UI, assert dashboard + P&L + trial balance + balance sheet figures;
  rule tests via UI where feasible (negative stock block message, credit
  block, sales-user login hides profit + 10% discount blocked, cancel
  SI-0002 reverses). Responsive probe 360/390/768/1024/1440 all pages.
- tsc 0, lint 0 errors, build 0.
