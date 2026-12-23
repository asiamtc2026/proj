"use client";

import { toast } from "@/components/Toast";
import { NavSelect } from "@/components/NavSelect";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import {
  addExpenseAction, cancelExpenseAction, dayClosingAction, markClearedAction,
  paySupplierAction, receivePaymentAction, saveBankAccountAction, transferAction,
} from "@/app/actions/cashbank";
import { createChequeAction } from "@/app/actions/cheques";
import {
  deleteCashEntryAction, deleteDayClosingAction, deleteMasterAction,
  editCashEntryAction, editExpenseAction,
} from "@/app/actions/editdelete";
import { StatCard, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { BankAccountPicker, PartyPicker, type BankOption, type PartyOption } from "@/components/Pickers";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, round2, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

// Voucher sources Cash/Bank owns: edited/deleted here via editdelete actions.
const EDITABLE_SOURCES = ["receipt", "payment", "transfer", "manual", "expense", "employee_advance", "commission"];

function sourceLink(r: Rec): string | null {
  const st = s(r.source_type);
  const sid = s(r.source_id);
  if (st === "sale" || st === "sales") return sid ? `/sales?view=${sid}` : "/sales";
  if (st === "sale_return") return "/sales?tab=returns";
  if (st === "purchase") return sid ? `/purchases?view=${sid}` : "/purchases";
  if (st === "purchase_return") return "/purchases?tab=returns";
  if (st === "cheque_clear" || st === "cheque_bounce" || st === "cheque") return sid ? `/cheques?view=${sid}` : "/cheques";
  if (st === "salary_generate" || st === "salary_pay") return "/employees?tab=salary";
  if (st === "adjustment" || st === "opening_stock" || st === "cogs_adjustment") return "/stock";
  if (st === "opening") return "/settings";
  return null;
}

export default function CashBankClient(props: {
  tab: string;
  cashLines: Rec[];
  cashOpening: number;
  cashClosing: number | null;
  banks: Rec[];
  bankBook: Rec[];
  bankBookMeta: Rec;
  bankId: string;
  expenses: Rec[];
  vouchers: Rec[];
  parties: Rec[];
  salesmen: Rec[];
  pendingSales: Rec[];
  purchases: Rec[];
  expenseHeads: Rec[];
  dayClosing: Rec | null;
  closeDate: string;
  bookDate: string;
  bookAccount: string;
  bookLines: Rec[];
  bookOpening: number;
  bookClosing: number;
  from: string;
  to: string;
  canAdd: boolean;
  canCancel: boolean;
  canExport: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/cash-bank");
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [receiveOpen, setReceiveOpen] = useState(() => searchParams.get("action") === "receive" && props.canAdd);
  const [payOpen, setPayOpen] = useState(() => searchParams.get("action") === "pay" && props.canAdd);
  const [expenseOpen, setExpenseOpen] = useState(() => searchParams.get("action") === "expense" && props.canAdd);
  const [transferOpen, setTransferOpen] = useState(false);
  const [bankOpen, setBankOpen] = useState(false);
  const [editBankTarget, setEditBankTarget] = useState<Rec | null>(null);
  const [deleteBankTarget, setDeleteBankTarget] = useState<Rec | null>(null);
  const [editExpenseTarget, setEditExpenseTarget] = useState<Rec | null>(null);
  const [deleteExpenseTarget, setDeleteExpenseTarget] = useState<Rec | null>(null);
  const [deleteExpenseReason, setDeleteExpenseReason] = useState("");
  const [editBookTarget, setEditBookTarget] = useState<Rec | null>(null);
  const [deleteBookTarget, setDeleteBookTarget] = useState<Rec | null>(null);
  const [deleteBookReason, setDeleteBookReason] = useState("");
  const [presetParty] = useState(() => searchParams.get("party") ?? "");

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const bankOptions: BankOption[] = props.banks.map((b) => ({
    id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no), balance: b.balance !== undefined ? n(b.balance) : undefined,
  }));
  const customers: PartyOption[] = props.parties
    .filter((p) => ["customer", "dealer", "both"].includes(s(p.type)))
    .map((p) => ({ id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type), balance: n(p.balance), price_level: s(p.price_level), salesman_id: s(p.salesman_id) || null }));
  const suppliers: PartyOption[] = props.parties
    .filter((p) => ["supplier", "both"].includes(s(p.type)))
    .map((p) => ({ id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type), balance: n(p.balance) }));
  const partyName = (id: unknown) => s(props.parties.find((p) => s(p.id) === s(id))?.name) || "—";
  const bankName = (id: unknown) => { const b = props.banks.find((x) => s(x.id) === s(id)); return b ? `${s(b.bank_name)} — ${s(b.account_title)}` : "—"; };
  const headName = (id: unknown) => { const h = props.expenseHeads.find((x) => s(x.id ?? x.account_id) === s(id)); return h ? `${s(h.code)} ${s(h.name ?? h.account_name)}`.trim() : s(id); };

  // Entries owned by Cash/Bank edit/delete in place; system entries
  // (sale/purchase/cheque/salary/…) link to their source module, where
  // Edit/Delete reverse stock and ledger correctly.
  const entryActions = (r: Rec) => {
    const voucherId = s(r.voucher_id ?? r.id);
    const sourceType = s(r.source_type);
    const cancelled = s(r.status) === "cancelled";
    if (!cancelled && EDITABLE_SOURCES.includes(sourceType)) {
      return (
        <span className="row-actions">
          {props.canAdd && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditBookTarget({ ...r, voucher_id: voucherId })}>Edit</button>}
          {props.canCancel && <button type="button" className="btn btn-small" disabled={busy} onClick={() => { setDeleteBookReason(""); setDeleteBookTarget({ ...r, voucher_id: voucherId }); }}>Delete</button>}
        </span>
      );
    }
    const link = cancelled ? `/ledger?tab=vouchers&view=${voucherId}` : sourceLink(r) ?? `/ledger?tab=vouchers&view=${voucherId}`;
    return (
      <span className="row-actions">
        <Link className="btn btn-small" href={link} title={cancelled ? "Deleted entry" : "Edit in its source module"}>Edit</Link>
        {!cancelled && <Link className="btn btn-small" href={link} title="Delete in its source module">Delete</Link>}
      </span>
    );
  };

  const dateFilter = (
    <div className="card no-print" style={{ padding: 12 }}>
      <DateRangeFilter from={props.from} to={props.to} />
    </div>
  );

  const quickBar = (
    <div className="quick-actions" style={{ marginBottom: 12 }}>
      {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => setReceiveOpen(true)}>+ Receive Payment</button>}
      {props.canAdd && <button type="button" className="btn" onClick={() => setPayOpen(true)}>+ Pay Supplier</button>}
      {props.canAdd && <button type="button" className="btn" onClick={() => setExpenseOpen(true)}>+ Add Expense</button>}
      {props.canAdd && <button type="button" className="btn" onClick={() => setTransferOpen(true)}>+ Transfer Cash/Bank</button>}
    </div>
  );

  const modals = (
    <>
      <PaymentModal
        key={`receive-${props.bookDate}`}
        defaultDate={props.bookDate}
        open={receiveOpen}
        kind="receive"
        parties={customers}
        banks={bankOptions}
        salesmen={props.salesmen}
        pending={props.pendingSales}
        presetParty={presetParty}
        onClose={() => setReceiveOpen(false)}
        onSaved={() => { setReceiveOpen(false); toast("Payment received."); router.refresh(); }}
      />
      <PaymentModal
        key={`pay-${props.bookDate}`}
        defaultDate={props.bookDate}
        open={payOpen}
        kind="pay"
        parties={suppliers}
        banks={bankOptions}
        salesmen={[]}
        pending={props.purchases.filter((r) => s(r.status) !== "cancelled" && n(r.pending ?? n(r.grand_total) - n(r.paid_amount)) > 0)}
        presetParty={presetParty}
        onClose={() => setPayOpen(false)}
        onSaved={() => { setPayOpen(false); toast("Supplier payment recorded."); router.refresh(); }}
      />
      <ExpenseModal
        key={`expense-${props.bookDate}`}
        defaultDate={props.bookDate}
        open={expenseOpen}
        heads={props.expenseHeads}
        banks={bankOptions}
        onClose={() => setExpenseOpen(false)}
        onSaved={() => { setExpenseOpen(false); toast("Expense saved."); router.refresh(); }}
      />
      <TransferModal
        key={`transfer-${props.bookDate}`}
        defaultDate={props.bookDate}
        open={transferOpen}
        banks={bankOptions}
        onClose={() => setTransferOpen(false)}
        onSaved={() => { setTransferOpen(false); toast("Transfer posted."); router.refresh(); }}
      />
      {editBookTarget && (
        <EditEntryModal
          key={s(editBookTarget.voucher_id)}
          target={editBookTarget}
          onClose={() => setEditBookTarget(null)}
          onSaved={() => { setEditBookTarget(null); toast("Entry edited — balances updated."); router.refresh(); }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleteBookTarget)}
        title="Delete Entry"
        message={`Delete entry ${s(deleteBookTarget?.voucher_number ?? deleteBookTarget?.number)} of Rs ${fmtMoney(Math.max(n(deleteBookTarget?.debit), n(deleteBookTarget?.credit), n(deleteBookTarget?.amount)))}? A reversing voucher will be posted and balances restored.`}
        confirmLabel="Delete Entry"
        requireReason
        reason={deleteBookReason}
        onReasonChange={setDeleteBookReason}
        busy={busy}
        onCancel={() => { setDeleteBookTarget(null); setDeleteBookReason(""); }}
        onConfirm={async () => {
          if (!deleteBookTarget || busy) return;
          setBusy(true);
          const res = (await deleteCashEntryAction(s(deleteBookTarget.voucher_id), deleteBookReason.trim())) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Entry deleted — effects reversed."); setDeleteBookTarget(null); setDeleteBookReason(""); router.refresh(); }
          else setError(errText(res, "Could not delete the entry."));
        }}
      />
    </>
  );

  const bookPattern = (allowCash: boolean) => (
    <BookPattern
      tab={tab}
      from={props.from}
      to={props.to}
      bookDate={props.bookDate}
      bookAccount={props.bookAccount}
      lines={props.bookLines}
      opening={props.bookOpening}
      closing={props.bookClosing}
      banks={props.banks}
      allowCash={allowCash}
      entryActions={entryActions}
    />
  );

  if (tab === "banks") {
    const cols: Column<Rec>[] = [
      { key: "bank", label: "Bank", value: (r) => s(r.bank_name), render: (r) => <Link href={`/cash-bank?tab=banks&bank=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.bank_name)}</Link> },
      { key: "branch", label: "Branch", value: (r) => s(r.branch) },
      { key: "title", label: "Account Title", value: (r) => s(r.account_title) },
      { key: "no", label: "Account No.", value: (r) => s(r.account_no) },
      { key: "balance", label: "Balance", numeric: true, value: (r) => n(r.balance), render: (r) => fmtMoney(r.balance as number) },
      { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
      { key: "actions", label: "Actions", sortable: false, render: (r) => <span className="row-actions"><Link className="btn btn-small" href={`/cash-bank?tab=banks&bank=${s(r.id)}&from=${props.from}&to=${props.to}`}>Bank Book</Link><Link className="btn btn-small" href={`/cash-bank?tab=reconciliation&bank=${s(r.id)}`}>Reconcile</Link>{props.canAdd && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditBankTarget(r)}>Edit</button>}{props.canCancel && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setDeleteBankTarget(r)}>Delete</button>}</span> },
    ];
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          {quickBar}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Bank Accounts</h2>
            <div className="spacer">{props.canAdd && <button type="button" className="btn btn-primary" onClick={() => setBankOpen(true)}>+ Add Bank Account</button>}</div>
          </div>
          <DataTable rows={props.banks} columns={cols} exportName="bank-accounts" canExport={props.canExport} emptyText="No bank accounts yet." />
        </div>
        <div className="card">
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Bank Book — {bankName(props.bookAccount === "cash" ? props.bankId : props.bookAccount)}</h2>
            <div className="spacer"><PrintButton label="Print Bank Book" /></div>
          </div>
          {quickBar}
          {bookPattern(false)}
        </div>
        <BankModal open={bankOpen} onClose={() => setBankOpen(false)} onSaved={() => { setBankOpen(false); toast("Bank account saved."); router.refresh(); }} />
        {editBankTarget && (
          <BankModal
            key={s(editBankTarget.id)}
            open
            initial={editBankTarget}
            onClose={() => setEditBankTarget(null)}
            onSaved={() => { setEditBankTarget(null); toast("Bank account edited."); router.refresh(); }}
          />
        )}
        <ConfirmDialog
          open={Boolean(deleteBankTarget)}
          title="Delete Bank Account"
          message={`Delete bank account ${s(deleteBankTarget?.bank_name)} — ${s(deleteBankTarget?.account_title)} (${s(deleteBankTarget?.account_no)})? Blocked if any entries use it.`}
          confirmLabel="Delete Bank Account"
          busy={busy}
          onCancel={() => setDeleteBankTarget(null)}
          onConfirm={async () => {
            if (!deleteBankTarget || busy) return;
            setBusy(true);
            const res = (await deleteMasterAction("bank_accounts", s(deleteBankTarget.id))) as unknown as ActionResult;
            setBusy(false);
            if (res.ok) { toast("Bank account deleted."); setDeleteBankTarget(null); router.refresh(); }
            else setError(errText(res, "Could not delete the bank account."));
          }}
        />
        {modals}
      </div>
    );
  }

  if (tab === "receipts" || tab === "payments") {
    const isReceipts = tab === "receipts";
    const rows = props.vouchers.filter((v) =>
      isReceipts ? ["cash_receipt", "bank_receipt"].includes(s(v.type)) : ["cash_payment", "bank_payment"].includes(s(v.type)),
    );
    const cols: Column<Rec>[] = [
      { key: "number", label: "Voucher", value: (r) => s(r.number), render: (r) => <Link href={`/ledger?tab=vouchers&view=${s(r.id)}`}>{s(r.number)}</Link> },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "type", label: "Mode", value: (r) => (s(r.type).startsWith("cash") ? "Cash" : "Bank") },
      { key: "party", label: isReceipts ? "Received From" : "Paid To", value: (r) => partyName(r.party_id) !== "—" ? partyName(r.party_id) : s(r.party_name ?? r.narration) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount ?? r.total_debit), render: (r) => fmtMoney(n(r.amount ?? r.total_debit)) },
      { key: "source", label: "Source", value: (r) => s(r.source_type) || "—" },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
      { key: "actions", label: "Actions", sortable: false, render: (r) => entryActions(r) },
    ];
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          {quickBar}
          <h2>{isReceipts ? "Receipts (CRV / BRV)" : "Payments (CPV / BPV)"}</h2>
          <DataTable rows={rows} columns={cols} exportName={isReceipts ? "receipts" : "payments"} canExport={props.canExport} emptyText={isReceipts ? "No receipts in this period." : "No payments in this period."} />
        </div>
        {modals}
      </div>
    );
  }

  if (tab === "expenses") {
    const cols: Column<Rec>[] = [
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "head", label: "Expense Head", value: (r) => headName(r.head_account_id) !== s(r.head_account_id) ? headName(r.head_account_id) : s(r.head_name ?? r.head_account_id) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
      { key: "mode", label: "Mode", value: (r) => s(r.mode), render: (r) => <span>{s(r.mode) === "bank" ? `Bank — ${bankName(r.bank_account_id)}` : "Cash"}</span> },
      { key: "remarks", label: "Remarks", value: (r) => s(r.remarks) },
      { key: "attachment", label: "Attachment", value: (r) => s(r.attachment_name) },
      {
        key: "actions", label: "Actions", sortable: false,
        render: (r) => s(r.status) === "cancelled" ? <StatusBadge status="cancelled" /> : (
          <span className="row-actions">
            {props.canAdd && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditExpenseTarget(r)}>Edit</button>}
            {props.canCancel && <button type="button" className="btn btn-small" disabled={busy} onClick={() => { setDeleteExpenseReason(""); setDeleteExpenseTarget(r); }}>Delete</button>}
          </span>
        ),
      },
    ];
    const total = props.expenses.reduce((a, r) => a + n(r.amount), 0);
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          {quickBar}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Expenses</h2>
            <div className="spacer"><PrintButton label="Print Expenses" /></div>
          </div>
          <p className="note">Expense heads are managed in Settings → Expense Heads. Total this period: <b>Rs {fmtMoney(total)}</b></p>
          <DataTable rows={props.expenses} columns={cols} exportName="expenses" canExport={props.canExport} emptyText="No expenses in this period." />
        </div>
        {editExpenseTarget && (
          <ExpenseModal
            key={s(editExpenseTarget.id)}
            open
            initial={editExpenseTarget}
            heads={props.expenseHeads}
            banks={bankOptions}
            onClose={() => setEditExpenseTarget(null)}
            onSaved={() => { setEditExpenseTarget(null); toast("Expense edited — balances updated."); router.refresh(); }}
          />
        )}
        <ConfirmDialog
          open={Boolean(deleteExpenseTarget)}
          title="Delete Expense"
          message={`Delete this expense of Rs ${fmtMoney(deleteExpenseTarget?.amount as number)}? Its voucher will be reversed and balances restored.`}
          confirmLabel="Delete Expense"
          requireReason
          reason={deleteExpenseReason}
          onReasonChange={setDeleteExpenseReason}
          busy={busy}
          onCancel={() => { setDeleteExpenseTarget(null); setDeleteExpenseReason(""); }}
          onConfirm={async () => {
            if (!deleteExpenseTarget || busy) return;
            setBusy(true);
            const res = (s(deleteExpenseTarget.voucher_id)
              ? await deleteCashEntryAction(s(deleteExpenseTarget.voucher_id), deleteExpenseReason.trim())
              : await cancelExpenseAction(s(deleteExpenseTarget.id), deleteExpenseReason.trim())) as unknown as ActionResult;
            setBusy(false);
            if (res.ok) { toast("Expense deleted — effects reversed."); setDeleteExpenseTarget(null); setDeleteExpenseReason(""); router.refresh(); }
            else setError(errText(res, "Could not delete the expense."));
          }}
        />
        {modals}
      </div>
    );
  }

  if (tab === "transfers") {
    const rows = props.vouchers.filter((v) => s(v.type) === "contra");
    const cols: Column<Rec>[] = [
      { key: "number", label: "Voucher", value: (r) => s(r.number), render: (r) => <Link href={`/ledger?tab=vouchers&view=${s(r.id)}`}>{s(r.number)}</Link> },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "narration", label: "Narration", value: (r) => s(r.narration) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount ?? r.total_debit), render: (r) => fmtMoney(n(r.amount ?? r.total_debit)) },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
      { key: "actions", label: "Actions", sortable: false, render: (r) => entryActions(r) },
    ];
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          {quickBar}
          <h2>Transfers (Cash ⇄ Bank)</h2>
          <DataTable rows={rows} columns={cols} exportName="transfers" canExport={props.canExport} emptyText="No transfers in this period." />
        </div>
        {modals}
      </div>
    );
  }

  if (tab === "reconciliation") {
    const cols: Column<Rec>[] = [
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "doc", label: "Voucher", value: (r) => s(r.voucher_number ?? r.number ?? r.doc_number), render: (r) => <span>{s(r.voucher_number ?? r.number ?? r.doc_number)}<div className="muted">{s(r.narration)}</div></span> },
      { key: "party", label: "Party", value: (r) => partyName(r.party_id) },
      { key: "debit", label: "In", numeric: true, value: (r) => n(r.debit), render: (r) => (n(r.debit) ? fmtMoney(r.debit as number) : "—") },
      { key: "credit", label: "Out", numeric: true, value: (r) => n(r.credit), render: (r) => (n(r.credit) ? fmtMoney(r.credit as number) : "—") },
      {
        key: "cleared", label: "Cleared", sortable: false,
        render: (r) => (
          <input
            type="checkbox"
            checked={Boolean(r.cleared)}
            aria-label="Mark cleared"
            disabled={busy}
            onChange={async (e) => {
              if (busy) return;
              setBusy(true);
              const res = (await markClearedAction(s(r.id ?? r.line_id), e.target.checked)) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) router.refresh();
              else setError(errText(res, "Could not update reconciliation."));
            }}
          />
        ),
      },
      { key: "actions", label: "Actions", sortable: false, render: (r) => entryActions(r) },
    ];
    const clearedIn = props.bankBook.filter((r) => r.cleared).reduce((a, r) => a + n(r.debit), 0);
    const clearedOut = props.bankBook.filter((r) => r.cleared).reduce((a, r) => a + n(r.credit), 0);
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          <h2>Bank Reconciliation</h2>
          <div className="filter-bar">
            <FormField label="Bank Account">
              <NavSelect value={props.bankId} onNavigate={(v) => router.push(`/cash-bank?tab=reconciliation&bank=${v}&from=${props.from}&to=${props.to}`)}>
                {props.banks.map((b) => <option key={s(b.id)} value={s(b.id)}>{s(b.bank_name)} — {s(b.account_title)}</option>)}
              </NavSelect>
            </FormField>
          </div>
          <div className="stat-grid">
            <StatCard label="Cleared In" value={`Rs ${fmtMoney(clearedIn)}`} tone="green" />
            <StatCard label="Cleared Out" value={`Rs ${fmtMoney(clearedOut)}`} tone="red" />
            <StatCard label="Cleared Balance (period)" value={`Rs ${fmtMoney(clearedIn - clearedOut)}`} />
          </div>
          <p className="note">Tick entries that appear on the bank statement.</p>
          <DataTable rows={props.bankBook} columns={cols} exportName="bank-reconciliation" canExport={props.canExport} emptyText="No bank entries in this period." />
        </div>
        {modals}
      </div>
    );
  }

  if (tab === "dayclosing") {
    const dc = props.dayClosing ?? {};
    const systemCash = n(dc.system_cash ?? dc.system_balance ?? dc.cash_balance ?? props.cashClosing ?? 0);
    const countedSaved = dc.counted_cash !== undefined ? n(dc.counted_cash) : dc.counted !== undefined ? n(dc.counted) : null;
    const locked = Boolean(dc.recorded ?? dc.locked ?? dc.closed);
    return (
      <div className="card">
        {banners}
        <h2>Day-End Cash Closing</h2>
        <form method="get" className="filter-bar">
          <input type="hidden" name="tab" value="dayclosing" />
          <FormField label="Date"><input type="date" name="date" defaultValue={props.closeDate} /></FormField>
          <button type="submit" className="btn btn-small btn-primary">Show</button>
        </form>
        <div className="stat-grid">
          <StatCard label={`System Cash — ${fmtDate(props.closeDate)}`} value={`Rs ${fmtMoney(systemCash)}`} />
          <StatCard label="Counted Cash" value={countedSaved === null ? "Not counted" : `Rs ${fmtMoney(countedSaved)}`} tone={countedSaved === null ? "amber" : "green"} />
          <StatCard label="Difference" value={countedSaved === null ? "—" : `Rs ${fmtMoney(countedSaved - systemCash)}`} tone={countedSaved !== null && countedSaved !== systemCash ? "red" : "green"} />
          <StatCard label="Status" value={locked ? "Locked" : "Open"} />
        </div>
        <DayClosingSection
          date={props.closeDate}
          locked={locked}
          isAdmin={props.isAdmin}
          canDelete={props.canCancel}
          systemCash={systemCash}
          countedSaved={countedSaved}
          onSaved={() => { toast("Day closing saved."); router.refresh(); }}
          onDeleted={() => { toast("Day closing deleted — day reopened."); router.refresh(); }}
        />
        {modals}
      </div>
    );
  }

  /* Cash book (default) — month tabs + date strip + Receipts/Payments blocks */
  return (
    <div>
      <div className="card">
        {banners}
        {quickBar}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>{props.bookAccount === "cash" ? "Cash Book" : "Bank Book"}</h2>
          <div className="spacer"><PrintButton label="Print Book" /></div>
        </div>
        {bookPattern(true)}
      </div>
      {modals}
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* Cash/Bank Book pattern (client's desktop software layout):          */
/* month tabs on top, Receipts block, Payments block, date strip 1-31  */
/* along the bottom. Selecting a month/date shows that day's entries.  */
/* ------------------------------------------------------------------ */
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

function BookPattern(props: {
  tab: string;
  from: string;
  to: string;
  bookDate: string;
  bookAccount: string;
  lines: Rec[];
  opening: number;
  closing: number;
  banks: Rec[];
  allowCash: boolean;
  entryActions: (row: Rec) => ReactNode;
}) {
  const router = useRouter();
  // Optimistic month/date: highlight the clicked month/date immediately
  // while the server loads that day — otherwise the old date stays lit
  // for seconds and the user clicks again, landing back on the old day.
  const [pendingDate, setPendingDate] = useState<string | null>(null);
  const [prevBookDate, setPrevBookDate] = useState(props.bookDate);
  if (props.bookDate !== prevBookDate) {
    setPrevBookDate(props.bookDate);
    setPendingDate(null);
  }
  const shownDate = pendingDate ?? props.bookDate;
  const [year, month, day] = shownDate.split("-").map(Number);
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const isBank = props.bookAccount !== "cash";
  const receipts = props.lines.filter((r) => n(r.debit) > 0);
  const payments = props.lines.filter((r) => n(r.credit) > 0);
  const totalReceipts = round2(receipts.reduce((a, r) => a + n(r.debit), 0));
  const totalPayments = round2(payments.reduce((a, r) => a + n(r.credit), 0));

  const go = (date: string, account = props.bookAccount) => {
    setPendingDate(date);
    const q = new URLSearchParams({ tab: props.tab, from: props.from, to: props.to, bookDate: date, bookAccount: account });
    if (account !== "cash") q.set("bank", account);
    router.push(`/cash-bank?${q.toString()}`);
  };
  const dateFor = (y: number, m: number, d: number) => {
    const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const dd = Math.min(d, dim);
    return `${y}-${String(m).padStart(2, "0")}-${String(dd).padStart(2, "0")}`;
  };
  const asOf = new Date(Date.UTC(year, month - 1, day)).toLocaleDateString("en-GB", {
    weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });

  const block = (title: string, rows: Rec[], amountKey: "debit" | "credit", total: number) => (
    <div className="book-block">
      <div className="book-block-title">{title}</div>
      <div className="table-scroll book-scroll">
        <table className="data-table book-table">
          <thead>
            <tr>
              <th>Voucher #</th>
              <th>Account ID</th>
              <th>Name / Title of Account</th>
              <th>Narration</th>
              <th className="num">Amount</th>
              {isBank && <th>Cheque No.</th>}
              {isBank && <th>Cheque Date</th>}
              <th>Reference No.</th>
              <th className="no-print">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr><td colSpan={isBank ? 9 : 7} className="muted">No {title.toLowerCase()} on this date.</td></tr>
            )}
            {rows.map((r) => (
              <tr key={s(r.id)}>
                <td><Link href={`/ledger?tab=vouchers&view=${s(r.voucher_id)}`}>{s(r.voucher_number)}</Link></td>
                <td>{s(r.contra_code) || "—"}</td>
                <td>{s(r.party_name) || s(r.contra_name) || "—"}</td>
                <td>{s(r.narration) || "—"}</td>
                <td className="num">{fmtMoney(n(r[amountKey]))}</td>
                {isBank && <td>{s(r.cheque_no) || "—"}</td>}
                {isBank && <td>{r.cheque_date ? fmtDate(s(r.cheque_date)) : "—"}</td>}
                <td>{s(r.reference_no) || "—"}</td>
                <td className="no-print">
                  <span className="row-actions">
                    <Link className="btn btn-small" href={`/ledger?tab=vouchers&view=${s(r.voucher_id)}`}>View</Link>
                    {props.entryActions(r)}
                  </span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="book-block-foot">
        <span>Row {rows.length ? 1 : 0} of {rows.length}</span>
        <span>Previous Balance: <b>{fmtMoney(props.opening)}</b></span>
        <span>Total {title}: <b>{fmtMoney(total)}</b></span>
      </div>
    </div>
  );

  return (
    <div className="book-pattern">
      <div className="book-months no-print" role="tablist" aria-label="Month">
        <button type="button" className="book-year-btn" aria-label="Previous year" onClick={() => go(dateFor(year - 1, month, day))}>‹ {year - 1}</button>
        {MONTHS.map((name, i) => (
          <button
            key={name}
            type="button"
            role="tab"
            aria-selected={month === i + 1}
            className={`book-month${month === i + 1 ? " active" : ""}`}
            onClick={() => go(dateFor(year, i + 1, day))}
          >
            {name}
          </button>
        ))}
        <button type="button" className="book-year-btn" aria-label="Next year" onClick={() => go(dateFor(year + 1, month, day))}>{year + 1} ›</button>
      </div>

      <div className="book-head">
        <label className="book-account">
          <span>{isBank ? "Bank A/C:" : "Cash A/C:"}</span>
          <NavSelect value={props.bookAccount} ariaLabel="Book account" onNavigate={(v) => go(props.bookDate, v)}>
            {props.allowCash && <option value="cash">CASH — Cash in Hand</option>}
            {props.banks.map((b) => (
              <option key={s(b.id)} value={s(b.id)}>
                {s(b.account_no)} — {s(b.bank_name)} ({s(b.account_title)})
              </option>
            ))}
          </NavSelect>
        </label>
        <div className="book-balances">
          <span>Opening: <b>{fmtMoney(props.opening)}</b></span>
          <span>Closing: <b>{fmtMoney(props.closing)}</b></span>
        </div>
      </div>

      {block("Receipts", receipts, "debit", totalReceipts)}
      {block("Payments", payments, "credit", totalPayments)}

      <div className="book-dates no-print" role="tablist" aria-label="Date">
        {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((d) => (
          <button
            key={d}
            type="button"
            role="tab"
            aria-selected={day === d}
            className={`book-date${day === d ? " active" : ""}`}
            onClick={() => go(dateFor(year, month, d))}
          >
            {d}
          </button>
        ))}
      </div>
      <div className="book-asof">{isBank ? "Bank Book" : "Cash Book"} As Of — {asOf}</div>
    </div>
  );
}

function PaymentModal({
  open, kind, parties, banks, salesmen, pending, presetParty, onClose, onSaved, defaultDate,
}: {
  open: boolean;
  defaultDate?: string;
  kind: "receive" | "pay";
  parties: PartyOption[];
  banks: BankOption[];
  salesmen: Rec[];
  pending: Rec[];
  presetParty: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const isReceive = kind === "receive";
  const [date, setDate] = useState(defaultDate ?? todayISO());
  const [partyId, setPartyId] = useState(presetParty);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"cash" | "bank" | "cheque">("cash");
  const [bankId, setBankId] = useState("");
  const [salesmanId, setSalesmanId] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [cheque, setCheque] = useState({ cheque_no: "", bank: "", branch: "", cheque_date: todayISO(), due_date: todayISO() });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const [prevOpen, setPrevOpen] = useState(open);
  if (open !== prevOpen) {
    setPrevOpen(open);
    if (open && presetParty) setPartyId(presetParty);
  }

  const partyPending = useMemo(
    () => pending.filter((r) => s(r.party_id) === partyId).sort((a, b) => s(a.date).localeCompare(s(b.date))),
    [pending, partyId],
  );
  const pendingOf = (r: Rec) => n(r.pending ?? r.pending_amount ?? n(r.grand_total) - n(r.paid_amount));
  const totalPending = partyPending.reduce((a, r) => a + pendingOf(r), 0);
  const allocated = round2(Object.values(alloc).reduce((a, v) => a + (Number(v) || 0), 0));
  const amt = Number(amount) || 0;
  const advance = round2(amt - allocated);

  const autoAllocate = () => {
    let rest = amt;
    const next: Record<string, string> = {};
    for (const r of partyPending) {
      if (rest <= 0) break;
      const take = Math.min(rest, pendingOf(r));
      if (take > 0) next[s(r.id)] = String(round2(take));
      rest = round2(rest - take);
    }
    setAlloc(next);
  };

  const [confirmDupCheque, setConfirmDupCheque] = useState(false);

  const submit = async (confirmDuplicateCheque = false) => {
    setError(null);
    if (!partyId) { setError(isReceive ? "Select a customer." : "Select a supplier."); return; }
    if (!(amt > 0)) { setError("Enter an amount."); return; }
    if (mode === "bank" && !bankId) { setError("Select the bank account."); return; }
    if (mode === "cheque" && (!cheque.cheque_no.trim() || !cheque.bank.trim())) { setError("Cheque number and bank are required."); return; }
    const allocations = Object.entries(alloc)
      .filter(([, v]) => Number(v) > 0)
      .map(([invoice_id, v]) => ({ invoice_id, amount: Number(v) }));
    setBusy(true);
    let res: ActionResult;
    if (mode === "cheque") {
      // Cheque receipts/payments post through the cheque register.
      res = (await createChequeAction({
        direction: isReceive ? "received" : "issued",
        cheque_no: cheque.cheque_no.trim(),
        bank: cheque.bank.trim(),
        branch: cheque.branch.trim() || null,
        amount: amt,
        cheque_date: cheque.cheque_date,
        entry_date: date,
        due_date: cheque.due_date,
        party_id: partyId,
        allocations: allocations.length ? allocations : undefined,
        confirm_duplicate: confirmDuplicateCheque || undefined,
      })) as unknown as ActionResult;
    } else {
      const input: Record<string, unknown> = {
        date,
        party_id: partyId,
        amount: amt,
        mode,
        bank_account_id: mode === "bank" ? bankId : null,
        allocations: allocations.length ? allocations : undefined,
        as_advance: advance > 0 ? true : undefined,
        salesman_id: isReceive ? salesmanId || null : undefined,
      };
      res = (isReceive ? await receivePaymentAction(input as never) : await paySupplierAction(input as never)) as unknown as ActionResult;
    }
    setBusy(false);
    if (res.ok) onSaved();
    else if (res.code === "duplicate_cheque") setConfirmDupCheque(true);
    else setError(errText(res, "Could not save the payment."));
  };

  return (
    <Modal open={open} onClose={onClose} title={isReceive ? "Receive Payment" : "Pay Supplier"} size="wide">
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label={isReceive ? "Customer" : "Supplier"} required>
          <PartyPicker parties={parties} value={partyId} onChange={(id) => { setPartyId(id); setAlloc({}); }} />
        </FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
        <FormField label="Mode" required>
          <select value={mode} onChange={(e) => setMode(e.target.value as "cash" | "bank" | "cheque")}>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
            <option value="cheque">Cheque</option>
          </select>
        </FormField>
        {mode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={banks} value={bankId} onChange={setBankId} /></FormField>}
        {isReceive && salesmen.length > 0 && (
          <FormField label="Collected By (Salesman)">
            <select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
              <option value="">—</option>
              {salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
            </select>
          </FormField>
        )}
      </div>
      {mode === "cheque" && (
        <div className="form-grid-3">
          <FormField label="Cheque No." required><input value={cheque.cheque_no} onChange={(e) => setCheque({ ...cheque, cheque_no: e.target.value })} /></FormField>
          <FormField label="Bank" required><input value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></FormField>
          <FormField label="Branch"><input value={cheque.branch} onChange={(e) => setCheque({ ...cheque, branch: e.target.value })} /></FormField>
          <FormField label="Cheque Date"><input type="date" value={cheque.cheque_date} onChange={(e) => setCheque({ ...cheque, cheque_date: e.target.value })} /></FormField>
          <FormField label="Due Date"><input type="date" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></FormField>
        </div>
      )}

      <h3>Allocate to Invoices</h3>
      {partyId && partyPending.length === 0 && <p className="note">No pending invoices for this party — the full amount will be saved as advance.</p>}
      {partyPending.length > 0 && (
        <>
          <div className="toolbar">
            <span className="note">Total pending: Rs {fmtMoney(totalPending)}</span>
            <div className="spacer"><button type="button" className="btn btn-small" onClick={autoAllocate}>Auto-allocate (oldest first)</button></div>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Invoice</th><th>Date</th><th className="num">Pending</th><th>Allocate (Rs)</th></tr></thead>
              <tbody>
                {partyPending.map((r) => (
                  <tr key={s(r.id)}>
                    <td>{s(r.number)}</td>
                    <td>{fmtDate(s(r.date))}</td>
                    <td className="num">{fmtMoney(pendingOf(r))}</td>
                    <td>
                      <input
                        className="inp" type="number" min="0" max={pendingOf(r)} step="0.01" style={{ maxWidth: 130 }}
                        value={alloc[s(r.id)] ?? ""} onChange={(e) => setAlloc({ ...alloc, [s(r.id)]: e.target.value })}
                        aria-label={`Allocate to ${s(r.number)}`}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
      <div className="totals-box" style={{ marginTop: 10 }}>
        <div className="t-row"><span>Amount</span><span>{fmtMoney(amt)}</span></div>
        <div className="t-row"><span>Allocated</span><span>{fmtMoney(allocated)}</span></div>
        <div className="t-row grand"><span>Advance remainder</span><span className={advance < 0 ? "neg" : ""}>{fmtMoney(advance)}</span></div>
      </div>
      {advance < 0 && <div className="error">Allocated amount is more than the payment amount.</div>}
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || advance < 0} onClick={() => submit()}>{busy ? "Saving…" : isReceive ? "Save Receipt" : "Save Payment"}</button>
      </div>
      <ConfirmDialog
        open={confirmDupCheque}
        title="Possible Duplicate Cheque"
        message="A cheque with this number and bank already exists for this party. Save it anyway?"
        confirmLabel="Save Anyway"
        danger={false}
        busy={busy}
        onCancel={() => setConfirmDupCheque(false)}
        onConfirm={() => { setConfirmDupCheque(false); submit(true); }}
      />
    </Modal>
  );
}

function ExpenseModal({
  open, heads, banks, onClose, onSaved, defaultDate, initial,
}: {
  open: boolean;
  defaultDate?: string;
  initial?: Rec;
  heads: Rec[];
  banks: BankOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(s(initial?.date) || defaultDate || todayISO());
  const [headId, setHeadId] = useState(s(initial?.head_account_id));
  const [amount, setAmount] = useState(initial ? String(n(initial.amount)) : "");
  const [mode, setMode] = useState<"cash" | "bank">(s(initial?.mode) === "bank" ? "bank" : "cash");
  const [bankId, setBankId] = useState(s(initial?.bank_account_id));
  const [remarks, setRemarks] = useState(s(initial?.remarks));
  const [attachment, setAttachment] = useState(s(initial?.attachment_name));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!headId) { setError("Select an expense head."); return; }
    if (!(Number(amount) > 0)) { setError("Enter an amount."); return; }
    if (mode === "bank" && !bankId) { setError("Select the bank account."); return; }
    if (busy) return;
    setBusy(true);
    const input = {
      date,
      head_account_id: headId,
      amount: Number(amount),
      mode,
      bank_account_id: mode === "bank" ? bankId : null,
      remarks: remarks || undefined,
      attachment_name: attachment || null,
    };
    const res = (initial
      ? await editExpenseAction(s(initial.id), input)
      : await addExpenseAction(input)) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not save the expense."));
  };

  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit Expense" : "Add Expense"}>
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Expense Head" required>
          <select value={headId} onChange={(e) => setHeadId(e.target.value)}>
            <option value="">Select head</option>
            {heads.map((h) => <option key={s(h.id ?? h.account_id)} value={s(h.id ?? h.account_id)}>{s(h.code)} — {s(h.name ?? h.account_name)}</option>)}
          </select>
        </FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
        <FormField label="Paid From" required>
          <select value={mode} onChange={(e) => setMode(e.target.value as "cash" | "bank")}>
            <option value="cash">Cash</option>
            <option value="bank">Bank</option>
          </select>
        </FormField>
        {mode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={banks} value={bankId} onChange={setBankId} /></FormField>}
      </div>
      <FormField label="Remarks"><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></FormField>
      <FormField label="Attachment (bill photo/file name)" hint="File name only — keep the paper/photo bill with your records.">
        <input type="file" onChange={(e) => setAttachment(e.target.files?.[0]?.name ?? "")} />
      </FormField>
      {attachment && <p className="note">Attached: {attachment}</p>}
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : initial ? "Save Changes" : "Save Expense"}</button>
      </div>
    </Modal>
  );
}

function TransferModal({
  open, banks, onClose, onSaved, defaultDate,
}: {
  open: boolean;
  defaultDate?: string;
  banks: BankOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(defaultDate ?? todayISO());
  const [fromType, setFromType] = useState<"cash" | "bank">("cash");
  const [fromBank, setFromBank] = useState("");
  const [toType, setToType] = useState<"cash" | "bank">("bank");
  const [toBank, setToBank] = useState("");
  const [amount, setAmount] = useState("");
  const [narration, setNarration] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!(Number(amount) > 0)) { setError("Enter an amount."); return; }
    if (fromType === "bank" && !fromBank) { setError("Select the source bank account."); return; }
    if (toType === "bank" && !toBank) { setError("Select the destination bank account."); return; }
    if (fromType === toType && fromType === "cash") { setError("Source and destination cannot both be cash."); return; }
    if (fromType === "bank" && toType === "bank" && fromBank === toBank) { setError("Select two different bank accounts."); return; }
    setBusy(true);
    const res = (await transferAction({
      date,
      from: fromType === "cash" ? "cash" : fromBank,
      to: toType === "cash" ? "cash" : toBank,
      amount: Number(amount),
      narration: narration || undefined,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not post the transfer."));
  };

  return (
    <Modal open={open} onClose={onClose} title="Transfer Cash / Bank">
      {error && <div className="error">{error}</div>}
      <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
      <div className="form-grid">
        <FormField label="From" required>
          <select value={fromType} onChange={(e) => setFromType(e.target.value as "cash" | "bank")}>
            <option value="cash">Cash in Hand</option>
            <option value="bank">Bank Account</option>
          </select>
        </FormField>
        {fromType === "bank" && <FormField label="From Bank" required><BankAccountPicker banks={banks} value={fromBank} onChange={setFromBank} /></FormField>}
        <FormField label="To" required>
          <select value={toType} onChange={(e) => setToType(e.target.value as "cash" | "bank")}>
            <option value="bank">Bank Account</option>
            <option value="cash">Cash in Hand</option>
          </select>
        </FormField>
        {toType === "bank" && <FormField label="To Bank" required><BankAccountPicker banks={banks} value={toBank} onChange={setToBank} /></FormField>}
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
      </div>
      <FormField label="Narration"><input value={narration} onChange={(e) => setNarration(e.target.value)} placeholder="e.g. Cash deposit" /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Posting…" : "Post Transfer"}</button>
      </div>
    </Modal>
  );
}

function BankModal({ open, onClose, onSaved, initial }: { open: boolean; onClose: () => void; onSaved: () => void; initial?: Rec }) {
  const [form, setForm] = useState({
    bank_name: s(initial?.bank_name), branch: s(initial?.branch),
    account_title: s(initial?.account_title), account_no: s(initial?.account_no),
    opening_balance: "", active: initial ? initial.active !== false : true,
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    const res = (await saveBankAccountAction({
      id: initial ? s(initial.id) : undefined,
      bank_name: form.bank_name.trim(),
      branch: form.branch.trim() || null,
      account_title: form.account_title.trim(),
      account_no: form.account_no.trim(),
      opening_balance: initial ? undefined : Number(form.opening_balance) || 0,
      active: form.active,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not save the bank account."));
  };
  return (
    <Modal open={open} onClose={onClose} title={initial ? "Edit Bank Account" : "Add Bank Account"}>
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Bank Name" required><input value={form.bank_name} onChange={(e) => setForm({ ...form, bank_name: e.target.value })} /></FormField>
        <FormField label="Branch"><input value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} /></FormField>
        <FormField label="Account Title" required><input value={form.account_title} onChange={(e) => setForm({ ...form, account_title: e.target.value })} /></FormField>
        <FormField label="Account No." required><input value={form.account_no} onChange={(e) => setForm({ ...form, account_no: e.target.value })} /></FormField>
        {!initial && <FormField label="Opening Balance (Rs)"><input type="number" min="0" step="0.01" value={form.opening_balance} onChange={(e) => setForm({ ...form, opening_balance: e.target.value })} /></FormField>}
      </div>
      {initial && <label className="check-row"><input type="checkbox" checked={form.active} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active</label>}
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !form.bank_name.trim() || !form.account_title.trim() || !form.account_no.trim()} onClick={submit}>{busy ? "Saving…" : initial ? "Save Changes" : "Save Bank Account"}</button>
      </div>
    </Modal>
  );
}

function EditEntryModal({ target, onClose, onSaved }: { target: Rec; onClose: () => void; onSaved: () => void }) {
  const [date, setDate] = useState(s(target.date) || todayISO());
  const [amount, setAmount] = useState(String(Math.max(n(target.debit), n(target.credit), n(target.amount))));
  const [narration, setNarration] = useState(s(target.narration));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    if (!date) { setError("Select a date."); return; }
    if (!(Number(amount) > 0)) { setError("Enter an amount."); return; }
    setBusy(true); setError(null);
    const res = (await editCashEntryAction(s(target.voucher_id), {
      amount: Number(amount), date, narration: narration.trim() || undefined,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not edit the entry."));
  };
  return (
    <Modal open onClose={onClose} title={`Edit Entry ${s(target.voucher_number ?? target.number)}`}>
      {error && <div className="error">{error}</div>}
      <p className="note">{s(target.party_name) || s(target.contra_name) || s(target.source_type)} — the old entry is reversed and reposted with the new amount/date; allocations are re-applied up to the new amount.</p>
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
      </div>
      <FormField label="Narration"><input value={narration} onChange={(e) => setNarration(e.target.value)} /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save Changes"}</button>
      </div>
    </Modal>
  );
}

function DayClosingSection({ date, locked, isAdmin, canDelete, systemCash, countedSaved, onSaved, onDeleted }: { date: string; locked: boolean; isAdmin: boolean; canDelete: boolean; systemCash: number; countedSaved: number | null; onSaved: () => void; onDeleted: () => void }) {
  const [open, setOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [counted, setCounted] = useState(countedSaved === null ? "" : String(countedSaved));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  if (locked && !isAdmin && !canDelete) return <p className="note">This day is locked. Only Admin can change it.</p>;
  const diff = counted === "" ? null : Number(counted) - systemCash;
  return (
    <div>
      {error && !open && <div className="error">{error}</div>}
      <div className="toolbar" style={{ marginTop: 12 }}>
        {(!locked || isAdmin) && (
          <button type="button" className="btn btn-primary" disabled={busy} onClick={() => { setCounted(countedSaved === null ? "" : String(countedSaved)); setError(null); setOpen(true); }}>
            {locked ? "Edit Day Closing — Re-close Day" : "Close Day — Count Cash"}
          </button>
        )}
        {locked && canDelete && (
          <button type="button" className="btn" disabled={busy} onClick={() => { setError(null); setDeleteOpen(true); }}>Delete Day Closing</button>
        )}
        <span className="note">Count the physical cash, enter it, and the day locks.</span>
      </div>
      <ConfirmDialog
        open={deleteOpen}
        title="Delete Day Closing"
        message={`Delete the day closing for ${fmtDate(date)}? The day reopens; cash entries are not changed.`}
        confirmLabel="Delete Day Closing"
        busy={busy}
        onCancel={() => setDeleteOpen(false)}
        onConfirm={async () => {
          if (busy) return;
          setBusy(true); setError(null);
          const res = (await deleteDayClosingAction(date)) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { setDeleteOpen(false); onDeleted(); }
          else { setDeleteOpen(false); setError(errText(res, "Could not delete the day closing.")); }
        }}
      />
      <Modal open={open} onClose={() => setOpen(false)} title={`Day Closing — ${fmtDate(date)}`}>
        {error && <div className="error">{error}</div>}
        <div className="stat-grid" style={{ marginBottom: 12 }}>
          <StatCard label="System Cash" value={`Rs ${fmtMoney(systemCash)}`} />
          <StatCard label="Difference" value={diff === null ? "—" : `Rs ${fmtMoney(diff)}`} tone={diff !== null && diff !== 0 ? "red" : "green"} />
        </div>
        <FormField label="Counted Cash (Rs)" required hint="Physical cash counted in hand for this date">
          <input type="number" min="0" step="0.01" value={counted} onChange={(e) => setCounted(e.target.value)} />
        </FormField>
        <p className="note">Saving locks the cash book for this date. Any difference stays visible on the Day Closing page.</p>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)} disabled={busy}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={busy || counted === ""}
            onClick={async () => {
              setBusy(true); setError(null);
              const res = (await dayClosingAction({ date, counted: Number(counted) })) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) { setOpen(false); onSaved(); }
              else setError(errText(res, "Could not save day closing."));
            }}
          >
            {busy ? "Saving…" : "Save Day Closing & Lock"}
          </button>
        </div>
      </Modal>
    </div>
  );
}
