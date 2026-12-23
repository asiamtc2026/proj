"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import {
  bounceChequeAction, cancelChequeAction, clearChequeAction, createChequeAction,
  depositChequeAction, endorseChequeAction,
} from "@/app/actions/cheques";
import { StatCard, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { deleteChequeAction, updateChequeAction } from "@/app/actions/editdelete";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { stripQueryParams } from "@/components/NavSelect";
import { NavSelect } from "@/components/NavSelect";
import { BankAccountPicker, PartyPicker, type BankOption, type PartyOption } from "@/components/Pickers";
import PrintButton from "@/components/PrintButton";
import { daysBetween, fmtDate, fmtMoney, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

export default function ChequesClient(props: {
  tab: string;
  cheques: Rec[];
  partyCheques: Rec[];
  parties: Rec[];
  banks: Rec[];
  detail: { cheque: Rec; events: Rec[]; allocations: Rec[] } | null;
  viewId: string;
  from: string;
  to: string;
  status: string;
  direction: string;
  partyId: string;
  dueAlertDays: number;
  canAdd: boolean;
  canEdit: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/cheques");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [addOpen, setAddOpen] = useState<null | "received" | "issued">(null);
  const [editTarget, setEditTarget] = useState<Rec | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Rec | null>(null);
  const [actionTarget, setActionTarget] = useState<{ cheque: Rec; kind: "deposit" | "clear" | "bounce" | "cancel" | "endorse" } | null>(null);
  const [depositBank, setDepositBank] = useState("");
  const [actionDate, setActionDate] = useState(todayISO());
  const [bounceCharges, setBounceCharges] = useState("0");
  const [endorseSupplier, setEndorseSupplier] = useState("");
  const [cancelReason, setCancelReason] = useState("");

  const [prevTarget, setPrevTarget] = useState(actionTarget);
  if (actionTarget !== prevTarget) {
    setPrevTarget(actionTarget);
    if (actionTarget) {
      setActionDate(todayISO());
      setDepositBank(s(actionTarget.cheque.deposit_bank_account_id));
      setBounceCharges("0");
      setCancelReason("");
    }
  }

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const partyName = (id: unknown) => s(props.parties.find((p) => s(p.id) === s(id))?.name) || "—";
  const bankName = (id: unknown) => { const b = props.banks.find((x) => s(x.id) === s(id)); return b ? `${s(b.bank_name)} — ${s(b.account_title)}` : "—"; };
  const today = todayISO();
  const dueSoon = (r: Rec) => {
    if (!["pending", "deposited"].includes(s(r.status))) return false;
    const d = daysBetween(today, s(r.due_date));
    return d >= 0 && d <= props.dueAlertDays;
  };
  const overdueDue = (r: Rec) => ["pending", "deposited"].includes(s(r.status)) && s(r.due_date) < today;

  const bankOptions: BankOption[] = props.banks.map((b) => ({ id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no) }));
  const suppliers: PartyOption[] = props.parties.filter((p) => ["supplier", "both"].includes(s(p.type))).map((p) => ({ id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type), balance: n(p.balance) }));

  const runAction = async (fn: () => Promise<ActionResult>, okMsg: string) => {
    if (busy) return;
    setBusy(true); setError(null);
    const res = await fn();
    setBusy(false);
    if (res.ok) { toast(okMsg); setActionTarget(null); router.refresh(); }
    else setError(errText(res, "Action failed."));
  };

  const cols: Column<Rec>[] = [
    { key: "serial", label: "Serial", value: (r) => s(r.serial), render: (r) => <Link href={`/cheques?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.serial)}</Link> },
    { key: "dir", label: "Type", value: (r) => s(r.direction), render: (r) => <span className={s(r.direction) === "received" ? "badge badge-green" : "badge badge-blue"}>{s(r.direction) === "received" ? "Received" : "Issued"}</span> },
    { key: "party", label: "Party", value: (r) => partyName(r.party_id), render: (r) => <Link href={`/parties/${s(r.party_id)}?tab=cheques`}>{partyName(r.party_id)}</Link> },
    { key: "no", label: "Cheque No.", value: (r) => s(r.cheque_no) },
    { key: "bank", label: "Bank", value: (r) => s(r.bank), render: (r) => <span>{s(r.bank)}{r.branch ? <div className="muted">{s(r.branch)}</div> : null}</span> },
    { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
    { key: "cheque_date", label: "Cheque Date", value: (r) => s(r.cheque_date), render: (r) => fmtDate(s(r.cheque_date)) },
    { key: "due", label: "Due Date", value: (r) => s(r.due_date), render: (r) => <span className={overdueDue(r) ? "neg" : dueSoon(r) ? "warn" : ""}>{fmtDate(s(r.due_date))}{dueSoon(r) ? " (due soon)" : overdueDue(r) ? " (overdue)" : ""}</span> },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => {
        const st = s(r.status);
        const dir = s(r.direction);
        return (
          <span className="row-actions">
            <Link className="btn btn-small" href={`/cheques?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>View</Link>
            {props.canEdit && st === "pending" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setEditTarget(r)}>Edit</button>}
            {props.canEdit && st === "pending" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setDeleteTarget(r)}>Delete</button>}
            {props.canEdit && st === "pending" && dir === "received" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setActionTarget({ cheque: r, kind: "deposit" })}>Deposit</button>}
            {props.canEdit && (st === "pending" || st === "deposited") && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setActionTarget({ cheque: r, kind: "clear" })}>Clear</button>}
            {props.canEdit && (st === "pending" || st === "deposited" || st === "cleared") && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setActionTarget({ cheque: r, kind: "bounce" })}>Bounce</button>}
            {props.canEdit && st === "pending" && dir === "received" && !r.endorsed_supplier_id && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setActionTarget({ cheque: r, kind: "endorse" })}>Endorse</button>}
            {props.canEdit && st === "deposited" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setActionTarget({ cheque: r, kind: "cancel" })}>Cancel</button>}
          </span>
        );
      },
    },
  ];

  const [dismissedView, setDismissedView] = useState<string | null>(null);
  const closeDetail = () => { setDismissedView(props.viewId); stripQueryParams("view"); };
  const detailModal = props.detail && props.viewId && dismissedView !== props.viewId ? (
    <Modal open onClose={closeDetail} title={`Cheque ${s(props.detail.cheque.serial)}`} size="wide">
      <div className="form-grid">
        <div><b>Party:</b> {partyName(props.detail.cheque.party_id)}</div>
        <div><b>Direction:</b> {s(props.detail.cheque.direction)}</div>
        <div><b>Cheque No.:</b> {s(props.detail.cheque.cheque_no)}</div>
        <div><b>Bank:</b> {s(props.detail.cheque.bank)}{props.detail.cheque.branch ? ` — ${s(props.detail.cheque.branch)}` : ""}</div>
        <div><b>Amount:</b> Rs {fmtMoney(props.detail.cheque.amount as number)}</div>
        <div><b>Status:</b> <StatusBadge status={s(props.detail.cheque.status)} /></div>
        <div><b>Cheque Date:</b> {fmtDate(s(props.detail.cheque.cheque_date))}</div>
        <div><b>Due Date:</b> {fmtDate(s(props.detail.cheque.due_date))}</div>
        <div><b>Entry Date:</b> {fmtDate(s(props.detail.cheque.entry_date))}</div>
        {props.detail.cheque.deposit_bank_account_id ? <div><b>Deposit Bank:</b> {bankName(props.detail.cheque.deposit_bank_account_id)}</div> : null}
        {props.detail.cheque.endorsed_supplier_id ? <div><b>Endorsed To:</b> {partyName(props.detail.cheque.endorsed_supplier_id)}</div> : null}
        {n(props.detail.cheque.bounce_charges) > 0 && <div><b>Bounce Charges:</b> {fmtMoney(props.detail.cheque.bounce_charges as number)}</div>}
      </div>
      {props.detail.cheque.remarks ? <p className="note">{s(props.detail.cheque.remarks)}</p> : null}

      {props.detail.allocations.length > 0 && (
        <>
          <h3 style={{ marginTop: 12 }}>Linked Invoices</h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Invoice</th><th className="num">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {props.detail.allocations.map((a, i) => (
                  <tr key={s(a.id) || i}>
                    <td>{s(a.invoice_number ?? a.invoice_id)}</td>
                    <td className="num">{fmtMoney(a.amount as number)}</td>
                    <td><StatusBadge status={s(a.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <h3 style={{ marginTop: 12 }}>Status Timeline</h3>
      {props.detail.events.length ? (
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Date</th><th>Status</th><th>Note</th><th>By</th></tr></thead>
            <tbody>
              {props.detail.events.map((e, i) => (
                <tr key={s(e.id) || i}>
                  <td>{fmtDate(s(e.date))}</td>
                  <td><StatusBadge status={s(e.status)} /></td>
                  <td>{s(e.note)}</td>
                  <td>{s(e.created_by)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="note">No status events yet.</p>
      )}
      <div className="modal-foot">
        {props.canEdit && s(props.detail.cheque.status) === "pending" && (
          <button type="button" className="btn" disabled={busy} onClick={() => setEditTarget(props.detail!.cheque)}>Edit</button>
        )}
        {props.canEdit && s(props.detail.cheque.status) === "pending" && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setDeleteTarget(props.detail!.cheque)}>Delete</button>
        )}
        {props.canEdit && s(props.detail.cheque.status) === "deposited" && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setActionTarget({ cheque: props.detail!.cheque, kind: "cancel" })}>Cancel Cheque</button>
        )}
        <button type="button" className="btn btn-primary" onClick={closeDetail}>Close</button>
      </div>
    </Modal>
  ) : null;

  const editDeleteModals = (
    <>
      {editTarget && (
        <ChequeEditModal
          key={s(editTarget.id)}
          cheque={editTarget}
          partyLabel={partyName(editTarget.party_id)}
          onClose={() => setEditTarget(null)}
          onSaved={() => { setEditTarget(null); toast("Cheque edited."); router.refresh(); }}
        />
      )}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Cheque"
        message={`Delete pending cheque ${s(deleteTarget?.serial)} (${s(deleteTarget?.cheque_no)}) of Rs ${fmtMoney(deleteTarget?.amount as number)} for ${partyName(deleteTarget?.party_id)}? Linked invoice allocations are removed and balances reopen.`}
        confirmLabel="Delete Cheque"
        busy={busy}
        onCancel={() => setDeleteTarget(null)}
        onConfirm={async () => {
          if (!deleteTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteChequeAction(s(deleteTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Cheque deleted."); setDeleteTarget(null); router.refresh(); }
          else setError(errText(res, "Could not delete the cheque."));
        }}
      />
    </>
  );

  const actionModal = actionTarget ? (
    <Modal
      open
      onClose={() => setActionTarget(null)}
      title={
        actionTarget.kind === "deposit" ? "Deposit Cheque"
        : actionTarget.kind === "clear" ? "Clear Cheque"
        : actionTarget.kind === "bounce" ? "Bounce Cheque"
        : actionTarget.kind === "endorse" ? "Endorse Cheque to Supplier"
        : "Cancel Cheque"
      }
    >
      {error && <div className="error">{error}</div>}
      <p>
        {s(actionTarget.cheque.serial)} — {partyName(actionTarget.cheque.party_id)} — Rs {fmtMoney(actionTarget.cheque.amount as number)}
      </p>
      <FormField label="Date" required><input type="date" value={actionDate} onChange={(e) => setActionDate(e.target.value)} /></FormField>
      {actionTarget.kind === "deposit" && (
        <FormField label="Deposit into Bank Account" required>
          <BankAccountPicker banks={bankOptions} value={depositBank} onChange={setDepositBank} />
        </FormField>
      )}
      {actionTarget.kind === "clear" && (
        <>
          <p className="note">
            Clearing posts the money to {s(actionTarget.cheque.direction) === "received" ? "bank and settles the customer's invoices" : "bank and settles the supplier's invoices"}.
            {actionTarget.cheque.endorsed_supplier_id ? " This cheque is endorsed — clearing settles the supplier instead of the bank." : ""}
          </p>
          {s(actionTarget.cheque.direction) === "received" && s(actionTarget.cheque.status) === "pending" && !actionTarget.cheque.deposit_bank_account_id && !actionTarget.cheque.endorsed_supplier_id && (
            <FormField label="Deposit into Bank Account" required>
              <BankAccountPicker banks={bankOptions} value={depositBank} onChange={setDepositBank} />
            </FormField>
          )}
        </>
      )}
      {actionTarget.kind === "bounce" && (
        <>
          <p className="note">Bouncing reopens the linked invoice balances. Charges (if any) are added to the party.</p>
          <FormField label="Bounce Charges (Rs)"><input type="number" min="0" step="0.01" value={bounceCharges} onChange={(e) => setBounceCharges(e.target.value)} /></FormField>
        </>
      )}
      {actionTarget.kind === "endorse" && (
        <FormField label="Endorse to Supplier" required>
          <PartyPicker parties={suppliers} value={endorseSupplier} onChange={setEndorseSupplier} />
        </FormField>
      )}
      {actionTarget.kind === "cancel" && (
        <FormField label="Reason"><input value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} placeholder="Optional reason" /></FormField>
      )}
      <div className="modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={() => setActionTarget(null)}>Back</button>
        <button
          type="button"
          className={actionTarget.kind === "bounce" || actionTarget.kind === "cancel" ? "btn btn-danger" : "btn btn-primary"}
          disabled={busy || !actionDate || (actionTarget.kind === "deposit" && !depositBank) || (actionTarget.kind === "endorse" && !endorseSupplier) || (actionTarget.kind === "clear" && s(actionTarget.cheque.direction) === "received" && s(actionTarget.cheque.status) === "pending" && !actionTarget.cheque.deposit_bank_account_id && !actionTarget.cheque.endorsed_supplier_id && !depositBank)}
          onClick={() => {
            const id = s(actionTarget.cheque.id);
            if (actionTarget.kind === "deposit") runAction(async () => (await depositChequeAction(id, depositBank, actionDate)) as unknown as ActionResult, "Cheque deposited.");
            else if (actionTarget.kind === "clear") runAction(async () => (await clearChequeAction(id, actionDate, depositBank || undefined)) as unknown as ActionResult, "Cheque cleared.");
            else if (actionTarget.kind === "bounce") runAction(async () => (await bounceChequeAction(id, actionDate, Number(bounceCharges) || 0)) as unknown as ActionResult, "Cheque marked bounced.");
            else if (actionTarget.kind === "endorse") runAction(async () => (await endorseChequeAction(id, endorseSupplier, undefined, actionDate)) as unknown as ActionResult, "Cheque endorsed.");
            else runAction(async () => (await cancelChequeAction(id, actionDate, cancelReason.trim() || undefined)) as unknown as ActionResult, "Cheque cancelled.");
          }}
        >
          {busy ? "Working…" : "Confirm"}
        </button>
      </div>
    </Modal>
  ) : null;

  if (tab === "partywise") {
    return (
      <div className="card">
        {banners}
        <h2>Party-Wise Cheque Details</h2>
        <div className="filter-bar">
          <FormField label="Party">
            <NavSelect value={props.partyId} onNavigate={(v) => router.push(`/cheques?tab=partywise&party=${v}`)}>
              <option value="">Select party…</option>
              {props.parties.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.name)}</option>)}
            </NavSelect>
          </FormField>
          <PrintButton label="Print Party Cheques" />
        </div>
        {props.partyId ? (
          <DataTable rows={props.partyCheques} columns={cols} exportName="party-cheques" canExport={props.canExport} emptyText="No cheques for this party." rowClass={(r) => (overdueDue(r) ? "row-danger" : dueSoon(r) ? "row-warn" : "")} />
        ) : (
          <p className="note">Select a party to see all their cheques with status.</p>
        )}
        {detailModal}
        {actionModal}
        {editDeleteModals}
      </div>
    );
  }

  const receivedPending = props.cheques.filter((r) => s(r.direction) === "received" && ["pending", "deposited"].includes(s(r.status)));
  const issuedPending = props.cheques.filter((r) => s(r.direction) === "issued" && ["pending", "deposited"].includes(s(r.status)));
  const dueThisWeek = props.cheques.filter((r) => dueSoon(r) || overdueDue(r));
  const bounced = props.cheques.filter((r) => s(r.status) === "bounced");

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Cheque Register</h2>
        <div className="spacer">
          <PrintButton label="Print Register" />
          {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => setAddOpen("received")}>+ Received Cheque</button>}
          {props.canAdd && <button type="button" className="btn" onClick={() => setAddOpen("issued")}>+ Issued Cheque</button>}
        </div>
      </div>
      <div className="stat-grid">
        <StatCard label="Received Pending" value={`Rs ${fmtMoney(receivedPending.reduce((a, r) => a + n(r.amount), 0))}`} sub={`${receivedPending.length} cheque(s)`} tone="amber" />
        <StatCard label="Issued Pending" value={`Rs ${fmtMoney(issuedPending.reduce((a, r) => a + n(r.amount), 0))}`} sub={`${issuedPending.length} cheque(s)`} tone="blue" />
        <StatCard label={`Due within ${props.dueAlertDays} days / overdue`} value={dueThisWeek.length} tone="red" />
        <StatCard label="Bounced" value={bounced.length} tone="red" />
      </div>
      <form method="get" className="filter-bar">
        <input type="hidden" name="tab" value="register" />
        <FormField label="From"><input type="date" name="from" defaultValue={props.from} /></FormField>
        <FormField label="To"><input type="date" name="to" defaultValue={props.to} /></FormField>
        <FormField label="Status">
          <select name="status" defaultValue={props.status}>
            <option value="">All</option>
            <option value="pending">Pending</option>
            <option value="deposited">Deposited</option>
            <option value="cleared">Cleared</option>
            <option value="bounced">Bounced</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </FormField>
        <FormField label="Direction">
          <select name="direction" defaultValue={props.direction}>
            <option value="">All</option>
            <option value="received">Received</option>
            <option value="issued">Issued</option>
          </select>
        </FormField>
        <FormField label="Party">
          <select name="party" defaultValue={props.partyId}>
            <option value="">All parties</option>
            {props.parties.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.name)}</option>)}
          </select>
        </FormField>
        <button type="submit" className="btn btn-small btn-primary">Filter</button>
      </form>
      <DataTable
        rows={props.cheques}
        columns={cols}
        exportName="cheque-register"
        canExport={props.canExport}
        emptyText="No cheques in this period."
        rowClass={(r) => (overdueDue(r) ? "row-danger" : dueSoon(r) ? "row-warn" : "")}
      />

      <ChequeFormModal
        open={Boolean(addOpen)}
        direction={addOpen ?? "received"}
        parties={props.parties}
        banks={bankOptions}
        onClose={() => setAddOpen(null)}
        onSaved={() => { setAddOpen(null); toast("Cheque saved."); router.refresh(); }}
      />
      {detailModal}
      {actionModal}
      {editDeleteModals}
    </div>
  );
}

