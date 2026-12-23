"use client";

import { toast } from "@/components/Toast";
import { NavSelect } from "@/components/NavSelect";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { receivePaymentAction } from "@/app/actions/cashbank";
import { createChequeAction } from "@/app/actions/cheques";
import { addFollowUpAction } from "@/app/actions/parties";
import { deleteFollowUpAction, saveFollowUpAction } from "@/app/actions/editdelete";
import { StatCard, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { BankAccountPicker, PartyPicker, type BankOption, type PartyOption } from "@/components/Pickers";
import PrintButton from "@/components/PrintButton";
import ReminderBox from "@/components/ReminderBox";
import { daysBetween, fmtDate, fmtMoney, round2, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

export default function RecoveryClient(props: {
  tab: string;
  pending: Rec[];
  followups: Rec[];
  history: Rec[];
  parties: Rec[];
  salesmen: Rec[];
  banks: Rec[];
  salesmanId: string;
  partyId: string;
  from: string;
  to: string;
  canAdd: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/recovery");
  const [reminderParty, setReminderParty] = useState<Rec | null>(null);
  const [fuOpen, setFuOpen] = useState(false);
  const [fuParty, setFuParty] = useState("");
  const [recvOpen, setRecvOpen] = useState(Boolean(props.partyId));
  const [recvParty, setRecvParty] = useState(props.partyId);
  const [fuEdit, setFuEdit] = useState<Rec | null>(null);
  const [fuDel, setFuDel] = useState<Rec | null>(null);
  const [fuBusy, setFuBusy] = useState(false);
  const [fuError, setFuError] = useState<string | null>(null);

  const partyName = (id: unknown) => s(props.parties.find((p) => s(p.id) === s(id))?.name) || s(id);
  const salesmanName = (id: unknown) => s(props.salesmen.find((x) => s(x.id) === s(id))?.name) || "—";
  const pendingOf = (r: Rec) => n(r.pending ?? r.pending_amount ?? n(r.grand_total) - n(r.paid_amount));
  const today = todayISO();
  const ageDays = (r: Rec) => (r.age_days !== undefined ? n(r.age_days) : daysBetween(s(r.date), today));
  const bucketOf = (r: Rec) => {
    const b = s(r.bucket);
    const mapped: Record<string, string> = { bucket_0_30: "0-30", bucket_31_60: "31-60", bucket_61_90: "61-90", bucket_90_plus: "90+" };
    if (b) return mapped[b] ?? b;
    const d = ageDays(r);
    return d <= 30 ? "0-30" : d <= 60 ? "31-60" : d <= 90 ? "61-90" : "90+";
  };
  const dueDateOf = (r: Rec) => s(r.due_date) || "";
  const isOverdue = (r: Rec) => {
    if (r.overdue !== undefined) return Boolean(r.overdue);
    const due = dueDateOf(r);
    return due ? due < today : ageDays(r) > 30;
  };

  const customers: PartyOption[] = props.parties
    .filter((p) => ["customer", "dealer", "both"].includes(s(p.type)))
    .map((p) => ({ id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type), balance: n(p.balance), salesman_id: s(p.salesman_id) || null }));
  const bankOptions: BankOption[] = props.banks.map((b) => ({ id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no) }));

  const totals = useMemo(() => {
    const t = { total: 0, b0: 0, b1: 0, b2: 0, b3: 0, overdue: 0 };
    for (const r of props.pending) {
      const p = pendingOf(r);
      t.total += p;
      const b = bucketOf(r);
      if (b === "0-30") t.b0 += p;
      else if (b === "31-60") t.b1 += p;
      else if (b === "61-90") t.b2 += p;
      else t.b3 += p;
      if (isOverdue(r)) t.overdue += p;
    }
    return t;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.pending]);

  const reminderModal = reminderParty ? (
    <Modal open onClose={() => setReminderParty(null)} title={`Reminder — ${partyName(reminderParty.party_id ?? reminderParty.id)}`}>
      <ReminderBox
        partyName={partyName(reminderParty.party_id ?? reminderParty.id)}
        balance={props.pending.filter((r) => s(r.party_id) === s(reminderParty.party_id ?? reminderParty.id)).reduce((a, r) => a + pendingOf(r), 0)}
        invoices={props.pending.filter((r) => s(r.party_id) === s(reminderParty.party_id ?? reminderParty.id))}
      />
      <div className="modal-foot">
        <button type="button" className="btn btn-primary" onClick={() => setReminderParty(null)}>Close</button>
      </div>
    </Modal>
  ) : null;

  const followUpModal = (
    <>
      <FollowUpModal
        key={fuEdit ? `edit-${s(fuEdit.id)}` : `new-${fuParty}`}
        open={fuOpen}
        parties={customers}
        presetParty={fuParty}
        editing={fuEdit}
        onClose={() => { setFuOpen(false); setFuEdit(null); }}
        onSaved={() => { setFuOpen(false); toast(fuEdit ? "Follow-up updated." : "Follow-up added."); setFuEdit(null); router.refresh(); }}
      />
      <ConfirmDialog
        open={Boolean(fuDel)}
        title="Delete Follow-up"
        message={`Delete the follow-up for ${partyName(fuDel?.party_id)} dated ${fmtDate(s(fuDel?.date))}?`}
        confirmLabel="Delete"
        busy={fuBusy}
        onCancel={() => setFuDel(null)}
        onConfirm={async () => {
          if (!fuDel || fuBusy) return;
          setFuBusy(true); setFuError(null);
          const res = (await deleteFollowUpAction(s(fuDel.id))) as unknown as ActionResult;
          setFuBusy(false);
          if (res.ok) { toast("Follow-up deleted."); setFuDel(null); router.refresh(); }
          else { setFuDel(null); setFuError(errText(res, "Could not delete the follow-up.")); }
        }}
      />
    </>
  );

  if (tab === "receive") {
    return (
      <div className="card">
        <h2>Receive Payment</h2>
        <p className="note">Payments allocate oldest-invoice-first unless you allocate manually. Amount above pending is saved as advance. Cheque payments stay pending until the cheque clears.</p>
        <div className="stat-grid" style={{ marginTop: 12 }}>
          <StatCard label="Total Receivable" value={`Rs ${fmtMoney(totals.total)}`} tone="amber" />
          <StatCard label="Overdue" value={`Rs ${fmtMoney(totals.overdue)}`} tone="red" />
          <StatCard label="Pending Invoices" value={String(props.pending.length)} tone="blue" />
        </div>
        <div className="toolbar">
          <button type="button" className="btn btn-primary" disabled={!props.canAdd} onClick={() => { setRecvParty(""); setRecvOpen(true); }}>
            + Receive Payment
          </button>
          <Link className="btn" href="/cash-bank?tab=receipts">View Receipts</Link>
        </div>
        <Modal open={recvOpen} onClose={() => setRecvOpen(false)} title="Receive Payment" size="wide">
          <ReceiveForm
            key={recvParty || "new"}
            parties={customers}
            banks={bankOptions}
            salesmen={props.salesmen}
            pending={props.pending}
            presetParty={recvParty}
            canAdd={props.canAdd}
            onClose={() => setRecvOpen(false)}
            onSaved={() => { setRecvOpen(false); toast("Payment received."); router.refresh(); }}
          />
        </Modal>
        {reminderModal}
        {followUpModal}
      </div>
    );
  }

  if (tab === "followups") {
    const todayList = props.followups.filter((f) => {
      const next = s(f.next_followup_date);
      const promise = s(f.promise_date);
      return (next && next <= today) || (promise && promise <= today) || s(f.date) === today;
    });
    const cols: Column<Rec>[] = [
      { key: "party", label: "Customer", value: (r) => partyName(r.party_id), render: (r) => <Link href={`/parties/${s(r.party_id)}?tab=recovery`}>{partyName(r.party_id)}</Link> },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
      { key: "promise", label: "Promise Date", value: (r) => s(r.promise_date), render: (r) => fmtDate(s(r.promise_date)) },
      { key: "next", label: "Next Follow-up", value: (r) => s(r.next_followup_date), render: (r) => fmtDate(s(r.next_followup_date)) },
      { key: "remarks", label: "Remarks", value: (r) => s(r.remarks) },
      {
        key: "actions", label: "Actions", sortable: false,
        render: (r) => (
          <span className="row-actions">
            {props.canAdd && <button type="button" className="btn btn-small" disabled={fuBusy} onClick={() => { setFuEdit(r); setFuParty(s(r.party_id)); setFuOpen(true); }}>Edit</button>}
            {props.canAdd && <button type="button" className="btn btn-small btn-danger" disabled={fuBusy} onClick={() => setFuDel(r)}>Delete</button>}
            <button type="button" className="btn btn-small" onClick={() => { setFuEdit(null); setFuParty(s(r.party_id)); setFuOpen(true); }}>Add Follow-up</button>
            <button type="button" className="btn btn-small" onClick={() => setReminderParty(r)}>Reminder</button>
            <Link className="btn btn-small" href={`/recovery?tab=receive&party=${s(r.party_id)}`}>Receive</Link>
          </span>
        ),
      },
    ];
    return (
      <div>
        {fuError && <div className="error">{fuError}</div>}
        <div className="card">
            <div className="toolbar">
            <h2 style={{ margin: 0 }}>Who to Call / Visit Today</h2>
            <div className="spacer">{props.canAdd && <button type="button" className="btn btn-primary" disabled={fuBusy} onClick={() => { setFuEdit(null); setFuParty(""); setFuOpen(true); }}>+ Add Follow-up</button>}</div>
          </div>
          <DataTable rows={todayList} columns={cols} exportName="followups-today" canExport={props.canExport} emptyText="No follow-ups due today." />
        </div>
        <div className="card">
          <h2>All Follow-ups</h2>
          <DataTable rows={props.followups} columns={cols} exportName="followups" canExport={props.canExport} emptyText="No follow-ups yet." />
        </div>
        {reminderModal}
        {followUpModal}
      </div>
    );
  }

  if (tab === "history") {
    const cols: Column<Rec>[] = [
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "voucher", label: "Voucher", value: (r) => s(r.voucher_number ?? r.number), render: (r) => <Link href={`/ledger?tab=vouchers&view=${s(r.voucher_id ?? r.id)}`}>{s(r.voucher_number ?? r.number)}</Link> },
      { key: "party", label: "Customer", value: (r) => s(r.party_name) || partyName(r.party_id), render: (r) => <Link href={`/parties/${s(r.party_id)}`}>{s(r.party_name) || partyName(r.party_id)}</Link> },
      { key: "mode", label: "Mode", value: (r) => s(r.type).replace(/_/g, " ") },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
      { key: "narration", label: "Narration", value: (r) => s(r.narration) },
      { key: "by", label: "Collected By", value: (r) => salesmanName(r.salesman_id) !== "—" ? salesmanName(r.salesman_id) : s(r.collected_by ?? r.created_by) },
    ];
    return (
      <div>
        <div className="card no-print" style={{ padding: 12 }}>
          <DateRangeFilter from={props.from} to={props.to} />
        </div>
        <div className="card">
            <div className="toolbar">
            <h2 style={{ margin: 0 }}>Recovery History</h2>
            <div className="spacer"><PrintButton label="Print History" /></div>
          </div>
          <DataTable rows={props.history} columns={cols} exportName="recovery-history" canExport={props.canExport} emptyText="No recoveries in this period." />
        </div>
        {reminderModal}
        {followUpModal}
      </div>
    );
  }

  /* Pending (default) */
  const cols: Column<Rec>[] = [
    { key: "number", label: "Invoice", value: (r) => s(r.invoice_number ?? r.number), render: (r) => <Link href={`/sales?view=${s(r.invoice_id ?? r.id)}`}>{s(r.invoice_number ?? r.number)}</Link> },
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "party", label: "Customer", value: (r) => partyName(r.party_id), render: (r) => <Link href={`/parties/${s(r.party_id)}?tab=recovery`}>{partyName(r.party_id)}</Link> },
    { key: "salesman", label: "Salesman", value: (r) => salesmanName(r.salesman_id) },
    { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
    { key: "pending", label: "Pending", numeric: true, value: (r) => pendingOf(r), render: (r) => <b>{fmtMoney(pendingOf(r))}</b> },
    { key: "due", label: "Due Date", value: (r) => dueDateOf(r), render: (r) => dueDateOf(r) ? fmtDate(dueDateOf(r)) : "—" },
    { key: "age", label: "Age", numeric: true, value: (r) => ageDays(r), render: (r) => `${ageDays(r)}d` },
    { key: "bucket", label: "Bucket", value: (r) => bucketOf(r), render: (r) => <span className={bucketOf(r) === "90+" ? "badge badge-red" : bucketOf(r) === "0-30" ? "badge badge-green" : "badge badge-amber"}>{bucketOf(r)} days</span> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/recovery?tab=receive&party=${s(r.party_id)}`}>Receive</Link>
          <button type="button" className="btn btn-small" onClick={() => setReminderParty(r)}>Reminder</button>
          <button type="button" className="btn btn-small" onClick={() => { setFuEdit(null); setFuParty(s(r.party_id)); setFuOpen(true); }}>Follow-up</button>
        </span>
      ),
    },
  ];

  return (
    <div className="card">
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Pending Payments (Invoice-wise)</h2>
        <div className="spacer">
          <PrintButton label="Print Pending Report" />
          {props.canAdd && <Link className="btn btn-primary" href="/recovery?tab=receive">Receive Payment</Link>}
        </div>
      </div>
      <div className="filter-bar">
        <FormField label="Salesman">
          <NavSelect value={props.salesmanId} onNavigate={(v) => router.push(`/recovery?salesman=${v}`)}>
            <option value="">All salesmen</option>
            {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
          </NavSelect>
        </FormField>
      </div>
      <div className="stat-grid">
        <StatCard label="Total Pending" value={`Rs ${fmtMoney(totals.total)}`} tone="amber" />
        <StatCard label="0–30 days" value={`Rs ${fmtMoney(totals.b0)}`} tone="green" />
        <StatCard label="31–60 days" value={`Rs ${fmtMoney(totals.b1)}`} tone="amber" />
        <StatCard label="61–90 days" value={`Rs ${fmtMoney(totals.b2)}`} tone="amber" />
        <StatCard label="90+ days" value={`Rs ${fmtMoney(totals.b3)}`} tone="red" />
        <StatCard label="Overdue" value={`Rs ${fmtMoney(totals.overdue)}`} tone="red" />
      </div>
      <DataTable
        rows={props.pending}
        columns={cols}
        exportName="recovery-pending"
        canExport={props.canExport}
        emptyText="No pending payments — all clear."
        rowClass={(r) => (isOverdue(r) ? "row-danger" : "")}
      />
      {reminderModal}
      {followUpModal}
    </div>
  );
}

function ReceiveForm({
  parties, banks, salesmen, pending, presetParty, canAdd, onSaved, onClose,
}: {
  parties: PartyOption[];
  banks: BankOption[];
  salesmen: Rec[];
  pending: Rec[];
  presetParty: string;
  canAdd: boolean;
  onSaved: () => void;
  onClose: () => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [partyId, setPartyId] = useState(presetParty);
  const [amount, setAmount] = useState("");
  const [mode, setMode] = useState<"cash" | "bank" | "cheque">("cash");
  const [bankId, setBankId] = useState("");
  const [salesmanId, setSalesmanId] = useState("");
  const [alloc, setAlloc] = useState<Record<string, string>>({});
  const [cheque, setCheque] = useState({ cheque_no: "", bank: "", branch: "", cheque_date: todayISO(), due_date: todayISO() });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const pendingOf = (r: Rec) => n(r.pending ?? r.pending_amount ?? n(r.grand_total) - n(r.paid_amount));
  const partyPending = useMemo(
    () => pending.filter((r) => s(r.party_id) === partyId).sort((a, b) => s(a.date).localeCompare(s(b.date))),
    [pending, partyId],
  );
  const amt = Number(amount) || 0;
  const allocated = round2(Object.values(alloc).reduce((a, v) => a + (Number(v) || 0), 0));
  const advance = round2(amt - allocated);

  const autoAllocate = () => {
    let rest = amt;
    const next: Record<string, string> = {};
    for (const r of partyPending) {
      if (rest <= 0) break;
      const take = Math.min(rest, pendingOf(r));
      if (take > 0) next[s(r.id ?? r.invoice_id)] = String(round2(take));
      rest = round2(rest - take);
    }
    setAlloc(next);
  };

  const [confirmDupCheque, setConfirmDupCheque] = useState(false);

  const submit = async (confirmDuplicateCheque = false) => {
    setError(null);
    if (!partyId) { setError("Select a customer."); return; }
    if (!(amt > 0)) { setError("Enter an amount."); return; }
    if (mode === "bank" && !bankId) { setError("Select the bank account."); return; }
    if (mode === "cheque" && (!cheque.cheque_no.trim() || !cheque.bank.trim())) { setError("Cheque number and bank are required."); return; }
    const allocations = Object.entries(alloc).filter(([, v]) => Number(v) > 0).map(([invoice_id, v]) => ({ invoice_id, amount: Number(v) }));
    setBusy(true);
    let res: ActionResult;
    if (mode === "cheque") {
      res = (await createChequeAction({
        direction: "received",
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
      res = (await receivePaymentAction({
        date,
        party_id: partyId,
        amount: amt,
        mode,
        bank_account_id: mode === "bank" ? bankId : null,
        allocations: allocations.length ? allocations : undefined,
        as_advance: advance > 0 ? true : undefined,
        salesman_id: salesmanId || null,
      })) as unknown as ActionResult;
    }
    setBusy(false);
    if (res.ok) onSaved();
    else if (res.code === "duplicate_cheque") setConfirmDupCheque(true);
    else setError(errText(res, "Could not save the receipt."));
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Customer" required><PartyPicker parties={parties} value={partyId} onChange={(id) => { setPartyId(id); setAlloc({}); }} /></FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} /></FormField>
        <FormField label="Mode" required>
          <select value={mode} onChange={(e) => setMode(e.target.value as "cash" | "bank" | "cheque")}>
            <option value="cash">Cash</option>
            <option value="bank">Bank / Online</option>
            <option value="cheque">Cheque</option>
          </select>
        </FormField>
        {mode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={banks} value={bankId} onChange={setBankId} /></FormField>}
        <FormField label="Collected By">
          <select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
            <option value="">—</option>
            {salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
          </select>
        </FormField>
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
      {partyPending.length > 0 && (
        <>
          <div className="toolbar">
            <h3 style={{ margin: 0 }}>Allocate to Invoices</h3>
            <div className="spacer"><button type="button" className="btn btn-small" onClick={autoAllocate}>Auto-allocate (oldest first)</button></div>
          </div>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Invoice</th><th>Date</th><th className="num">Pending</th><th>Allocate (Rs)</th></tr></thead>
              <tbody>
                {partyPending.map((r) => (
                  <tr key={s(r.id ?? r.invoice_id)}>
                    <td>{s(r.number)}</td>
                    <td>{fmtDate(s(r.date))}</td>
                    <td className="num">{fmtMoney(pendingOf(r))}</td>
                    <td>
                      <input
                        className="inp" type="number" min="0" max={pendingOf(r)} step="0.01" style={{ maxWidth: 130 }}
                        value={alloc[s(r.id ?? r.invoice_id)] ?? ""}
                        onChange={(e) => setAlloc({ ...alloc, [s(r.id ?? r.invoice_id)]: e.target.value })}
                        aria-label="Allocate amount"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="totals-box" style={{ marginTop: 10 }}>
            <div className="t-row"><span>Amount</span><span>{fmtMoney(amt)}</span></div>
            <div className="t-row"><span>Allocated</span><span>{fmtMoney(allocated)}</span></div>
            <div className="t-row grand"><span>Advance remainder</span><span className={advance < 0 ? "neg" : ""}>{fmtMoney(advance)}</span></div>
          </div>
        </>
      )}
      <div className="modal-foot">
        <Link className="btn spacer" href="/cash-bank?tab=receipts">View Receipts</Link>
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !canAdd || advance < 0} onClick={() => submit()}>{busy ? "Saving…" : "Save Receipt"}</button>
      </div>
      <ConfirmDialog
        open={confirmDupCheque}
        title="Possible Duplicate Cheque"
        message="A cheque with this number and bank already exists for this customer. Save it anyway?"
        confirmLabel="Save Anyway"
        danger={false}
        busy={busy}
        onCancel={() => setConfirmDupCheque(false)}
        onConfirm={() => { setConfirmDupCheque(false); submit(true); }}
      />
    </div>
  );
}

function FollowUpModal({
  open, parties, presetParty, editing, onClose, onSaved,
}: {
  open: boolean;
  parties: PartyOption[];
  presetParty: string;
  editing: Rec | null;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [partyId, setPartyId] = useState(editing ? s(editing.party_id) : presetParty);
  const [fu, setFu] = useState(editing
    ? { date: s(editing.date) || todayISO(), promise_date: s(editing.promise_date), next_followup_date: s(editing.next_followup_date), status: s(editing.status) || "pending", remarks: s(editing.remarks) }
    : { date: todayISO(), promise_date: "", next_followup_date: "", status: "pending", remarks: "" });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setError(null);
    if (!partyId) { setError("Select a customer."); return; }
    if (!fu.remarks.trim()) { setError("Remarks are required."); return; }
    if (busy) return;
    setBusy(true);
    const input = {
      party_id: partyId,
      date: fu.date,
      promise_date: fu.promise_date || null,
      next_followup_date: fu.next_followup_date || null,
      status: fu.status as "pending" | "promised" | "partially_paid" | "disputed" | "paid",
      remarks: fu.remarks.trim(),
    };
    const res = (editing
      ? await saveFollowUpAction({ id: s(editing.id), ...input })
      : await addFollowUpAction(input)) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, editing ? "Could not edit the follow-up." : "Could not add the follow-up."));
  };

  return (
    <Modal open={open} onClose={onClose} title={editing ? "Edit Follow-up" : "Add Follow-up"}>
      {error && <div className="error">{error}</div>}
      <FormField label="Customer" required hint={editing ? "Customer cannot be changed on edit" : undefined}>
        {editing
          ? <input value={parties.find((p) => p.id === partyId)?.name ?? partyId} disabled readOnly />
          : <PartyPicker parties={parties} value={partyId} onChange={setPartyId} />}
      </FormField>
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={fu.date} onChange={(e) => setFu({ ...fu, date: e.target.value })} /></FormField>
        <FormField label="Status" required>
          <select value={fu.status} onChange={(e) => setFu({ ...fu, status: e.target.value })}>
            <option value="pending">Pending</option>
            <option value="promised">Promised</option>
            <option value="partially_paid">Partially Paid</option>
            <option value="disputed">Disputed</option>
            <option value="paid">Paid</option>
          </select>
        </FormField>
        <FormField label="Promise Date"><input type="date" value={fu.promise_date} onChange={(e) => setFu({ ...fu, promise_date: e.target.value })} /></FormField>
        <FormField label="Next Follow-up Date"><input type="date" value={fu.next_followup_date} onChange={(e) => setFu({ ...fu, next_followup_date: e.target.value })} /></FormField>
      </div>
      <FormField label="Remarks" required><textarea rows={3} value={fu.remarks} onChange={(e) => setFu({ ...fu, remarks: e.target.value })} /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save Follow-up"}</button>
      </div>
    </Modal>
  );
}
