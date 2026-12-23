"use client";

import { toast } from "@/components/Toast";
import { NavSelect } from "@/components/NavSelect";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { deactivatePartyAction, savePartyAction } from "@/app/actions/parties";
import { deleteMasterAction } from "@/app/actions/editdelete";
import { openingBalancesAction } from "@/app/actions/settings";
import { EmptyState, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

const TYPE_LABELS: Record<string, string> = { customer: "Customer", dealer: "Dealer", supplier: "Supplier", both: "Both" };

function emptyParty(): Rec {
  return {
    id: "", code: "", name: "", business_name: "", type: "customer", city: "", area: "",
    address: "", phone: "", whatsapp: "", contact_person: "", cnic_ntn: "",
    credit_limit: "", credit_days: "30", price_level: "retail", salesman_id: "",
    opening_balance: "", opening_type: "debit", active: true, notes: "",
  };
}

export default function PartiesClient(props: {
  tab: string;
  parties: Rec[];
  salesmen: Rec[];
  aging: Rec[];
  dead: Rec[];
  deadDays: number;
  history: Rec[];
  historyParty: string;
  type: string;
  canAdd: boolean;
  canEdit: boolean;
  canExport: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/parties");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState<Rec>(emptyParty());
  const [deactivateTarget, setDeactivateTarget] = useState<Rec | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Rec | null>(null);
  const deleteBusyRef = useRef(false);
  const [typeFilter, setTypeFilter] = useState(props.type || "all");

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  const openParty = (p?: Rec) => {
    setError(null);
    setForm(p ? { ...emptyParty(), ...p } : emptyParty());
    setOpen(true);
  };

  const submitBusyRef = useRef(false);
  const submit = async () => {
    if (submitBusyRef.current) return;
    submitBusyRef.current = true;
    setBusy(true); setError(null);
    const isNew = !s(form.id);
    const res = (await savePartyAction({
      id: s(form.id) || undefined,
      code: s(form.code).trim() || undefined,
      name: s(form.name).trim(),
      business_name: s(form.business_name).trim() || null,
      type: s(form.type),
      city: s(form.city).trim() || null,
      area: s(form.area).trim() || null,
      address: s(form.address).trim() || null,
      phone: s(form.phone).trim() || null,
      whatsapp: s(form.whatsapp).trim() || null,
      contact_person: s(form.contact_person).trim() || null,
      cnic_ntn: s(form.cnic_ntn).trim() || null,
      credit_limit: n(form.credit_limit),
      credit_days: n(form.credit_days),
      price_level: s(form.price_level),
      salesman_id: s(form.salesman_id) || null,
      active: form.active !== false,
      notes: s(form.notes).trim() || null,
    })) as unknown as ActionResult & { party?: Rec };
    if (!res.ok) {
      setBusy(false); submitBusyRef.current = false;
      setError(errText(res, "Could not save the party."));
      return;
    }
    // Opening balance posts through the opening-balances voucher (Dr AR / Cr AP vs Capital).
    const opening = n(form.opening_balance);
    if (isNew && opening > 0 && res.party?.id) {
      const entry = { party_id: s(res.party.id), amount: opening };
      const obRes = (await openingBalancesAction({
        date: todayISO(),
        cash: 0,
        banks: [],
        receivables: s(form.opening_type) === "debit" ? [entry] : [],
        payables: s(form.opening_type) === "credit" ? [entry] : [],
      })) as unknown as ActionResult;
      if (!obRes.ok) {
        setBusy(false); submitBusyRef.current = false;
        setError(`Party saved, but the opening balance could not be posted: ${errText(obRes, "unknown error")}`);
        router.refresh();
        return;
      }
    }
    setBusy(false); submitBusyRef.current = false;
    toast("Party saved.");
    setOpen(false);
    router.refresh();
  };

  const partyModal = (
    <Modal open={open} onClose={() => setOpen(false)} title={s(form.id) ? "Edit Party" : "Add Party"} size="wide">
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Party Code" hint="Leave blank to auto-generate; must be unique"><input value={s(form.code)} onChange={(e) => setForm({ ...form, code: e.target.value })} /></FormField>
        <FormField label="Name" required><input value={s(form.name)} onChange={(e) => setForm({ ...form, name: e.target.value })} /></FormField>
        <FormField label="Business Name"><input value={s(form.business_name)} onChange={(e) => setForm({ ...form, business_name: e.target.value })} /></FormField>
        <FormField label="Type" required>
          <select value={s(form.type)} onChange={(e) => setForm({ ...form, type: e.target.value })}>
            <option value="customer">Customer</option>
            <option value="dealer">Dealer</option>
            <option value="supplier">Supplier</option>
            <option value="both">Both (Customer + Supplier)</option>
          </select>
        </FormField>
        <FormField label="City"><input value={s(form.city)} onChange={(e) => setForm({ ...form, city: e.target.value })} /></FormField>
        <FormField label="Area"><input value={s(form.area)} onChange={(e) => setForm({ ...form, area: e.target.value })} /></FormField>
        <FormField label="Phone"><input value={s(form.phone)} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></FormField>
        <FormField label="WhatsApp"><input value={s(form.whatsapp)} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} /></FormField>
        <FormField label="Contact Person"><input value={s(form.contact_person)} onChange={(e) => setForm({ ...form, contact_person: e.target.value })} /></FormField>
        <FormField label="CNIC / NTN"><input value={s(form.cnic_ntn)} onChange={(e) => setForm({ ...form, cnic_ntn: e.target.value })} /></FormField>
      </div>
      <FormField label="Address"><textarea rows={2} value={s(form.address)} onChange={(e) => setForm({ ...form, address: e.target.value })} /></FormField>
      <div className="form-grid">
        <FormField label="Credit Limit (Rs)"><input type="number" min="0" step="0.01" value={s(form.credit_limit)} onChange={(e) => setForm({ ...form, credit_limit: e.target.value })} /></FormField>
        <FormField label="Credit Days"><input type="number" min="0" step="1" value={s(form.credit_days)} onChange={(e) => setForm({ ...form, credit_days: e.target.value })} /></FormField>
        <FormField label="Price Level">
          <select value={s(form.price_level)} onChange={(e) => setForm({ ...form, price_level: e.target.value })}>
            <option value="retail">Retail</option>
            <option value="wholesale">Wholesale</option>
            <option value="dealer">Dealer</option>
          </select>
        </FormField>
        <FormField label="Assigned Salesman">
          <select value={s(form.salesman_id)} onChange={(e) => setForm({ ...form, salesman_id: e.target.value })}>
            <option value="">None</option>
            {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
          </select>
        </FormField>
        {!s(form.id) && (
          <>
            <FormField label="Opening Balance (Rs)"><input type="number" min="0" step="0.01" value={s(form.opening_balance)} onChange={(e) => setForm({ ...form, opening_balance: e.target.value })} /></FormField>
            <FormField label="Opening Type">
              <select value={s(form.opening_type)} onChange={(e) => setForm({ ...form, opening_type: e.target.value })}>
                <option value="debit">Debit (they owe us)</option>
                <option value="credit">Credit (we owe them)</option>
              </select>
            </FormField>
          </>
        )}
      </div>
      <FormField label="Notes"><textarea rows={2} value={s(form.notes)} onChange={(e) => setForm({ ...form, notes: e.target.value })} /></FormField>
      <label className="check-row"><input type="checkbox" checked={form.active !== false} onChange={(e) => setForm({ ...form, active: e.target.checked })} /> Active</label>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || !s(form.name).trim()} onClick={submit}>{busy ? "Saving…" : "Save Party"}</button>
      </div>
    </Modal>
  );

  const deactivateDialog = (
    <ConfirmDialog
      open={Boolean(deactivateTarget)}
      title="Deactivate Party"
      message={`Deactivate "${s(deactivateTarget?.name)}"? Their history and balance stay; they cannot be selected for new transactions.`}
      confirmLabel="Deactivate"
      busy={busy}
      onCancel={() => setDeactivateTarget(null)}
      onConfirm={async () => {
        if (!deactivateTarget) return;
        setBusy(true);
        const res = (await deactivatePartyAction(s(deactivateTarget.id))) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Party deactivated."); setDeactivateTarget(null); router.refresh(); }
        else setError(errText(res, "Could not deactivate the party."));
      }}
    />
  );

  const deleteDialog = (
    <ConfirmDialog
      open={Boolean(deleteTarget)}
      title="Delete Party"
      message={`Delete "${s(deleteTarget?.name)}" permanently? This only works if the party has no invoices, payments, ledger or other records — if it has history, deletion will be blocked and you should use Deactivate instead.`}
      confirmLabel="Delete Party"
      busy={busy}
      onCancel={() => { if (!deleteBusyRef.current) setDeleteTarget(null); }}
      onConfirm={async () => {
        if (!deleteTarget || deleteBusyRef.current) return;
        deleteBusyRef.current = true;
        setBusy(true);
        setError(null);
        try {
          const res = (await deleteMasterAction("parties", s(deleteTarget.id))) as unknown as ActionResult;
          if (res.ok) {
            toast("Party deleted.");
            setDeleteTarget(null);
            router.refresh();
          } else {
            // Blocked (party has history): show the server reason plainly.
            const msg = errText(res, "Could not delete this party. It may have records — use Deactivate instead.");
            setError(msg);
            toast(msg, true);
            setDeleteTarget(null);
          }
        } finally {
          deleteBusyRef.current = false;
          setBusy(false);
        }
      }}
    />
  );

  if (tab === "aging") {
    const cols: Column<Rec>[] = [
      { key: "party", label: "Party", value: (r) => s(r.name ?? r.party_name), render: (r) => <Link href={`/parties/${s(r.party_id ?? r.id)}`}>{s(r.name ?? r.party_name)}</Link> },
      { key: "type", label: "Type", value: (r) => TYPE_LABELS[s(r.type)] ?? s(r.type) },
      { key: "b0", label: "0–30 days", numeric: true, value: (r) => n(r.bucket_0_30 ?? r.d0_30), render: (r) => fmtMoney(n(r.bucket_0_30 ?? r.d0_30)) },
      { key: "b1", label: "31–60 days", numeric: true, value: (r) => n(r.bucket_31_60 ?? r.d31_60), render: (r) => fmtMoney(n(r.bucket_31_60 ?? r.d31_60)) },
      { key: "b2", label: "61–90 days", numeric: true, value: (r) => n(r.bucket_61_90 ?? r.d61_90), render: (r) => fmtMoney(n(r.bucket_61_90 ?? r.d61_90)) },
      { key: "b3", label: "90+ days", numeric: true, value: (r) => n(r.bucket_90_plus ?? r.d90_plus), render: (r) => <span className={n(r.bucket_90_plus ?? r.d90_plus) > 0 ? "neg" : ""}>{fmtMoney(n(r.bucket_90_plus ?? r.d90_plus))}</span> },
      { key: "total", label: "Total", numeric: true, value: (r) => n(r.total ?? r.balance), render: (r) => fmtMoney(n(r.total ?? r.balance)) },
    ];
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Party Aging Report</h2>
          <div className="spacer"><PrintButton label="Print Aging" /></div>
        </div>
        <p className="note">Pending amounts by age of invoice (oldest first allocation).</p>
        <DataTable rows={props.aging} columns={cols} exportName="party-aging" canExport={props.canExport} emptyText="No pending balances — nothing to age." />
      </div>
    );
  }

  if (tab === "dead") {
    const cols: Column<Rec>[] = [
      { key: "party", label: "Party", value: (r) => s(r.name ?? r.party_name), render: (r) => <Link href={`/parties/${s(r.party_id ?? r.id)}`}>{s(r.name ?? r.party_name)}</Link> },
      { key: "type", label: "Type", value: (r) => TYPE_LABELS[s(r.type)] ?? s(r.type) },
      { key: "last", label: "Last Purchase", value: (r) => s(r.last_purchase_date ?? r.last_sale_date), render: (r) => fmtDate(s(r.last_purchase_date ?? r.last_sale_date)) },
      { key: "days", label: "Days Since", numeric: true, value: (r) => n(r.days_since ?? r.days), render: (r) => `${n(r.days_since ?? r.days)} days` },
      { key: "balance", label: "Balance", numeric: true, value: (r) => n(r.balance), render: (r) => fmtMoney(r.balance as number) },
      { key: "phone", label: "Phone", value: (r) => s(r.phone) },
    ];
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Dead Party Radar</h2>
          <div className="spacer"><PrintButton label="Print List" /></div>
        </div>
        <p className="note">Customers with no purchase in the last {props.deadDays} days (change in Settings → Company &amp; General).</p>
        <DataTable rows={props.dead} columns={cols} exportName="dead-parties" canExport={props.canExport} emptyText="No dead parties — every customer purchased recently." />
      </div>
    );
  }

  if (tab === "dealer" || tab === "supplier") {
    const isDealer = tab === "dealer";
    const options = props.parties.filter((p) => (isDealer ? ["dealer", "customer", "both"].includes(s(p.type)) : ["supplier", "both"].includes(s(p.type))));
    const cols: Column<Rec>[] = [
      { key: "product", label: "Product", value: (r) => s(r.product_name ?? r.name) },
      { key: "qty", label: "Total Qty (base)", numeric: true, value: (r) => n(r.qty_base ?? r.qty ?? r.total_qty), render: (r) => fmtMoney(n(r.qty_base ?? r.qty ?? r.total_qty)).replace(/\.00$/, "") },
      { key: "amount", label: "Total Amount", numeric: true, value: (r) => n(r.value ?? r.amount ?? r.total_amount), render: (r) => fmtMoney(n(r.value ?? r.amount ?? r.total_amount)) },
      { key: "last", label: "Last Rate (per base)", numeric: true, value: (r) => n(r.last_rate ?? r.rate), render: (r) => fmtMoney(n(r.last_rate ?? r.rate)) },
      { key: "date", label: "Last Date", value: (r) => s(r.last_date ?? r.date), render: (r) => fmtDate(s(r.last_date ?? r.date)) },
      { key: "count", label: "Invoices", numeric: true, value: (r) => n(r.invoices ?? r.invoice_count ?? r.count) },
    ];
    return (
      <div className="card">
        {banners}
        <h2>{isDealer ? "Dealer Purchase History" : "Supplier Purchase History"}</h2>
        <p className="note">{isDealer ? "Items bought by the selected dealer/customer." : "Items bought from the selected supplier, with rates for comparison."}</p>
        <div className="filter-bar">
          <FormField label={isDealer ? "Dealer / Customer" : "Supplier"}>
            <NavSelect value={props.historyParty} onNavigate={(v) => router.push(`/parties?tab=${tab}&party=${v}`)}>
              <option value="">Select…</option>
              {options.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.name)}</option>)}
            </NavSelect>
          </FormField>
        </div>
        {props.historyParty ? (
          <DataTable rows={props.history} columns={cols} exportName={isDealer ? "dealer-history" : "supplier-history"} canExport={props.canExport} emptyText="No purchase history for this party yet." />
        ) : (
          <EmptyState text="Select a party to see purchase history." />
        )}
      </div>
    );
  }

  const filtered = props.parties.filter((p) => typeFilter === "all" || s(p.type) === typeFilter);
  const cols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code) },
    { key: "name", label: "Party", value: (r) => s(r.name), render: (r) => <span><Link href={`/parties/${s(r.id)}`}>{s(r.name)}</Link>{r.business_name ? <div className="muted">{s(r.business_name)}</div> : null}{r.is_walkin ? <div className="muted">System party</div> : null}</span> },
    { key: "type", label: "Type", value: (r) => TYPE_LABELS[s(r.type)] ?? s(r.type) },
    { key: "city", label: "City / Area", value: (r) => [s(r.city), s(r.area)].filter(Boolean).join(" / ") },
    { key: "phone", label: "Phone", value: (r) => s(r.phone) },
    { key: "balance", label: "Balance", numeric: true, value: (r) => n(r.balance), render: (r) => <span className={n(r.balance) > 0 ? "warn" : n(r.balance) < 0 ? "pos" : ""}>{fmtMoney(r.balance as number)}</span> },
    { key: "limit", label: "Credit Limit", numeric: true, value: (r) => n(r.credit_limit), render: (r) => (n(r.credit_limit) ? fmtMoney(r.credit_limit as number) : "—") },
    { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/parties/${s(r.id)}`}>Profile</Link>
          {props.canEdit && !r.is_walkin && <button type="button" className="btn btn-small" onClick={() => openParty(r)}>Edit</button>}
          {props.canEdit && !r.is_walkin && r.active !== false && <button type="button" className="btn btn-small" disabled={busy} onClick={() => setDeactivateTarget(r)}>Deactivate</button>}
          {props.canEdit && !r.is_walkin && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => setDeleteTarget(r)}>Delete</button>}
        </span>
      ),
    },
  ];

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Parties</h2>
        <div className="spacer">
          {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => openParty()}>+ Add Party</button>}
        </div>
      </div>
      <DataTable
        rows={filtered}
        columns={cols}
        exportName="parties"
        canExport={props.canExport}
        searchPlaceholder="Search by name, code, phone…"
        emptyText="No parties yet."
        filterSlot={
          <select className="inp" style={{ width: "auto" }} value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} aria-label="Type filter">
            <option value="all">All types</option>
            <option value="customer">Customers</option>
            <option value="dealer">Dealers</option>
            <option value="supplier">Suppliers</option>
            <option value="both">Both</option>
          </select>
        }
      />
      {partyModal}
      {deactivateDialog}
      {deleteDialog}
    </div>
  );
}
