"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { addFollowUpAction } from "@/app/actions/parties";
import { PrintShell, StatCard, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { Modal } from "@/components/Modal";
import PrintButton from "@/components/PrintButton";
import ReminderBox from "@/components/ReminderBox";
import { fmtDate, fmtMoney, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

export default function PartyProfileClient(props: {
  tab: string;
  party: Rec;
  ledger: Rec[];
  cheques: Rec[];
  followups: Rec[];
  aging: Rec;
  pendingInvoices: Rec[];
  salesmen: Rec[];
  from: string;
  to: string;
  companyName: string;
  canEdit: boolean;
  canExport: boolean;
  canReceive: boolean;
}) {
  const router = useRouter();
  const p = props.party;
  const pid = s(p.id);
  const tab = useClientTab(props.tab, `/parties/${pid}`);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [fuOpen, setFuOpen] = useState(false);
  const [fu, setFu] = useState({ date: todayISO(), promise_date: "", next_followup_date: "", status: "pending", remarks: "" });

  const balance = n(p.balance);
  const isCustomerSide = ["customer", "dealer", "both"].includes(s(p.type));
  const isSupplierSide = ["supplier", "both"].includes(s(p.type));
  const salesmanName = s(props.salesmen.find((x) => s(x.id) === s(p.salesman_id))?.name);

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const ledgerCols: Column<Rec>[] = [
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "doc", label: "Document", value: (r) => s(r.doc_number ?? r.voucher_number ?? r.number ?? r.reference), render: (r) => <span>{s(r.doc_number ?? r.voucher_number ?? r.number ?? r.reference)}<div className="muted">{s(r.narration ?? r.description ?? r.doc_type)}</div></span> },
    { key: "debit", label: "Debit", numeric: true, value: (r) => n(r.debit), render: (r) => (n(r.debit) ? fmtMoney(r.debit as number) : "—") },
    { key: "credit", label: "Credit", numeric: true, value: (r) => n(r.credit), render: (r) => (n(r.credit) ? fmtMoney(r.credit as number) : "—") },
    { key: "bal", label: "Balance", numeric: true, value: (r) => n(r.balance ?? r.running_balance), render: (r) => fmtMoney(n(r.balance ?? r.running_balance)) },
  ];

  const submitFollowUp = async () => {
    if (!fu.remarks.trim()) { setError("Remarks are required for a follow-up."); return; }
    setBusy(true); setError(null);
    const res = (await addFollowUpAction({
      party_id: pid,
      date: fu.date,
      promise_date: fu.promise_date || null,
      next_followup_date: fu.next_followup_date || null,
      status: fu.status,
      remarks: fu.remarks.trim(),
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Follow-up added."); setFuOpen(false); setFu({ date: todayISO(), promise_date: "", next_followup_date: "", status: "pending", remarks: "" }); router.refresh(); }
    else setError(errText(res, "Could not add the follow-up."));
  };

  const followUpModal = (
    <Modal open={fuOpen} onClose={() => setFuOpen(false)} title="Add Follow-up">
      {error && <div className="error">{error}</div>}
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
      <FormField label="Remarks" required><textarea rows={3} value={fu.remarks} onChange={(e) => setFu({ ...fu, remarks: e.target.value })} placeholder="What was discussed?" /></FormField>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setFuOpen(false)}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submitFollowUp}>{busy ? "Saving…" : "Save Follow-up"}</button>
      </div>
    </Modal>
  );

  if (tab === "transactions") {
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Transactions</h2>
          <div className="spacer"><PrintButton label="Print Ledger" /></div>
        </div>
        <form method="get" className="filter-bar">
          <input type="hidden" name="tab" value="transactions" />
          <FormField label="From"><input type="date" name="from" defaultValue={props.from} /></FormField>
          <FormField label="To"><input type="date" name="to" defaultValue={props.to} /></FormField>
          <button type="submit" className="btn btn-small btn-primary">Filter</button>
        </form>
        <DataTable rows={props.ledger} columns={ledgerCols} exportName="party-ledger" canExport={props.canExport} emptyText="No transactions in this period." />
      </div>
    );
  }

  if (tab === "cheques") {
    const cols: Column<Rec>[] = [
      { key: "serial", label: "Serial", value: (r) => s(r.serial) },
      { key: "dir", label: "Direction", value: (r) => s(r.direction), render: (r) => <span className={s(r.direction) === "received" ? "badge badge-green" : "badge badge-blue"}>{s(r.direction) === "received" ? "Received" : "Issued"}</span> },
      { key: "no", label: "Cheque No.", value: (r) => s(r.cheque_no) },
      { key: "bank", label: "Bank", value: (r) => s(r.bank) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
      { key: "due", label: "Due Date", value: (r) => s(r.due_date), render: (r) => fmtDate(s(r.due_date)) },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    ];
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Cheques</h2>
          <div className="spacer"><Link className="btn btn-small" href={`/cheques?party=${pid}`}>Open in Cheque Register</Link></div>
        </div>
        <DataTable rows={props.cheques} columns={cols} exportName="party-cheques" canExport={props.canExport} emptyText="No cheques for this party." />
      </div>
    );
  }

  if (tab === "recovery") {
    const fuCols: Column<Rec>[] = [
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
      { key: "promise", label: "Promise Date", value: (r) => s(r.promise_date), render: (r) => fmtDate(s(r.promise_date)) },
      { key: "next", label: "Next Follow-up", value: (r) => s(r.next_followup_date), render: (r) => fmtDate(s(r.next_followup_date)) },
      { key: "remarks", label: "Remarks", value: (r) => s(r.remarks) },
      { key: "by", label: "By", value: (r) => s(r.created_by) },
    ];
    const invCols: Column<Rec>[] = [
      { key: "number", label: "Invoice", value: (r) => s(r.number), render: (r) => <Link href={`/sales?view=${s(r.id)}`}>{s(r.number)}</Link> },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
      { key: "pending", label: "Pending", numeric: true, value: (r) => n(r.pending ?? r.pending_amount), render: (r) => fmtMoney(n(r.pending ?? r.pending_amount)) },
    ];
    return (
      <div>
        <div className="card">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Recovery</h2>
            <div className="spacer">
              {props.canReceive && isCustomerSide && <Link className="btn btn-primary" href={`/cash-bank?action=receive&party=${pid}`}>Receive Payment</Link>}
              {props.canReceive && isSupplierSide && <Link className="btn" href={`/cash-bank?action=pay&party=${pid}`}>Pay Supplier</Link>}
              <button type="button" className="btn" onClick={() => setFuOpen(true)}>+ Add Follow-up</button>
            </div>
          </div>
          <div className="stat-grid">
            <StatCard label="Current Balance" value={`Rs ${fmtMoney(balance)}`} tone={balance > 0 ? "amber" : "green"} />
            <StatCard label="0–30 days" value={`Rs ${fmtMoney(n(props.aging.bucket_0_30 ?? props.aging.d0_30))}`} />
            <StatCard label="31–60 days" value={`Rs ${fmtMoney(n(props.aging.bucket_31_60 ?? props.aging.d31_60))}`} tone="amber" />
            <StatCard label="61–90 days" value={`Rs ${fmtMoney(n(props.aging.bucket_61_90 ?? props.aging.d61_90))}`} tone="amber" />
            <StatCard label="90+ days" value={`Rs ${fmtMoney(n(props.aging.bucket_90_plus ?? props.aging.d90_plus))}`} tone="red" />
          </div>
          <h3>Pending Invoices</h3>
          <DataTable rows={props.pendingInvoices} columns={invCols} exportName="party-pending" canExport={props.canExport} emptyText="No pending invoices." />
        </div>
        <div className="grid-2 section">
          <div className="card">
            <h2>Follow-up History</h2>
            <DataTable rows={props.followups} columns={fuCols} exportName="party-followups" canExport={props.canExport} emptyText="No follow-ups yet." />
          </div>
          <div className="card">
            <h2>Payment Reminder</h2>
            <ReminderBox partyName={s(p.name)} balance={balance} invoices={props.pendingInvoices} />
          </div>
        </div>
        {followUpModal}
      </div>
    );
  }

  if (tab === "statement") {
    const totalDebit = props.ledger.reduce((a, r) => a + n(r.debit), 0);
    const totalCredit = props.ledger.reduce((a, r) => a + n(r.credit), 0);
    return (
      <div>
        <div className="card no-print">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Statement of Account</h2>
            <div className="spacer">
              <Link className="btn btn-small" href={`/parties/${pid}/statement?from=${props.from}&to=${props.to}`}>Print View</Link>
              <PrintButton label="Print Statement" />
            </div>
          </div>
          <form method="get" className="filter-bar">
            <input type="hidden" name="tab" value="statement" />
            <FormField label="From"><input type="date" name="from" defaultValue={props.from} /></FormField>
            <FormField label="To"><input type="date" name="to" defaultValue={props.to} /></FormField>
            <button type="submit" className="btn btn-small btn-primary">Show Statement</button>
          </form>
        </div>
        <div className="card">
          <PrintShell title="Statement of Account" companyName={props.companyName}>
            <p style={{ fontSize: 13 }}>
              <b>{s(p.name)}</b>{p.business_name ? ` (${s(p.business_name)})` : ""} · {s(p.code)}
              {p.address ? <><br />{s(p.address)}</> : null}
              <br />Period: {fmtDate(props.from)} to {fmtDate(props.to)}
            </p>
            <table className="print-table">
              <thead>
                <tr><th>Date</th><th>Document</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr>
              </thead>
              <tbody>
                {props.ledger.map((r, i) => (
                  <tr key={s(r.id) || i}>
                    <td>{fmtDate(s(r.date))}</td>
                    <td>{s(r.doc_number ?? r.voucher_number ?? r.number ?? r.reference)} {s(r.narration) ? `— ${s(r.narration)}` : ""}</td>
                    <td className="num">{n(r.debit) ? fmtMoney(r.debit as number) : "—"}</td>
                    <td className="num">{n(r.credit) ? fmtMoney(r.credit as number) : "—"}</td>
                    <td className="num">{fmtMoney(n(r.balance ?? r.running_balance))}</td>
                  </tr>
                ))}
                <tr>
                  <td colSpan={2}><b>Total</b></td>
                  <td className="num"><b>{fmtMoney(totalDebit)}</b></td>
                  <td className="num"><b>{fmtMoney(totalCredit)}</b></td>
                  <td className="num"><b>{fmtMoney(balance)}</b></td>
                </tr>
              </tbody>
            </table>
            <div className="sig-row">
              <div className="sig">Prepared By</div>
              <div className="sig">For {props.companyName}</div>
            </div>
          </PrintShell>
        </div>
      </div>
    );
  }

  /* Overview */
  return (
    <div>
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Overview</h2>
          <div className="spacer">
            {props.canReceive && isCustomerSide && <Link className="btn btn-primary" href={`/cash-bank?action=receive&party=${pid}`}>Receive Payment</Link>}
            {props.canReceive && isSupplierSide && <Link className="btn" href={`/cash-bank?action=pay&party=${pid}`}>Pay Supplier</Link>}
            <Link className="btn" href={`/parties/${pid}?tab=statement`}>Statement</Link>
            <Link className="btn" href="/parties">← All Parties</Link>
          </div>
        </div>
        <div className="stat-grid">
          <StatCard label="Current Balance" value={`Rs ${fmtMoney(balance)}`} sub={balance > 0 ? "They owe us" : balance < 0 ? "We owe them / advance" : "Settled"} tone={balance > 0 ? "amber" : "green"} />
          <StatCard label="Credit Limit" value={n(p.credit_limit) ? `Rs ${fmtMoney(p.credit_limit as number)}` : "No limit"} sub={n(p.credit_days) ? `${n(p.credit_days)} credit days` : undefined} />
          <StatCard label="Price Level" value={s(p.price_level) || "retail"} />
          <StatCard label="Status" value={p.active === false ? "Inactive" : "Active"} />
        </div>
        <div className="form-grid" style={{ fontSize: 14 }}>
          <div><b>Type:</b> {s(p.type)}</div>
          <div><b>Business:</b> {s(p.business_name) || "—"}</div>
          <div><b>City / Area:</b> {[s(p.city), s(p.area)].filter(Boolean).join(" / ") || "—"}</div>
          <div><b>Phone:</b> {s(p.phone) || "—"}</div>
          <div><b>WhatsApp:</b> {s(p.whatsapp) || "—"}</div>
          <div><b>Contact Person:</b> {s(p.contact_person) || "—"}</div>
          <div><b>CNIC / NTN:</b> {s(p.cnic_ntn) || "—"}</div>
          <div><b>Salesman:</b> {salesmanName || "—"}</div>
          <div><b>Address:</b> {s(p.address) || "—"}</div>
          <div><b>Notes:</b> {s(p.notes) || "—"}</div>
        </div>
        <div className="quick-actions" style={{ marginTop: 14 }}>
          <Link className="btn btn-small" href={`/parties/${pid}?tab=transactions`}>Transactions</Link>
          <Link className="btn btn-small" href={`/parties/${pid}?tab=cheques`}>Cheques</Link>
          <Link className="btn btn-small" href={`/parties/${pid}?tab=recovery`}>Recovery</Link>
          <button type="button" className="btn btn-small" onClick={() => setFuOpen(true)}>+ Add Follow-up</button>
        </div>
      </div>
      <div className="card">
        <h2>Recent Transactions</h2>
        <DataTable rows={props.ledger.slice(-10).reverse()} columns={ledgerCols} canExport={false} pageSize={10} emptyText="No transactions yet." />
      </div>
      {followUpModal}
    </div>
  );
}