function ChequeFormModal({
  open, direction, parties, banks, onClose, onSaved,
}: {
  open: boolean;
  direction: "received" | "issued";
  parties: Rec[];
  banks: BankOption[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    party_id: "", cheque_no: "", bank: "", branch: "", amount: "",
    cheque_date: todayISO(), entry_date: todayISO(), due_date: todayISO(),
    deposit_bank_account_id: "", remarks: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmDup, setConfirmDup] = useState(false);

  const partyOptions: PartyOption[] = parties
    .filter((p) => (direction === "received" ? ["customer", "dealer", "both"].includes(s(p.type)) : ["supplier", "both"].includes(s(p.type))))
    .map((p) => ({ id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type), balance: n(p.balance) }));

  const submit = async (confirmDuplicate = false) => {
    if (busy) return;
    setError(null);
    if (!form.party_id) { setError("Select a party."); return; }
    if (!form.cheque_no.trim() || !form.bank.trim()) { setError("Cheque number and bank are required."); return; }
    if (!(Number(form.amount) > 0)) { setError("Enter an amount."); return; }
    setBusy(true);
    const res = (await createChequeAction({
      direction,
      party_id: form.party_id,
      cheque_no: form.cheque_no.trim(),
      bank: form.bank.trim(),
      branch: form.branch.trim() || null,
      amount: Number(form.amount),
      cheque_date: form.cheque_date,
      entry_date: form.entry_date,
      due_date: form.due_date,
      deposit_bank_account_id: direction === "received" && form.deposit_bank_account_id ? form.deposit_bank_account_id : null,
      remarks: form.remarks || undefined,
      ...(confirmDuplicate ? { confirm_duplicate: true } : {}),
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else if (res.code === "duplicate_cheque" || /duplicate/i.test(String(res.error ?? ""))) setConfirmDup(true);
    else setError(errText(res, "Could not save the cheque."));
  };

  return (
    <Modal open={open} onClose={onClose} title={direction === "received" ? "Add Received Cheque" : "Add Issued Cheque"} size="wide">
      {error && <div className="error">{error}</div>}
      {confirmDup && (
        <div className="warning-box">
          A cheque with this number from the same bank and party already exists. Save anyway?
          <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
            <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={() => submit(true)}>Save Anyway</button>
            <button type="button" className="btn btn-small" onClick={() => setConfirmDup(false)}>Go Back</button>
          </div>
        </div>
      )}
      <div className="form-grid">
        <FormField label={direction === "received" ? "Customer" : "Supplier"} required>
          <PartyPicker parties={partyOptions} value={form.party_id} onChange={(id) => setForm({ ...form, party_id: id })} />
        </FormField>
        <FormField label="Cheque No." required><input value={form.cheque_no} onChange={(e) => setForm({ ...form, cheque_no: e.target.value })} /></FormField>
        <FormField label="Bank" required><input value={form.bank} onChange={(e) => setForm({ ...form, bank: e.target.value })} /></FormField>
        <FormField label="Branch"><input value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} /></FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></FormField>
        <FormField label="Cheque Date"><input type="date" value={form.cheque_date} onChange={(e) => setForm({ ...form, cheque_date: e.target.value })} /></FormField>
        <FormField label={direction === "received" ? "Received Date" : "Issued Date"}><input type="date" value={form.entry_date} onChange={(e) => setForm({ ...form, entry_date: e.target.value })} /></FormField>
        <FormField label="Due Date"><input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></FormField>
        {direction === "received" && (
          <FormField label="Deposit Bank Account (optional)"><BankAccountPicker banks={banks} value={form.deposit_bank_account_id} onChange={(v) => setForm({ ...form, deposit_bank_account_id: v })} allowEmpty /></FormField>
        )}
      </div>
      <FormField label="Remarks"><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></FormField>
      <p className="note">Post-dated cheques do not affect bank balance until cleared. Link cheques to invoices from the invoice payment or Receive Payment screens.</p>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit(false)}>{busy ? "Saving…" : "Save Cheque"}</button>
      </div>
    </Modal>
  );
}

function ChequeEditModal({
  cheque, partyLabel, onClose, onSaved,
}: {
  cheque: Rec;
  partyLabel: string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [form, setForm] = useState({
    cheque_no: s(cheque.cheque_no), bank: s(cheque.bank), branch: s(cheque.branch),
    amount: String(n(cheque.amount)), cheque_date: s(cheque.cheque_date),
    due_date: s(cheque.due_date), remarks: s(cheque.remarks),
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!form.cheque_no.trim() || !form.bank.trim()) { setError("Cheque number and bank are required."); return; }
    if (!(Number(form.amount) > 0)) { setError("Enter an amount."); return; }
    setBusy(true);
    const res = (await updateChequeAction(s(cheque.id), {
      cheque_no: form.cheque_no.trim(),
      bank: form.bank.trim(),
      branch: form.branch.trim() || null,
      amount: Number(form.amount),
      cheque_date: form.cheque_date,
      due_date: form.due_date,
      remarks: form.remarks || undefined,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not edit the cheque."));
  };

  return (
    <Modal open onClose={onClose} title={`Edit Cheque ${s(cheque.serial)}`} size="wide">
      {error && <div className="error">{error}</div>}
      <p className="note">{partyLabel} — {s(cheque.direction)} cheque, entry date {fmtDate(s(cheque.entry_date))}. Party and direction cannot change; delete and re-add if they are wrong.</p>
      <div className="form-grid">
        <FormField label="Cheque No." required><input value={form.cheque_no} onChange={(e) => setForm({ ...form, cheque_no: e.target.value })} /></FormField>
        <FormField label="Bank" required><input value={form.bank} onChange={(e) => setForm({ ...form, bank: e.target.value })} /></FormField>
        <FormField label="Branch"><input value={form.branch} onChange={(e) => setForm({ ...form, branch: e.target.value })} /></FormField>
        <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={form.amount} onChange={(e) => setForm({ ...form, amount: e.target.value })} /></FormField>
        <FormField label="Cheque Date"><input type="date" value={form.cheque_date} onChange={(e) => setForm({ ...form, cheque_date: e.target.value })} /></FormField>
        <FormField label="Due Date"><input type="date" value={form.due_date} onChange={(e) => setForm({ ...form, due_date: e.target.value })} /></FormField>
      </div>
      <FormField label="Remarks"><input value={form.remarks} onChange={(e) => setForm({ ...form, remarks: e.target.value })} /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save Changes"}</button>
      </div>
    </Modal>
  );
}
