"use client";

import { toast } from "@/components/Toast";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { payCommissionAction, saveSalesmanAction } from "@/app/actions/salesmen";
import { BarChart, CHART_COLORS } from "@/components/Charts";
import { DataTable, type Column } from "@/components/DataTable";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { deleteMasterAction } from "@/app/actions/editdelete";
import { NavSelect } from "@/components/NavSelect";
import { BankAccountPicker, type BankOption } from "@/components/Pickers";
import { StatCard, StatusBadge } from "@/components/Bits";
import { fmtDate, fmtMoney } from "@/components/format";
import { asRows, errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

function emptySalesman(): Rec {
  return {
    id: "", code: "", name: "", employee_id: "", phone: "", areas: "",
    sales_target: "", recovery_target: "", commission_pct: "", commission_on: "sales", status: "active",
  };
}

export default function SalesmenClient(props: {
  salesmen: Rec[];
  employees: Rec[];
  banks: Rec[];
  report: Rec;
  salesmanId: string;
  from: string;
  to: string;
  canAdd: boolean;
  canEdit: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Rec>(emptySalesman());
  const [payOpen, setPayOpen] = useState(false);
  const [payAmount, setPayAmount] = useState("");
  const [payMode, setPayMode] = useState<"cash" | "bank">("cash");
  const [payBank, setPayBank] = useState("");
  const [delTarget, setDelTarget] = useState<Rec | null>(null);

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );
  const bankOptions: BankOption[] = props.banks.map((b) => ({ id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no) }));
  const empName = (id: unknown) => s(props.employees.find((e) => s(e.id) === s(id))?.name) || "—";
  const selected = props.salesmen.find((x) => s(x.id) === props.salesmanId);

  const openSalesman = (sm?: Rec) => {
    setError(null);
    setForm(sm ? { ...emptySalesman(), ...sm } : emptySalesman());
    setOpen(true);
  };

  const submit = async () => {
    setBusy(true); setError(null);
    const res = (await saveSalesmanAction({
      id: s(form.id) || undefined,
      code: s(form.code).trim() || undefined,
      name: s(form.name).trim(),
      employee_id: s(form.employee_id) || null,
      phone: s(form.phone).trim() || null,
      areas: s(form.areas).trim() || null,
      sales_target: n(form.sales_target),
      recovery_target: n(form.recovery_target),
      commission_pct: n(form.commission_pct),
      commission_on: s(form.commission_on),
      status: s(form.status),
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Salesman saved."); setOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save the salesman."));
  };

  const cols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code) },
    { key: "name", label: "Salesman", value: (r) => s(r.name), render: (r) => <Link href={`/salesmen?salesman=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.name)}</Link> },
    { key: "employee", label: "Linked Employee", value: (r) => empName(r.employee_id) },
    { key: "phone", label: "Phone", value: (r) => s(r.phone) },
    { key: "areas", label: "Areas", value: (r) => s(r.areas) },
    { key: "starget", label: "Sales Target", numeric: true, value: (r) => n(r.sales_target), render: (r) => fmtMoney(r.sales_target as number) },
    { key: "rtarget", label: "Recovery Target", numeric: true, value: (r) => n(r.recovery_target), render: (r) => fmtMoney(r.recovery_target as number) },
    { key: "comm", label: "Commission", value: (r) => `${n(r.commission_pct)}% on ${s(r.commission_on)}` },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/salesmen?salesman=${s(r.id)}&from=${props.from}&to=${props.to}`}>Report</Link>
          {props.canEdit && <button type="button" className="btn btn-small" disabled={busy} onClick={() => openSalesman(r)}>Edit</button>}
          {props.canEdit && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDelTarget(r)}>Delete</button>}
        </span>
      ),
    },
  ];

  const rep = props.report;
  const salesTotal = n(rep.net_sales ?? rep.sales_total ?? rep.sales);
  const collectionsTotal = n(rep.collections ?? rep.collections_total);
  const outstanding = n(rep.outstanding ?? rep.total_outstanding);
  const salesTarget = n(rep.sales_target ?? selected?.sales_target);
  const recoveryTarget = n(rep.recovery_target ?? selected?.recovery_target);
  const commissionDue = n(rep.commission);
  const commissionBase = n(rep.commission_base);
  const byParty = asRows<Rec>(rep.by_party ?? []);
  const outstandingRows = asRows<Rec>(rep.outstanding_rows ?? []);

  const targetData = [
    { label: "Sales", target: salesTarget, achieved: salesTotal },
    { label: "Recovery", target: recoveryTarget, achieved: collectionsTotal },
  ];

  return (
    <div>
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Salesmen</h2>
          <div className="spacer">{props.canAdd && <button type="button" className="btn btn-primary" onClick={() => openSalesman()}>+ Add Salesman</button>}</div>
        </div>
        <DataTable rows={props.salesmen} columns={cols} exportName="salesmen" canExport={props.canExport} emptyText="No salesmen yet." />
      </div>

      <div className="card">
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Salesman Report{selected ? ` — ${s(selected.name)}` : ""}</h2>
          <div className="spacer">
            {selected && props.canAdd && <button type="button" className="btn btn-primary" onClick={() => { setPayAmount(String(commissionDue || "")); setPayOpen(true); }}>Pay Commission</button>}
          </div>
        </div>
        <div className="filter-bar">
          <FormField label="Salesman">
            <NavSelect value={props.salesmanId} onNavigate={(v) => router.push(`/salesmen?salesman=${v}&from=${props.from}&to=${props.to}`)}>
              <option value="">Select salesman…</option>
              {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
            </NavSelect>
          </FormField>
        </div>
        <DateRangeFilter from={props.from} to={props.to} />
        {selected ? (
          <>
            <div className="stat-grid" style={{ marginTop: 12 }}>
              <StatCard label="Net Sales (period)" value={`Rs ${fmtMoney(salesTotal)}`} sub={`${n(rep.invoice_count)} invoice(s), gross Rs ${fmtMoney(n(rep.sales_gross))}`} tone="green" href={`/sales?salesman=${props.salesmanId}&from=${props.from}&to=${props.to}`} />
              <StatCard label="Collections (period)" value={`Rs ${fmtMoney(collectionsTotal)}`} tone="green" href="/recovery?tab=history" />
              <StatCard label="Outstanding (his customers)" value={`Rs ${fmtMoney(outstanding)}`} tone="amber" href={`/recovery?salesman=${props.salesmanId}`} />
              <StatCard label="Commission Due" value={`Rs ${fmtMoney(commissionDue)}`} sub={`${n(selected.commission_pct)}% on ${s(selected.commission_on)}`} />
            </div>
            <div className="grid-2">
              <div className="card" style={{ margin: 0 }}>
                <h3>Target vs Achievement</h3>
                <BarChart data={targetData} series={[{ key: "target", label: "Target", color: CHART_COLORS.AMBER }, { key: "achieved", label: "Achieved", color: CHART_COLORS.TEAL }]} />
                <p className="note">
                  Sales: {salesTarget ? `${Math.round((salesTotal / salesTarget) * 100)}%` : "—"} · Recovery: {recoveryTarget ? `${Math.round((collectionsTotal / recoveryTarget) * 100)}%` : "—"}
                </p>
              </div>
              <div className="card" style={{ margin: 0 }}>
                <h3>Commission Statement</h3>
                <div className="totals-box">
                  <div className="t-row"><span>Commission base ({s(selected.commission_on) === "sales" ? "net sales" : "collections"})</span><span>{fmtMoney(commissionBase)}</span></div>
                  <div className="t-row"><span>Rate</span><span>{n(selected.commission_pct)}%</span></div>
                  <div className="t-row grand"><span>Commission due (period)</span><span>Rs {fmtMoney(commissionDue)}</span></div>
                </div>
                <p className="note" style={{ marginTop: 8 }}>Use Pay Commission above to record the payment for this period.</p>
              </div>
            </div>
            {byParty.length > 0 && (
              <>
                <h3 style={{ marginTop: 14 }}>Sales by Customer</h3>
                <DataTable rows={byParty} columns={[
                  { key: "party", label: "Customer", value: (r) => s(r.party_name), render: (r) => <Link href={`/parties/${s(r.party_id)}?tab=recovery`}>{s(r.party_name)}</Link> },
                  { key: "sales", label: "Sales (period)", numeric: true, value: (r) => n(r.sales), render: (r) => fmtMoney(r.sales as number) },
                  { key: "pending", label: "Pending", numeric: true, value: (r) => n(r.pending), render: (r) => fmtMoney(r.pending as number) },
                ]} exportName="salesman-by-customer" canExport={props.canExport} pageSize={10} />
              </>
            )}
            {outstandingRows.length > 0 && (
              <>
                <h3 style={{ marginTop: 14 }}>Outstanding Invoices</h3>
                <DataTable rows={outstandingRows} columns={[
                  { key: "number", label: "Invoice", value: (r) => s(r.invoice_number), render: (r) => <Link href={`/sales?view=${s(r.invoice_id)}`}>{s(r.invoice_number)}</Link> },
                  { key: "party", label: "Customer", value: (r) => s(r.party_name), render: (r) => <Link href={`/parties/${s(r.party_id)}?tab=recovery`}>{s(r.party_name)}</Link> },
                  { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
                  { key: "due", label: "Due Date", value: (r) => s(r.due_date), render: (r) => fmtDate(s(r.due_date)) },
                  { key: "pending", label: "Pending", numeric: true, value: (r) => n(r.pending), render: (r) => fmtMoney(r.pending as number) },
                  { key: "overdue", label: "Overdue Days", numeric: true, value: (r) => n(r.overdue_days), render: (r) => <span className={n(r.overdue_days) > 0 ? "neg" : ""}>{n(r.overdue_days)}</span> },
                ]} exportName="salesman-outstanding" canExport={props.canExport} pageSize={10} />
              </>
            )}
          </>
        ) : (
          <p className="note">Select a salesman to see sales, collections, outstanding, targets and commission.</p>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title={s(form.id) ? "Edit Salesman" : "Add Salesman"} size="wide">
        {error && <div className="error">{error}</div>}
        <div className="form-grid">
          <FormField label="Code" hint="Leave blank to auto-generate"><input value={s(form.code)} onChange={(e) => setForm({ ...form, code: e.target.value })} /></FormField>
          <FormField label="Name" required><input value={s(form.name)} onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
          <FormField label="Linked Employee">
            <select value={s(form.employee_id)} onChange={(e) => setForm({ ...form, employee_id: e.target.value })}>
              <option value="">None</option>
              {props.employees.map((e) => <option key={s(e.id)} value={s(e.id)}>{s(e.name)}</option>)}
            </select>
          </FormField>
          <FormField label="Phone"><input value={s(form.phone)} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></FormField>
          <FormField label="Assigned Areas"><input value={s(form.areas)} onChange={(e) => setForm({ ...form, areas: e.target.value })} placeholder="e.g. Saddar, Clifton" /></FormField>
          <FormField label="Monthly Sales Target (Rs)"><input type="number" min="0" step="0.01" value={s(form.sales_target)} onChange={(e) => setForm({ ...form, sales_target: e.target.value })} /></FormField>
          <FormField label="Monthly Recovery Target (Rs)"><input type="number" min="0" step="0.01" value={s(form.recovery_target)} onChange={(e) => setForm({ ...form, recovery_target: e.target.value })} /></FormField>
          <FormField label="Commission %"><input type="number" min="0" step="0.01" value={s(form.commission_pct)} onChange={(e) => setForm({ ...form, commission_pct: e.target.value })} /></FormField>
          <FormField label="Commission On">
            <select value={s(form.commission_on)} onChange={(e) => setForm({ ...form, commission_on: e.target.value })}>
              <option value="sales">Sales</option>
              <option value="recovery">Recovery (collections)</option>
            </select>
          </FormField>
          <FormField label="Status">
            <select value={s(form.status)} onChange={(e) => setForm({ ...form, status: e.target.value })}>
              <option value="active">Active</option>
              <option value="inactive">Inactive</option>
            </select>
          </FormField>
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !s(form.name).trim()} onClick={submit}>{busy ? "Saving…" : "Save Salesman"}</button>
        </div>
      </Modal>

      <Modal open={payOpen} onClose={() => setPayOpen(false)} title={`Pay Commission — ${s(selected?.name)}`}>
        {error && <div className="error">{error}</div>}
        <p className="note">Commission due (period): Rs {fmtMoney(commissionDue)}. Payment posts Dr Commission Expense / Cr Cash or Bank.</p>
        <div className="form-grid">
          <FormField label="Amount (Rs)" required><input type="number" min="0" step="0.01" value={payAmount} onChange={(e) => setPayAmount(e.target.value)} /></FormField>
          <FormField label="Pay From" required>
            <select value={payMode} onChange={(e) => setPayMode(e.target.value as "cash" | "bank")}>
              <option value="cash">Cash</option>
              <option value="bank">Bank</option>
            </select>
          </FormField>
          {payMode === "bank" && <FormField label="Bank Account" required><BankAccountPicker banks={bankOptions} value={payBank} onChange={setPayBank} /></FormField>}
        </div>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setPayOpen(false)}>Cancel</button>
          <button
            type="button" className="btn btn-primary" disabled={busy || !(Number(payAmount) > 0) || (payMode === "bank" && !payBank)}
            onClick={async () => {
              setBusy(true); setError(null);
              const res = (await payCommissionAction(props.salesmanId, Number(payAmount), payMode, payMode === "bank" ? payBank : undefined)) as unknown as ActionResult;
              setBusy(false);
              if (res.ok) { toast("Commission paid."); setPayOpen(false); router.refresh(); }
              else setError(errText(res, "Could not pay commission."));
            }}
          >
            {busy ? "Paying…" : "Pay Commission"}
          </button>
        </div>
      </Modal>
      <ConfirmDialog
        open={Boolean(delTarget)}
        title={`Delete Salesman — ${s(delTarget?.name)}`}
        message="Delete this salesman? If he has sales, recovery or commission history, deletion will be blocked — set him Inactive instead."
        confirmLabel="Delete"
        busy={busy}
        onCancel={() => setDelTarget(null)}
        onConfirm={async () => {
          if (!delTarget || busy) return;
          setBusy(true); setError(null);
          const res = (await deleteMasterAction("salesmen", s(delTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Salesman deleted."); setDelTarget(null); router.refresh(); }
          else { setDelTarget(null); setError(errText(res, "Could not delete the salesman.")); }
        }}
      />
    </div>
  );
}
