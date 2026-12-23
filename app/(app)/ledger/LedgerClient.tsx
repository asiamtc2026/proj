"use client";

import { toast } from "@/components/Toast";
import { NavSelect } from "@/components/NavSelect";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { cancelVoucherAction, createJournalAction, saveAccountAction } from "@/app/actions/ledger";
import { deleteMasterAction } from "@/app/actions/editdelete";
import { togglePeriodLockAction, yearEndClosingAction } from "@/app/actions/settings";
import { EmptyState, PrintShell, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { stripQueryParams } from "@/components/NavSelect";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, monthLabel, round2, todayISO } from "@/components/format";
import { asRows, errText, pickArr, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

const VOUCHER_TYPES: Record<string, string> = {
  sales: "Sales", purchase: "Purchase", cash_receipt: "Cash Receipt", cash_payment: "Cash Payment",
  bank_receipt: "Bank Receipt", bank_payment: "Bank Payment", journal: "Journal", contra: "Contra",
};
const MANUAL_TYPES = ["journal", "contra", "cash_receipt", "cash_payment", "bank_receipt", "bank_payment"];

export default function LedgerClient(props: {
  tab: string;
  accounts: Rec[];
  tbRows: Rec[];
  tbTotals: Rec | null;
  vouchers: Rec[];
  voucherDetail: { voucher: Rec; lines: Rec[] } | null;
  viewId: string;
  parties: Rec[];
  accountLedger: Rec[];
  ledgerOpening: number;
  ledgerClosing: number;
  ledgerTarget: string;
  pl: Rec;
  bs: Rec;
  yearly: Rec;
  fy: string;
  fyStartMonth: number;
  periods: Rec[];
  from: string;
  to: string;
  asOf: string;
  vType: string;
  canAdd: boolean;
  canEdit: boolean;
  canCancel: boolean;
  canExport: boolean;
  seeLedger: boolean;
  seeProfit: boolean;
  isAdmin: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/ledger");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const accountName = (id: unknown) => {
    const a = props.accounts.find((x) => s(x.id ?? x.account_id) === s(id));
    return a ? `${s(a.code)} ${s(a.name ?? a.account_name)}`.trim() : s(id);
  };
  const partyName = (id: unknown) => s(props.parties.find((p) => s(p.id) === s(id))?.name);

  const accountOptions = props.accounts.map((a) => ({
    id: s(a.id ?? a.account_id),
    label: `${s(a.code)} — ${s(a.name ?? a.account_name)}`,
    type: s(a.type ?? a.account_type),
  }));

  /* ---------- Chart of Accounts ---------- */
  const [accOpen, setAccOpen] = useState(false);
  const [deleteAccTarget, setDeleteAccTarget] = useState<Rec | null>(null);
  const [accForm, setAccForm] = useState<Rec>({ id: "", code: "", name: "", type: "expense", group_name: "", active: true });
  const submitAccount = async () => {
    if (busy) return;
    setBusy(true); setError(null);
    const res = (await saveAccountAction({
      id: s(accForm.id) || undefined,
      code: s(accForm.code).trim(),
      name: s(accForm.name).trim(),
      type: s(accForm.type),
      group_name: s(accForm.group_name).trim() || null,
      active: accForm.active !== false,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Account saved."); setAccOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save the account."));
  };

  /* ---------- Journal voucher ---------- */
  const [jvOpen, setJvOpen] = useState(false);
  const [editingVoucherId, setEditingVoucherId] = useState<string | null>(null);
  const [editingVoucherNumber, setEditingVoucherNumber] = useState("");
  const [jv, setJv] = useState({ date: todayISO(), type: "journal", narration: "" });
  const [jvLines, setJvLines] = useState<{ account_id: string; party_id: string; debit: string; credit: string; narration: string }[]>([
    { account_id: "", party_id: "", debit: "", credit: "", narration: "" },
    { account_id: "", party_id: "", debit: "", credit: "", narration: "" },
  ]);
  const jvTotals = useMemo(() => ({
    debit: round2(jvLines.reduce((a, l) => a + (Number(l.debit) || 0), 0)),
    credit: round2(jvLines.reduce((a, l) => a + (Number(l.credit) || 0), 0)),
  }), [jvLines]);
  const jvBalanced = jvTotals.debit > 0 && jvTotals.debit === jvTotals.credit;

  const openNewJV = () => {
    setEditingVoucherId(null);
    setEditingVoucherNumber("");
    setJv({ date: todayISO(), type: "journal", narration: "" });
    setJvLines([
      { account_id: "", party_id: "", debit: "", credit: "", narration: "" },
      { account_id: "", party_id: "", debit: "", credit: "", narration: "" },
    ]);
    setError(null);
    setJvOpen(true);
  };

  // Edit a manual voucher: prefill lines/date/narration; saving cancels the
  // old voucher (reversal posted) and posts the edited one.
  const startEditVoucher = (voucher: Rec, lines: Rec[]) => {
    setEditingVoucherId(s(voucher.id));
    setEditingVoucherNumber(s(voucher.number));
    setJv({
      date: s(voucher.date) || todayISO(),
      type: MANUAL_TYPES.includes(s(voucher.type)) ? s(voucher.type) : "journal",
      narration: s(voucher.narration),
    });
    const mapped = lines.map((l) => ({
      account_id: s(l.account_id),
      party_id: s(l.party_id),
      debit: n(l.debit) ? String(n(l.debit)) : "",
      credit: n(l.credit) ? String(n(l.credit)) : "",
      narration: s(l.narration),
    }));
    while (mapped.length < 2) mapped.push({ account_id: "", party_id: "", debit: "", credit: "", narration: "" });
    setJvLines(mapped);
    setError(null);
    setJvOpen(true);
  };

  const submitJV = async () => {
    if (busy) return;
    if (!jvBalanced) { setError("Voucher is not balanced: total debit must equal total credit."); return; }
    setBusy(true); setError(null);
    if (editingVoucherId) {
      const cancelRes = (await cancelVoucherAction(editingVoucherId, "Edited")) as unknown as ActionResult;
      if (!cancelRes.ok) {
        setBusy(false);
        setError(errText(cancelRes, "Could not cancel the old voucher, so nothing was changed."));
        return;
      }
      // Old voucher is gone from here on; a failed repost must be retried
      // as a fresh post, not another cancel.
      setEditingVoucherId(null);
    }
    const res = (await createJournalAction({
      date: jv.date,
      type: jv.type,
      narration: jv.narration || undefined,
      lines: jvLines
        .filter((l) => l.account_id && (Number(l.debit) > 0 || Number(l.credit) > 0))
        .map((l) => ({
          account_id: l.account_id,
          party_id: l.party_id || null,
          debit: Number(l.debit) || 0,
          credit: Number(l.credit) || 0,
          narration: l.narration || undefined,
        })),
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) {
      toast(editingVoucherNumber ? `Voucher ${editingVoucherNumber} edited — old reversed, new posted.` : "Voucher posted.");
      setEditingVoucherNumber("");
      setJvOpen(false);
      router.refresh();
    } else {
      setError(errText(res, editingVoucherNumber
        ? "The old voucher was cancelled but the edited voucher could not be posted. Fix the error and press Post Voucher again — do not close this form."
        : "Could not post the voucher."));
      router.refresh();
    }
  };

  const [cancelTarget, setCancelTarget] = useState<Rec | null>(null);
  const [cancelReason, setCancelReason] = useState("");

  const sourceLink = (v: Rec): string | null => {
    const st = s(v.source_type);
    const sid = s(v.source_id);
    if (!sid) return null;
    if (st === "sale" || st === "sales") return `/sales?view=${sid}`;
    if (st === "sale_return") return `/sales?tab=returns`;
    if (st === "purchase") return `/purchases?view=${sid}`;
    if (st === "purchase_return") return `/purchases?tab=returns`;
    if (st === "cheque_clear" || st === "cheque_bounce" || st === "cheque") return `/cheques?view=${sid}`;
    if (st === "expense") return `/cash-bank?tab=expenses`;
    if (st === "receipt") return `/cash-bank?tab=receipts`;
    if (st === "payment") return `/cash-bank?tab=payments`;
    if (st === "transfer") return `/cash-bank?tab=transfers`;
    if (st === "salary_generate" || st === "salary_pay") return `/employees?tab=salary`;
    if (st === "employee_advance") return `/employees?tab=advances`;
    if (st === "commission") return `/salesmen`;
    if (st === "adjustment" || st === "opening_stock") return `/stock`;
    return null;
  };

  const [dismissedView, setDismissedView] = useState<string | null>(null);
  const closeDetail = () => { setDismissedView(props.viewId); stripQueryParams("view"); };
  const voucherModal = props.voucherDetail && props.viewId && dismissedView !== props.viewId ? (
    <Modal open onClose={closeDetail} title={`Voucher ${s(props.voucherDetail.voucher.number)}`} size="wide">
      <div className="form-grid">
        <div><b>Type:</b> {VOUCHER_TYPES[s(props.voucherDetail.voucher.type)] ?? s(props.voucherDetail.voucher.type)}</div>
        <div><b>Date:</b> {fmtDate(s(props.voucherDetail.voucher.date))}</div>
        <div><b>Status:</b> <StatusBadge status={s(props.voucherDetail.voucher.status)} /></div>
        <div><b>Source:</b> {s(props.voucherDetail.voucher.source_type) || "manual"}</div>
      </div>
      {props.voucherDetail.voucher.narration ? <p className="note">{s(props.voucherDetail.voucher.narration)}</p> : null}
      <div className="table-scroll" style={{ marginTop: 8 }}>
        <table className="data-table">
          <thead><tr><th>Account</th><th>Party</th><th className="num">Debit</th><th className="num">Credit</th><th>Narration</th></tr></thead>
          <tbody>
            {props.voucherDetail.lines.map((l, i) => (
              <tr key={s(l.id) || i}>
                <td>{accountName(l.account_id)}</td>
                <td>{partyName(l.party_id) || "—"}</td>
                <td className="num">{n(l.debit) ? fmtMoney(l.debit as number) : "—"}</td>
                <td className="num">{n(l.credit) ? fmtMoney(l.credit as number) : "—"}</td>
                <td>{s(l.narration)}</td>
              </tr>
            ))}
            <tr className="total-row">
              <td colSpan={2}>Total</td>
              <td className="num">{fmtMoney(props.voucherDetail.lines.reduce((a, l) => a + n(l.debit), 0))}</td>
              <td className="num">{fmtMoney(props.voucherDetail.lines.reduce((a, l) => a + n(l.credit), 0))}</td>
              <td></td>
            </tr>
          </tbody>
        </table>
      </div>
      <div className="modal-foot">
        <Link className="btn" href={`/ledger/voucher/${s(props.voucherDetail.voucher.id)}/print`}>Print Voucher</Link>
        {sourceLink(props.voucherDetail.voucher) && <Link className="btn" href={sourceLink(props.voucherDetail.voucher)!}>Edit / Delete in Source Module</Link>}
        {props.canEdit && s(props.voucherDetail.voucher.source_type) === "manual" && s(props.voucherDetail.voucher.status) !== "cancelled" && (
          <button type="button" className="btn" disabled={busy} onClick={() => { closeDetail(); startEditVoucher(props.voucherDetail!.voucher, props.voucherDetail!.lines); }}>Edit</button>
        )}
        {props.canCancel && s(props.voucherDetail.voucher.source_type) === "manual" && s(props.voucherDetail.voucher.status) !== "cancelled" && (
          <button type="button" className="btn btn-danger" disabled={busy} onClick={() => setCancelTarget(props.voucherDetail!.voucher)}>Delete</button>
        )}
        <button type="button" className="btn btn-primary" onClick={closeDetail}>Close</button>
      </div>
    </Modal>
  ) : null;

  const cancelDialog = (
    <ConfirmDialog
      open={Boolean(cancelTarget)}
      title="Delete Voucher"
      message={`Delete voucher ${s(cancelTarget?.number)}? A reversing voucher will be posted and balances restored.`}
      confirmLabel="Delete Voucher"
      requireReason
      reason={cancelReason}
      onReasonChange={setCancelReason}
      busy={busy}
      onCancel={() => { setCancelTarget(null); setCancelReason(""); }}
      onConfirm={async () => {
        if (!cancelTarget || busy) return;
        setBusy(true);
        const res = (await cancelVoucherAction(s(cancelTarget.id), cancelReason.trim())) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Voucher deleted — effects reversed."); setCancelTarget(null); setCancelReason(""); router.refresh(); }
        else setError(errText(res, "Could not delete the voucher."));
      }}
    />
  );

  const jvModal = (
    <Modal open={jvOpen} onClose={() => setJvOpen(false)} title={editingVoucherNumber ? `Edit Voucher ${editingVoucherNumber}` : "New Journal Voucher"} size="wide">
      {error && <div className="error">{error}</div>}
      {editingVoucherId && <p className="note">Saving reverses voucher {editingVoucherNumber} and posts the edited voucher with these lines, date and narration.</p>}
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={jv.date} onChange={(e) => setJv({ ...jv, date: e.target.value })} /></FormField>
        <FormField label="Voucher Type" required>
          <select value={jv.type} onChange={(e) => setJv({ ...jv, type: e.target.value })}>
            {MANUAL_TYPES.map((t) => <option key={t} value={t}>{VOUCHER_TYPES[t]}</option>)}
          </select>
        </FormField>
        <FormField label="Narration"><input value={jv.narration} onChange={(e) => setJv({ ...jv, narration: e.target.value })} /></FormField>
      </div>
      <div className="line-editor">
        <table>
          <thead><tr><th style={{ minWidth: 200 }}>Account</th><th>Party (optional)</th><th>Debit</th><th>Credit</th><th>Line Narration</th><th></th></tr></thead>
          <tbody>
            {jvLines.map((l, i) => (
              <tr key={i}>
                <td>
                  <select value={l.account_id} onChange={(e) => setJvLines(jvLines.map((x, xi) => (xi === i ? { ...x, account_id: e.target.value } : x)))}>
                    <option value="">Select account</option>
                    {accountOptions.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
                  </select>
                </td>
                <td>
                  <select value={l.party_id} onChange={(e) => setJvLines(jvLines.map((x, xi) => (xi === i ? { ...x, party_id: e.target.value } : x)))}>
                    <option value="">—</option>
                    {props.parties.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.name)}</option>)}
                  </select>
                </td>
                <td><input type="number" min="0" step="0.01" value={l.debit} onChange={(e) => setJvLines(jvLines.map((x, xi) => (xi === i ? { ...x, debit: e.target.value, credit: e.target.value ? "" : x.credit } : x)))} /></td>
                <td><input type="number" min="0" step="0.01" value={l.credit} onChange={(e) => setJvLines(jvLines.map((x, xi) => (xi === i ? { ...x, credit: e.target.value, debit: e.target.value ? "" : x.debit } : x)))} /></td>
                <td><input value={l.narration} onChange={(e) => setJvLines(jvLines.map((x, xi) => (xi === i ? { ...x, narration: e.target.value } : x)))} /></td>
                <td><button type="button" className="btn btn-small" onClick={() => setJvLines(jvLines.length > 2 ? jvLines.filter((_, xi) => xi !== i) : jvLines)}>Remove</button></td>
              </tr>
            ))}
            <tr className="total-row">
              <td colSpan={2}>Total {jvBalanced ? <span className="pos">✓ Balanced</span> : <span className="neg">✗ Difference {fmtMoney(Math.abs(jvTotals.debit - jvTotals.credit))}</span>}</td>
              <td className="num">{fmtMoney(jvTotals.debit)}</td>
              <td className="num">{fmtMoney(jvTotals.credit)}</td>
              <td colSpan={2}></td>
            </tr>
          </tbody>
        </table>
      </div>
      <button type="button" className="btn btn-small" style={{ marginTop: 8 }} onClick={() => setJvLines([...jvLines, { account_id: "", party_id: "", debit: "", credit: "", narration: "" }])}>+ Add Line</button>
      <div className="modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={() => setJvOpen(false)}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !jvBalanced} onClick={submitJV}>{busy ? "Posting…" : editingVoucherId ? "Save Changes" : "Post Voucher"}</button>
      </div>
    </Modal>
  );

  const dateFilter = (
    <div className="card no-print" style={{ padding: 12 }}>
      <DateRangeFilter from={props.from} to={props.to} />
    </div>
  );

  const ledgerCols: Column<Rec>[] = [
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "doc", label: "Voucher", value: (r) => s(r.voucher_number ?? r.number ?? r.doc_number), render: (r) => <span>{s(r.voucher_number ?? r.number ?? r.doc_number)}<div className="muted">{s(r.narration)}</div></span> },
    { key: "party", label: "Party", value: (r) => partyName(r.party_id) || s(r.party_name) },
    { key: "debit", label: "Debit", numeric: true, value: (r) => n(r.debit), render: (r) => (n(r.debit) ? fmtMoney(r.debit as number) : "—") },
    { key: "credit", label: "Credit", numeric: true, value: (r) => n(r.credit), render: (r) => (n(r.credit) ? fmtMoney(r.credit as number) : "—") },
    { key: "bal", label: "Balance", numeric: true, value: (r) => n(r.balance ?? r.running_balance), render: (r) => fmtMoney(n(r.balance ?? r.running_balance)) },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => {
        const voucherId = s(r.voucher_id);
        if (!voucherId) return null;
        const manual = s(r.source_type) === "manual" || !s(r.source_type);
        const link = manual ? `/ledger?tab=vouchers&view=${voucherId}&from=${props.from}&to=${props.to}` : sourceLink(r) ?? `/ledger?tab=vouchers&view=${voucherId}&from=${props.from}&to=${props.to}`;
        return (
          <span className="row-actions">
            <Link className="btn btn-small" href={`/ledger?tab=vouchers&view=${voucherId}&from=${props.from}&to=${props.to}`}>View</Link>
            <Link className="btn btn-small" href={link} title={manual ? "Open the voucher, then Edit its lines" : "Edit in its source module"}>Edit</Link>
            <Link className="btn btn-small" href={link} title={manual ? "Open the voucher, then Delete it" : "Delete in its source module"}>Delete</Link>
          </span>
        );
      },
    },
  ];

  const targetPicker = (tab: string) => (
    <div className="filter-bar">
      <FormField label="Account">
        <NavSelect value={props.ledgerTarget} onNavigate={(v) => router.push(`/ledger?tab=${tab}&target=${v}&from=${props.from}&to=${props.to}${props.fy ? `&fy=${props.fy}` : ""}`)}>
          <option value="">Select account…</option>
          {accountOptions.map((a) => <option key={a.id} value={a.id}>{a.label}</option>)}
        </NavSelect>
      </FormField>
      <FormField label="Or Party">
        <NavSelect value={props.parties.some((p) => s(p.id) === props.ledgerTarget) ? props.ledgerTarget : ""} onNavigate={(v) => router.push(`/ledger?tab=${tab}&target=${v}&from=${props.from}&to=${props.to}${props.fy ? `&fy=${props.fy}` : ""}`)}>
          <option value="">Select party…</option>
          {props.parties.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.name)}</option>)}
        </NavSelect>
      </FormField>
    </div>
  );

  /* ---------------- Tabs ---------------- */
  if (tab === "vouchers") {
    const cols: Column<Rec>[] = [
      { key: "number", label: "Voucher No.", value: (r) => s(r.number), render: (r) => <Link href={`/ledger?tab=vouchers&view=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.number)}</Link> },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "type", label: "Type", value: (r) => VOUCHER_TYPES[s(r.type)] ?? s(r.type) },
      { key: "narration", label: "Narration", value: (r) => s(r.narration) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount ?? r.total ?? r.total_debit), render: (r) => fmtMoney(n(r.amount ?? r.total ?? r.total_debit)) },
      { key: "source", label: "Source", value: (r) => s(r.source_type) || "manual", render: (r) => { const link = sourceLink(r); return link ? <Link href={link}>{s(r.source_type)}</Link> : <span>{s(r.source_type) || "manual"}</span>; } },
      { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
      {
        key: "actions", label: "Actions", sortable: false,
        render: (r) => {
          const manual = s(r.source_type) === "manual" || !s(r.source_type);
          const cancelled = s(r.status) === "cancelled";
          const link = sourceLink(r);
          return (
            <span className="row-actions">
              <Link className="btn btn-small" href={`/ledger?tab=vouchers&view=${s(r.id)}&from=${props.from}&to=${props.to}`}>View</Link>
              <Link className="btn btn-small" href={`/ledger/voucher/${s(r.id)}/print`}>Print</Link>
              {!cancelled && manual && props.canEdit && (
                <Link className="btn btn-small" href={`/ledger?tab=vouchers&view=${s(r.id)}&from=${props.from}&to=${props.to}`} title="Open the voucher, then Edit its lines">Edit</Link>
              )}
              {!cancelled && manual && props.canCancel && (
                <button type="button" className="btn btn-small" disabled={busy} onClick={() => { setCancelReason(""); setCancelTarget(r); }}>Delete</button>
              )}
              {!cancelled && !manual && link && <Link className="btn btn-small" href={link} title="Edit in its source module">Edit</Link>}
              {!cancelled && !manual && link && <Link className="btn btn-small" href={link} title="Delete in its source module">Delete</Link>}
            </span>
          );
        },
      },
    ];
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Vouchers</h2>
            <div className="spacer">
              <NavSelect className="inp" style={{ width: "auto" }} value={props.vType} onNavigate={(v) => router.push(`/ledger?tab=vouchers&vtype=${v}&from=${props.from}&to=${props.to}`)} ariaLabel="Voucher type filter">
                <option value="">All types</option>
                {Object.entries(VOUCHER_TYPES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </NavSelect>
              {props.canAdd && <button type="button" className="btn btn-primary" onClick={openNewJV}>+ New Journal Voucher</button>}
            </div>
          </div>
          <p className="note">Manual vouchers can be edited (lines, date, narration) and deleted here. System vouchers (from sales, purchases, payments) link to their source document for Edit/Delete so stock and ledger reverse correctly.</p>
          <DataTable rows={props.vouchers} columns={cols} exportName="vouchers" canExport={props.canExport} emptyText="No vouchers in this period." />
        </div>

        {jvModal}
        {voucherModal}
        {cancelDialog}
      </div>
    );
  }

  if (tab === "ledger") {
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Account / Party Ledger</h2>
            <div className="spacer"><PrintButton label="Print Ledger" /></div>
          </div>
          {targetPicker("ledger")}
          {props.ledgerTarget ? (
            <>
              <div className="stat-grid">
                <div className="stat-card"><div className="stat-label">Opening Balance</div><div className="stat-value">Rs {fmtMoney(props.ledgerOpening)}</div></div>
                <div className="stat-card"><div className="stat-label">Closing Balance</div><div className="stat-value">Rs {fmtMoney(props.ledgerClosing)}</div></div>
              </div>
              <DataTable rows={props.accountLedger} columns={ledgerCols} exportName="account-ledger" canExport={props.canExport} emptyText="No entries for this account/party in the selected period." />
            </>
          ) : (
            <EmptyState text="Select an account or a party to see its ledger with running balance." />
          )}
        </div>
      </div>
    );
  }

  if (tab === "tb") {
    const totalDebit = props.tbTotals ? n(props.tbTotals.debit ?? props.tbTotals.total_debit) : props.tbRows.reduce((a, r) => a + n(r.debit), 0);
    const totalCredit = props.tbTotals ? n(props.tbTotals.credit ?? props.tbTotals.total_credit) : props.tbRows.reduce((a, r) => a + n(r.credit), 0);
    const cols: Column<Rec>[] = [
      { key: "code", label: "Code", value: (r) => s(r.code) },
      { key: "name", label: "Account", value: (r) => s(r.name ?? r.account_name), render: (r) => <Link href={`/ledger?tab=ledger&target=${s(r.id ?? r.account_id)}&from=${props.from}&to=${props.to}`}>{s(r.name ?? r.account_name)}</Link> },
      { key: "type", label: "Type", value: (r) => s(r.type ?? r.account_type) },
      { key: "debit", label: "Debit", numeric: true, value: (r) => n(r.debit), render: (r) => (n(r.debit) ? fmtMoney(r.debit as number) : "—") },
      { key: "credit", label: "Credit", numeric: true, value: (r) => n(r.credit), render: (r) => (n(r.credit) ? fmtMoney(r.credit as number) : "—") },
    ];
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Trial Balance</h2>
            <div className="spacer"><PrintButton label="Print Trial Balance" /></div>
          </div>
          <DataTable
            rows={props.tbRows}
            columns={cols}
            exportName="trial-balance"
            canExport={props.canExport}
            emptyText="No account balances in this period."
            footer={
              <tfoot>
                <tr className="total-row">
                  <td colSpan={3}>Total {Math.abs(totalDebit - totalCredit) < 0.01 ? <span className="pos">✓ Balanced</span> : <span className="neg">✗ Out by {fmtMoney(Math.abs(totalDebit - totalCredit))}</span>}</td>
                  <td className="num">{fmtMoney(totalDebit)}</td>
                  <td className="num">{fmtMoney(totalCredit)}</td>
                </tr>
              </tfoot>
            }
          />
        </div>
      </div>
    );
  }

  if (tab === "pl") {
    if (!props.seeProfit) {
      return <div className="card"><EmptyState text="Profit figures are hidden for your role." /></div>;
    }
    const pl = props.pl;
    const otherIncome = pickArr<Rec>(pl, "other_income").map((r) => ({
      name: s((r.account as Rec | undefined)?.name ?? r.name ?? "Other Income"),
      amount: n(r.amount),
    }));
    const expenses = pickArr<Rec>(pl, "expenses").map((r) => ({
      name: s((r.account as Rec | undefined)?.name ?? r.name ?? "Expense"),
      amount: n(r.amount),
    }));
    const rowCols: Column<Rec>[] = [
      { key: "name", label: "Head", value: (r) => s(r.name) },
      { key: "amount", label: "Amount", numeric: true, value: (r) => n(r.amount), render: (r) => fmtMoney(r.amount as number) },
    ];
    const net = n(pl.net_profit);
    return (
      <div>
        {dateFilter}
        <div className="card">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Profit &amp; Loss — {fmtDate(props.from)} to {fmtDate(props.to)}</h2>
            <div className="spacer"><PrintButton label="Print P&L" /></div>
          </div>
          <PrintShell title="Profit & Loss">
            <h3>Sales</h3>
            <div className="totals-box">
              <div className="t-row"><span>Gross Sales</span><span>{fmtMoney(n(pl.sales_gross))}</span></div>
              <div className="t-row"><span>Less: Sales Returns</span><span>- {fmtMoney(n(pl.sales_returns))}</span></div>
              <div className="t-row"><span>Less: Discounts Allowed</span><span>- {fmtMoney(n(pl.discounts_allowed))}</span></div>
              <div className="t-row grand"><span>Net Sales</span><span>Rs {fmtMoney(n(pl.net_sales))}</span></div>
              <div className="t-row"><span>Cost of Goods Sold</span><span>- {fmtMoney(n(pl.cogs))}</span></div>
              <div className="t-row grand"><span>Gross Profit</span><span>Rs {fmtMoney(n(pl.gross_profit))}</span></div>
            </div>
            {otherIncome.length > 0 && (
              <>
                <h3 style={{ marginTop: 16 }}>Other Income</h3>
                <DataTable rows={otherIncome} columns={rowCols} exportName="pl-other-income" canExport={props.canExport} pageSize={50} />
                <div className="totals-box" style={{ marginTop: 10 }}>
                  <div className="t-row"><span>Total Other Income</span><span>+ {fmtMoney(n(pl.total_other_income))}</span></div>
                </div>
              </>
            )}
            <h3 style={{ marginTop: 16 }}>Expenses</h3>
            {expenses.length ? <DataTable rows={expenses} columns={rowCols} exportName="pl-expenses" canExport={props.canExport} pageSize={50} /> : <EmptyState text="No expenses in this period." />}
            <div className="totals-box" style={{ marginTop: 10 }}>
              <div className="t-row"><span>Total Expenses</span><span>- {fmtMoney(n(pl.total_expenses))}</span></div>
              <div className="t-row grand"><span>Net Profit</span><span className={net >= 0 ? "pos" : "neg"}>Rs {fmtMoney(net)}</span></div>
            </div>
          </PrintShell>
        </div>
      </div>
    );
  }

  if (tab === "bs") {
    const section = (title: string, rows: Rec[]) => (
      <div key={title}>
        <h3 style={{ marginTop: 14 }}>{title}</h3>
        {rows.length ? (
          <table className="print-table">
            <tbody>
              {rows.map((r, i) => (
                <tr key={s(r.id) || i}>
                  <td>{s(r.name ?? r.account_name ?? r.head)}</td>
                  <td className="num">{fmtMoney(r.amount as number)}</td>
                </tr>
              ))}
              <tr><td><b>Total {title}</b></td><td className="num"><b>{fmtMoney(rows.reduce((a, r) => a + n(r.amount), 0))}</b></td></tr>
            </tbody>
          </table>
        ) : (
          <EmptyState text={`No ${title.toLowerCase()} balances.`} />
        )}
      </div>
    );
    const bsA = (props.bs.assets ?? {}) as Rec;
    const bsL = (props.bs.liabilities ?? {}) as Rec;
    const bsE = (props.bs.equity ?? {}) as Rec;
    const bankRows = pickArr<Rec>(bsA, "banks").map((r) => ({
      name: `Bank — ${s((r.bank as Rec | undefined)?.bank_name ?? "Bank")} (${s((r.bank as Rec | undefined)?.account_no)})`,
      amount: n(r.balance),
    }));
    const assets: Rec[] = [
      { name: "Cash in Hand", amount: n(bsA.cash) },
      ...bankRows,
      { name: "Accounts Receivable (Customers)", amount: n(bsA.receivable) },
      { name: "Inventory (Stock)", amount: n(bsA.inventory) },
      { name: "Cheques Receivable", amount: n(bsA.cheques_receivable) },
      { name: "Employee Advances", amount: n(bsA.employee_advances) },
      { name: "GST Input Tax", amount: n(bsA.gst_input) },
    ].filter((r) => n(r.amount) !== 0);
    const liabilities: Rec[] = [
      { name: "Accounts Payable (Suppliers)", amount: n(bsL.payable) },
      { name: "Cheques Payable", amount: n(bsL.cheques_payable) },
      { name: "Salary Payable", amount: n(bsL.salary_payable) },
      { name: "GST Payable", amount: n(bsL.gst_payable) },
    ].filter((r) => n(r.amount) !== 0);
    const equity: Rec[] = [
      { name: "Capital", amount: n(bsE.capital) },
      { name: "Retained Earnings", amount: n(bsE.retained_earnings) },
      { name: "Current Period Profit", amount: n(bsE.current_profit) },
    ].filter((r) => n(r.amount) !== 0);
    const totalAssets = n(bsA.total);
    const totalLE = n(props.bs.total_liabilities_equity);
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Balance Sheet</h2>
          <div className="spacer"><PrintButton label="Print Balance Sheet" /></div>
        </div>
        <form method="get" className="filter-bar">
          <input type="hidden" name="tab" value="bs" />
          <FormField label="As of date"><input type="date" name="asof" defaultValue={props.asOf} /></FormField>
          <button type="submit" className="btn btn-small btn-primary">Show</button>
        </form>
        <PrintShell title={`Balance Sheet as of ${fmtDate(props.asOf)}`}>
          {section("Assets", assets)}
          {section("Liabilities", liabilities)}
          {section("Equity", equity)}
          <div className="totals-box" style={{ marginTop: 12 }}>
            <div className="t-row"><span>Total Assets</span><span>Rs {fmtMoney(totalAssets)}</span></div>
            <div className="t-row"><span>Total Liabilities + Equity</span><span>Rs {fmtMoney(totalLE)}</span></div>
            <div className="t-row grand"><span>{Math.abs(totalAssets - totalLE) < 0.01 ? "✓ Balanced" : `Difference ${fmtMoney(Math.abs(totalAssets - totalLE))}`}</span><span></span></div>
          </div>
        </PrintShell>
      </div>
    );
  }

  if (tab === "yearly") {
    const months = asRows<Rec>(props.yearly.months ?? props.yearly.monthly ?? []);
    const lines = pickArr<Rec>(props.yearly, "lines", "entries");
    const opening = n(props.yearly.opening_balance ?? props.yearly.opening);
    const closing = props.yearly.closing_balance !== undefined ? n(props.yearly.closing_balance) : n(props.yearly.closing);
    const monthCols: Column<Rec>[] = [
      { key: "month", label: "Month", value: (r) => s(r.month), render: (r) => monthLabel(s(r.month)) },
      { key: "debit", label: "Debit", numeric: true, value: (r) => n(r.debit), render: (r) => fmtMoney(r.debit as number) },
      { key: "credit", label: "Credit", numeric: true, value: (r) => n(r.credit), render: (r) => fmtMoney(r.credit as number) },
      { key: "bal", label: "Closing Balance", numeric: true, value: (r) => n(r.balance ?? r.closing_balance), render: (r) => fmtMoney(n(r.balance ?? r.closing_balance)) },
    ];
    const now = new Date();
    const curFyStart = now.getMonth() + 1 >= props.fyStartMonth ? now.getFullYear() : now.getFullYear() - 1;
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Yearly Ledger</h2>
          <div className="spacer"><PrintButton label="Print Yearly Ledger" /></div>
        </div>
        <div className="filter-bar">
          <FormField label="Financial Year (start year)">
            <NavSelect value={props.fy || String(curFyStart)} onNavigate={(v) => router.push(`/ledger?tab=yearly&target=${props.ledgerTarget}&fy=${v}`)}>
              {[curFyStart - 2, curFyStart - 1, curFyStart, curFyStart + 1].map((y) => (
                <option key={y} value={y}>FY {y}–{String(y + 1).slice(2)}</option>
              ))}
            </NavSelect>
          </FormField>
        </div>
        {targetPicker("yearly")}
        {props.ledgerTarget ? (
          <>
            <div className="stat-grid">
              <div className="stat-card"><div className="stat-label">Opening Balance</div><div className="stat-value">Rs {fmtMoney(opening)}</div></div>
              <div className="stat-card"><div className="stat-label">Closing Balance</div><div className="stat-value">Rs {fmtMoney(closing)}</div></div>
            </div>
            <h3>Month-wise Summary</h3>
            {months.length ? <DataTable rows={months} columns={monthCols} exportName="yearly-ledger-months" canExport={props.canExport} /> : <EmptyState text="No month-wise data returned for this year." />}
            {lines.length > 0 && (
              <>
                <h3 style={{ marginTop: 14 }}>Full Year Entries</h3>
                <DataTable rows={lines} columns={ledgerCols} exportName="yearly-ledger" canExport={props.canExport} pageSize={50} />
              </>
            )}
          </>
        ) : (
          <EmptyState text="Select an account or party to see its yearly ledger." />
        )}
      </div>
    );
  }

  if (tab === "periods") {
    const now = new Date();
    const fyStartYear = now.getMonth() + 1 >= props.fyStartMonth ? now.getFullYear() : now.getFullYear() - 1;
    const months: { year: number; month: number; ym: string }[] = [];
    for (let i = 0; i < 12; i++) {
      const m0 = props.fyStartMonth - 1 + i;
      const year = fyStartYear + Math.floor(m0 / 12);
      const month = (m0 % 12) + 1;
      months.push({ year, month, ym: `${year}-${String(month).padStart(2, "0")}` });
    }
    const lockedOf = (year: number, month: number) =>
      props.periods.some((p) => n(p.year) === year && n(p.month) === month && Boolean(p.locked));
    return (
      <div className="card">
        {banners}
        <h2>Periods &amp; Financial Year</h2>
        <p className="note">
          Financial year starts in month {props.fyStartMonth} (change in Settings). Locked periods reject new postings;
          only Admin can unlock. Current FY: {fyStartYear}–{String(fyStartYear + 1).slice(2)}.
        </p>
        <div className="table-scroll">
          <table className="data-table">
            <thead><tr><th>Month</th><th>Status</th><th>Action</th></tr></thead>
            <tbody>
              {months.map((m) => {
                const locked = lockedOf(m.year, m.month);
                return (
                  <tr key={m.ym}>
                    <td>{monthLabel(m.ym)}</td>
                    <td>{locked ? <span className="badge badge-red">Locked</span> : <span className="badge badge-green">Open</span>}</td>
                    <td>
                      {props.isAdmin ? (
                        <button
                          type="button" className="btn btn-small" disabled={busy}
                          onClick={async () => {
                            setBusy(true); setError(null);
                            const res = (await togglePeriodLockAction(m.year, m.month, !locked)) as unknown as ActionResult;
                            setBusy(false);
                            if (res.ok) { toast(locked ? "Period unlocked." : "Period locked."); router.refresh(); }
                            else setError(errText(res, "Could not change the period lock."));
                          }}
                        >
                          {locked ? "Unlock" : "Lock"}
                        </button>
                      ) : (
                        <span className="muted">Admin only</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <h3 style={{ marginTop: 18 }}>Year-End Closing</h3>
        <p className="note">Moves income/expense balances to Retained Earnings and locks the year. Balances carry forward automatically.</p>
        <button
          type="button" className="btn btn-danger" disabled={busy || !props.isAdmin}
          onClick={async () => {
            if (!window.confirm(`Run year-end closing for FY ${fyStartYear}–${String(fyStartYear + 1).slice(2)}? This locks the year.`)) return;
            setBusy(true); setError(null);
            const res = (await yearEndClosingAction(`${fyStartYear}-${String(fyStartYear + 1).slice(2)}`)) as unknown as ActionResult;
            setBusy(false);
            if (res.ok) { toast("Year-end closing posted."); router.refresh(); }
            else setError(errText(res, "Year-end closing failed."));
          }}
        >
          Run Year-End Closing (FY {fyStartYear}–{String(fyStartYear + 1).slice(2)})
        </button>
        {!props.isAdmin && <p className="note">Only Admin can run year-end closing.</p>}
      </div>
    );
  }

  /* Chart of Accounts (default) */
  const typeGroups = ["asset", "liability", "equity", "income", "expense"];
  const accCols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code) },
    { key: "name", label: "Account", value: (r) => s(r.name ?? r.account_name), render: (r) => <Link href={`/ledger?tab=ledger&target=${s(r.id ?? r.account_id)}&from=${props.from}&to=${props.to}`}>{s(r.name ?? r.account_name)}</Link> },
    { key: "group", label: "Group", value: (r) => s(r.group_name) },
    { key: "debit", label: "Debit", numeric: true, value: (r) => n(r.debit), render: (r) => (n(r.debit) ? fmtMoney(r.debit as number) : "—") },
    { key: "credit", label: "Credit", numeric: true, value: (r) => n(r.credit), render: (r) => (n(r.credit) ? fmtMoney(r.credit as number) : "—") },
    { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => r.is_system ? <span className="muted">System</span> : (
        <span className="row-actions">
          {props.canEdit && (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => { setAccForm({ id: s(r.id ?? r.account_id), code: s(r.code), name: s(r.name ?? r.account_name), type: s(r.type ?? r.account_type) || "expense", group_name: s(r.group_name), active: r.active !== false }); setAccOpen(true); }}>Edit</button>
          )}
          {props.canCancel && (
            <button type="button" className="btn btn-small" disabled={busy} onClick={() => setDeleteAccTarget(r)}>Delete</button>
          )}
        </span>
      ),
    },
  ];
  return (
    <div>
      {dateFilter}
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Chart of Accounts</h2>
          <div className="spacer">
            <PrintButton label="Print Chart" />
            {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => { setAccForm({ id: "", code: "", name: "", type: "expense", group_name: "", active: true }); setAccOpen(true); }}>+ Add Account</button>}
          </div>
        </div>
        {!props.seeLedger && <p className="note">Ledger figures are restricted for your role; balances may be hidden by the server.</p>}
        {typeGroups.map((t) => {
          const rows = props.accounts.filter((a) => s(a.type ?? a.account_type) === t);
          if (!rows.length) return null;
          return (
            <div key={t} style={{ marginBottom: 16 }}>
              <h3 style={{ textTransform: "capitalize" }}>{t === "asset" ? "Assets" : t === "liability" ? "Liabilities" : t === "equity" ? "Equity" : t === "income" ? "Income" : "Expenses"}</h3>
              <DataTable rows={rows} columns={accCols} exportName={`accounts-${t}`} canExport={props.canExport} pageSize={50} emptyText="No accounts." />
            </div>
          );
        })}
        {props.accounts.length === 0 && <EmptyState text="No accounts loaded. Accounts are seeded at setup (1001 Cash, 1010 Receivable, 4001 Sales, …)." />}
      </div>

      <Modal open={accOpen} onClose={() => setAccOpen(false)} title={s(accForm.id) ? "Edit Account" : "Add Account"}>
        {error && <div className="error">{error}</div>}
        <div className="form-grid">
          <FormField label="Account Code" required><input value={s(accForm.code)} onChange={(e) => setAccForm({ ...accForm, code: e.target.value })} placeholder="e.g. 5112" /></FormField>
          <FormField label="Account Name" required><input value={s(accForm.name)} onChange={(e) => setAccForm({ ...accForm, name: e.target.value })} /></FormField>
          <FormField label="Type" required>
            <select value={s(accForm.type)} onChange={(e) => setAccForm({ ...accForm, type: e.target.value })}>
              <option value="asset">Asset</option>
              <option value="liability">Liability</option>
              <option value="equity">Equity</option>
              <option value="income">Income</option>
              <option value="expense">Expense</option>
            </select>
          </FormField>
          <FormField label="Group"><input value={s(accForm.group_name)} onChange={(e) => setAccForm({ ...accForm, group_name: e.target.value })} /></FormField>
        </div>
        <label className="check-row"><input type="checkbox" checked={accForm.active !== false} onChange={(e) => setAccForm({ ...accForm, active: e.target.checked })} /> Active</label>
        <div className="modal-foot">
          <button type="button" className="btn" disabled={busy} onClick={() => setAccOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !s(accForm.name).trim() || !s(accForm.code).trim()} onClick={submitAccount}>{busy ? "Saving…" : "Save Account"}</button>
        </div>
      </Modal>
      {jvModal}
      {voucherModal}
      {cancelDialog}
      <ConfirmDialog
        open={Boolean(deleteAccTarget)}
        title="Delete Account"
        message={`Delete account ${s(deleteAccTarget?.code)} — ${s(deleteAccTarget?.name ?? deleteAccTarget?.account_name)}? Blocked if ledger entries, a bank account or expenses use it.`}
        confirmLabel="Delete Account"
        busy={busy}
        onCancel={() => setDeleteAccTarget(null)}
        onConfirm={async () => {
          if (!deleteAccTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteMasterAction("accounts", s(deleteAccTarget.id ?? deleteAccTarget.account_id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Account deleted."); setDeleteAccTarget(null); router.refresh(); }
          else setError(errText(res, "Could not delete the account."));
        }}
      />
    </div>
  );
}
