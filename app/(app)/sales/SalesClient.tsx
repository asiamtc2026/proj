"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState } from "react";
import {
  cancelSaleAction, cancelSaleReturnAction, createSaleAction, createSaleReturnAction,
} from "@/app/actions/sales";
import { StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import InvoiceEditor from "@/components/InvoiceEditor";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { stripQueryParams } from "@/components/NavSelect";
import type { BankOption, PartyOption, ProductOption } from "@/components/Pickers";
import { fmtDate, fmtMoney, fmtNum, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

interface Detail { invoice: Rec; lines: Rec[]; allocations: Rec[]; returns: Rec[] }

export default function SalesClient(props: {
  tab: string;
  sales: Rec[];
  parties: Rec[];
  products: Rec[];
  salesmen: Rec[];
  banks: Rec[];
  units: Rec[];
  detail: Detail | null;
  viewId: string;
  returnInvoiceId: string;
  from: string;
  to: string;
  status: string;
  partyId: string;
  salesmanId: string;
  gstEnabled: boolean;
  gstRate: number;
  canAdd: boolean;
  canCancel: boolean;
  canPrint: boolean;
  canExport: boolean;
  rateEdit: boolean;
  seeCost: boolean;
  mySalesmanId: string | null;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/sales");
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(() => searchParams.get("action") === "new" && props.canAdd);
  const [manualCancelTarget, setManualCancelTarget] = useState<Rec | null>(null);
  const [dismissedDelete, setDismissedDelete] = useState<string | null>(null);
  const cancelTarget =
    manualCancelTarget ??
    (searchParams.get("delete") === "1" && props.canCancel && props.detail && props.viewId && dismissedDelete !== props.viewId && s(props.detail.invoice.status) !== "cancelled"
      ? props.detail.invoice
      : null);
  const setCancelTarget = (target: Rec | null) => {
    setManualCancelTarget(target);
    if (!target) setDismissedDelete(props.viewId);
  };
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReturnTarget, setCancelReturnTarget] = useState<Rec | null>(null);
  const [cancelReturnReason, setCancelReturnReason] = useState("");
  const [returnOpen, setReturnOpen] = useState(false);
  const [editReturnTarget, setEditReturnTarget] = useState<Rec | null>(null);
  // Deep links from Stock ledger: ?view=<id>&edit=1 opens Edit, &delete=1 opens Delete confirm.
  const [editOpenManual, setEditOpenManual] = useState(false);
  const [dismissedEdit, setDismissedEdit] = useState<string | null>(null);
  const editOpen = editOpenManual || (searchParams.get("edit") === "1" && props.canAdd && props.canCancel && Boolean(props.viewId) && dismissedEdit !== props.viewId);
  const setEditOpen = (open: boolean) => {
    setEditOpenManual(open);
    if (!open) setDismissedEdit(props.viewId);
  };
  const canEditInvoice = props.canAdd && props.canCancel;
  const [savedInvoice, setSavedInvoice] = useState<{ id: string; number: string } | null>(null);

  const customers: PartyOption[] = props.parties
    .filter((p) => ["customer", "dealer", "both"].includes(s(p.type)) || p.is_walkin)
    .map((p) => ({
      id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type),
      balance: n(p.balance), price_level: s(p.price_level) || "retail",
      credit_limit: n(p.credit_limit), phone: s(p.phone) || null,
      address: s(p.address) || undefined, city: s(p.city) || undefined,
      salesman_id: s(p.salesman_id) || null, is_walkin: Boolean(p.is_walkin),
    }));
  const productOptions: ProductOption[] = props.products
    .filter((p) => p.active !== false)
    .map((p) => ({
      id: s(p.id), name: s(p.name), code: s(p.code), barcode: s(p.barcode) || null,
      qty_on_hand: n(p.qty_on_hand), price_retail: n(p.price_retail), price_wholesale: n(p.price_wholesale),
      price_dealer: n(p.price_dealer), cost_price: n(p.cost_price), min_price: n(p.min_price),
      base_unit_id: s(p.base_unit_id),
      flows: Array.isArray(p.flows) ? (p.flows as Rec[]).map((f) => ({
        id: s(f.id), name: s(f.name), active: f.active !== false,
        batches: Array.isArray(f.batches) ? (f.batches as Rec[]).map((b) => ({
          id: s(b.id), batch_no: s(b.batch_no), expiry_date: s(b.expiry_date) || undefined,
          qty_on_hand: b.qty_on_hand !== undefined ? n(b.qty_on_hand) : undefined, active: b.active !== false,
        })) : [],
      })) : [],
      units: Array.isArray(p.units) ? (p.units as Rec[]).map((u) => ({ unit_id: s(u.unit_id), factor: n(u.factor) })) : [],
    }));
  const bankOptions: BankOption[] = props.banks.map((b) => ({
    id: s(b.id), bank_name: s(b.bank_name), account_title: s(b.account_title), account_no: s(b.account_no), balance: b.balance !== undefined ? n(b.balance) : undefined,
  }));
  const unitList = props.units.map((u) => ({ id: s(u.id), name: s(u.name) }));
  const partyName = (id: unknown) => s(props.parties.find((p) => s(p.id) === s(id))?.name) || "—";
  const salesmanName = (id: unknown) => s(props.salesmen.find((x) => s(x.id) === s(id))?.name) || "—";
  const productName = (id: unknown) => s(props.products.find((p) => s(p.id) === s(id))?.name) || s(id);
  const pendingOf = (r: Rec) => n(r.pending ?? r.pending_amount ?? n(r.grand_total) - n(r.paid_amount));

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
      {savedInvoice && (
        <div className="saved-bar">
          <span>✓ Sale {savedInvoice.number} saved.</span>
          <span className="spacer">
            <Link className="btn btn-small" href={`/sales/${savedInvoice.id}/print`}>Print A4</Link>
            <Link className="btn btn-small" href={`/sales/${savedInvoice.id}/print?thermal=1`}>Print Thermal</Link>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setSavedInvoice(null)}>Dismiss</button>
          </span>
        </div>
      )}
    </>
  );

  const [dismissedView, setDismissedView] = useState<string | null>(null);
  const [dismissedReturn, setDismissedReturn] = useState<string | null>(null);
  const viewModal = props.detail && props.viewId && dismissedView !== props.viewId && !editOpen && !cancelTarget ? (
    <InvoiceView
      detail={props.detail}
      partyName={partyName(props.detail.invoice.party_id)}
      salesmanName={salesmanName(props.detail.invoice.salesman_id)}
      productName={productName}
      canCancel={props.canCancel}
      canEdit={canEditInvoice}
      canPrint={props.canPrint}
      seeCost={props.seeCost}
      onClose={() => { setDismissedView(props.viewId); stripQueryParams("view"); }}
      onEdit={() => setEditOpen(true)}
      onCancel={() => setCancelTarget(props.detail!.invoice)}
      onReturn={() => setReturnOpen(true)}
      onEditReturn={(ret) => setEditReturnTarget(ret)}
      onCancelReturn={(ret) => { setCancelReturnTarget(ret); setCancelReturnReason(""); }}
      busy={busy}
    />
  ) : null;

  const returnModal = props.detail ? (
    <ReturnEditor
      key={editReturnTarget ? `edit-${s(editReturnTarget.id)}` : "new"}
      open={returnOpen || Boolean(editReturnTarget) || (tab === "returns" && Boolean(props.returnInvoiceId) && dismissedReturn !== props.returnInvoiceId)}
      detail={props.detail}
      editingReturn={editReturnTarget}
      productName={productName}
      onClose={() => { setReturnOpen(false); setEditReturnTarget(null); setDismissedReturn(props.returnInvoiceId); stripQueryParams("invoice"); }}
      onSaved={() => { setReturnOpen(false); setEditReturnTarget(null); toast(editReturnTarget ? "Sales return updated." : "Sales return saved."); router.refresh(); }}
    />
  ) : null;

  const editModal = props.detail && editOpen ? (
    <InvoiceEditEditor
      key={`edit-${s(props.detail.invoice.id)}`}
      detail={props.detail}
      customers={customers}
      products={productOptions}
      units={unitList}
      salesmen={props.salesmen.map((sm) => ({ id: s(sm.id), name: s(sm.name) }))}
      banks={bankOptions}
      gstEnabled={props.gstEnabled}
      gstRate={props.gstRate}
      rateEdit={props.rateEdit}
      productName={productName}
      onClose={() => { setEditOpen(false); setDismissedView(props.viewId); stripQueryParams("view", "edit"); }}
      onSaved={(inv) => {
        setEditOpen(false);
        setDismissedView(props.viewId);
        stripQueryParams("view", "edit");
        setSavedInvoice({ id: s(inv.id), number: s(inv.number) || "invoice" });
        toast("Sale invoice updated.");
        router.refresh();
      }}
    />
  ) : null;

  const cancelDialog = (
    <ConfirmDialog
      open={Boolean(cancelTarget)}
      title="Delete Sale Invoice"
      message={`Delete invoice ${s(cancelTarget?.number)}? This reverses its stock, ledger and payment-at-invoice entries (the record stays as cancelled for audit and the number will not be reused). Invoices with posted returns must have those returns deleted first.`}
      confirmLabel="Delete Invoice"
      requireReason
      reason={cancelReason}
      onReasonChange={setCancelReason}
      busy={busy}
      onCancel={() => { setCancelTarget(null); setCancelReason(""); }}
      onConfirm={async () => {
        if (!cancelTarget) return;
        setBusy(true);
        const res = (await cancelSaleAction(s(cancelTarget.id), cancelReason.trim())) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Invoice deleted (reversed)."); setCancelTarget(null); setCancelReason(""); router.refresh(); }
        else { setError(errText(res, "Could not delete the invoice.")); toast(errText(res, "Could not delete the invoice."), true); }
      }}
    />
  );

  const cancelReturnDialog = (
    <ConfirmDialog
      open={Boolean(cancelReturnTarget)}
      title="Delete Sales Return"
      message={`Delete return ${s(cancelReturnTarget?.number)}? Its stock and ledger effects will be reversed (the record stays as cancelled for audit).`}
      confirmLabel="Delete Return"
      requireReason
      reason={cancelReturnReason}
      onReasonChange={setCancelReturnReason}
      busy={busy}
      onCancel={() => { setCancelReturnTarget(null); setCancelReturnReason(""); }}
      onConfirm={async () => {
        if (!cancelReturnTarget) return;
        setBusy(true);
        const res = (await cancelSaleReturnAction(s(cancelReturnTarget.id), cancelReturnReason.trim())) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Sales return deleted (reversed)."); setCancelReturnTarget(null); setCancelReturnReason(""); router.refresh(); }
        else { setError(errText(res, "Could not delete the return.")); toast(errText(res, "Could not delete the return."), true); }
      }}
    />
  );

  if (tab === "returns") {
    const posted = props.sales.filter((r) => s(r.status) !== "cancelled");
    const cols: Column<Rec>[] = [
      { key: "number", label: "Invoice", value: (r) => s(r.number) },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "party", label: "Customer", value: (r) => partyName(r.party_id) },
      { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
      { key: "pending", label: "Pending", numeric: true, value: (r) => pendingOf(r), render: (r) => fmtMoney(pendingOf(r)) },
      { key: "actions", label: "Actions", sortable: false, render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/sales?tab=returns&invoice=${s(r.id)}`}>Create Return</Link>
          <Link className="btn btn-small" href={`/sales?view=${s(r.id)}`}>View / Edit / Delete Returns</Link>
        </span>
      ) },
    ];
    return (
      <div className="card">
        {banners}
        <h2>Sales Returns</h2>
        <p className="note">Choose an invoice to create a return against it. Restocked items go back into stock; damaged items are written off. Existing returns are listed inside each invoice&apos;s View, where each return has Edit and Delete.</p>
        <DataTable rows={posted} columns={cols} exportName="sales-for-returns" canExport={props.canExport} emptyText="No posted invoices in this period." />
        {viewModal}
        {returnModal}
        {editModal}
        {cancelDialog}
        {cancelReturnDialog}
      </div>
    );
  }

  const cols: Column<Rec>[] = [
    { key: "number", label: "Invoice No.", value: (r) => s(r.number), render: (r) => <Link href={`/sales?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.number)}</Link> },
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "party", label: "Customer", value: (r) => partyName(r.party_id) },
    { key: "salesman", label: "Salesman", value: (r) => salesmanName(r.salesman_id) },
    { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
    { key: "paid", label: "Paid", numeric: true, value: (r) => n(r.paid_amount), render: (r) => fmtMoney(r.paid_amount as number) },
    { key: "pending", label: "Pending", numeric: true, value: (r) => pendingOf(r), render: (r) => <span className={pendingOf(r) > 0 ? "warn" : "pos"}>{fmtMoney(pendingOf(r))}</span> },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/sales?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>View</Link>
          {canEditInvoice && s(r.status) !== "cancelled" && <Link className="btn btn-small" href={`/sales?view=${s(r.id)}&edit=1&from=${props.from}&to=${props.to}`}>Edit</Link>}
          {props.canPrint && <Link className="btn btn-small" href={`/sales/${s(r.id)}/print`}>Print</Link>}
          {props.canCancel && s(r.status) !== "cancelled" && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => { setCancelReason(""); setCancelTarget(r); }}>Delete</button>}
        </span>
      ),
    },
  ];

  const totalGrand = props.sales.filter((r) => s(r.status) !== "cancelled").reduce((a, r) => a + n(r.grand_total), 0);
  const totalPending = props.sales.filter((r) => s(r.status) !== "cancelled").reduce((a, r) => a + pendingOf(r), 0);

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Sales Invoices</h2>
        <div className="spacer">
          {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => setNewOpen(true)}>+ New Sale</button>}
        </div>
      </div>
      <form method="get" className="filter-bar">
        <input type="hidden" name="tab" value="invoices" />
        <FormField label="From"><input type="date" name="from" defaultValue={props.from} /></FormField>
        <FormField label="To"><input type="date" name="to" defaultValue={props.to} /></FormField>
        <FormField label="Status">
          <select name="status" defaultValue={props.status}>
            <option value="">All</option>
            <option value="posted">Posted</option>
            <option value="cancelled">Cancelled</option>
          </select>
        </FormField>
        <FormField label="Customer">
          <select name="party" defaultValue={props.partyId}>
            <option value="">All customers</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </FormField>
        <FormField label="Salesman">
          <select name="salesman" defaultValue={props.salesmanId}>
            <option value="">All salesmen</option>
            {props.salesmen.map((sm) => <option key={s(sm.id)} value={s(sm.id)}>{s(sm.name)}</option>)}
          </select>
        </FormField>
        <button type="submit" className="btn btn-small btn-primary">Filter</button>
      </form>
      <DataTable
        rows={props.sales}
        columns={cols}
        exportName="sales"
        canExport={props.canExport}
        searchPlaceholder="Search invoice no. or customer…"
        emptyText="No sales invoices in this period."
        footer={
          <tfoot>
            <tr className="total-row">
              <td colSpan={4}>Total (posted)</td>
              <td className="num">{fmtMoney(totalGrand)}</td>
              <td></td>
              <td className="num">{fmtMoney(totalPending)}</td>
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        }
      />

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="New Sale Invoice" size="full">
        <InvoiceEditor
          mode="sale"
          parties={customers}
          products={productOptions}
          units={unitList}
          salesmen={props.salesmen.map((sm) => ({ id: s(sm.id), name: s(sm.name) }))}
          banks={bankOptions}
          gstEnabled={props.gstEnabled}
          gstRate={props.gstRate}
          rateEdit={props.rateEdit}
          seeCost={props.seeCost}
          defaultSalesmanId={props.mySalesmanId}
          onSubmit={async (input) => (await createSaleAction(input)) as unknown as ActionResult}
          onClose={() => setNewOpen(false)}
          onSaved={(res) => {
            const inv = (res.invoice as Rec) ?? res;
            setSavedInvoice({ id: s(inv.id), number: s(inv.number) || "invoice" });
            setNewOpen(false);
            router.refresh();
          }}
        />
      </Modal>

      {viewModal}
      {returnModal}
      {editModal}
      {cancelDialog}
      {cancelReturnDialog}
    </div>
  );
}

function InvoiceView({
  detail, partyName, salesmanName, productName, canCancel, canEdit, canPrint, seeCost, onClose, onEdit, onCancel, onReturn, onEditReturn, onCancelReturn, busy,
}: {
  detail: Detail;
  partyName: string;
  salesmanName: string;
  productName: (id: unknown) => string;
  canCancel: boolean;
  canEdit: boolean;
  canPrint: boolean;
  seeCost: boolean;
  onClose: () => void;
  onEdit: () => void;
  onCancel: () => void;
  onReturn: () => void;
  onEditReturn: (ret: Rec) => void;
  onCancelReturn: (ret: Rec) => void;
  busy: boolean;
}) {
  const inv = detail.invoice;
  const cancelled = s(inv.status) === "cancelled";
  return (
    <Modal open onClose={onClose} title={`Sale Invoice ${s(inv.number)}`} size="wide">
      <div className="form-grid">
        <div><b>Customer:</b> {partyName}</div>
        <div><b>Date:</b> {fmtDate(s(inv.date))}</div>
        <div><b>Salesman:</b> {salesmanName}</div>
        <div><b>Status:</b> <StatusBadge status={s(inv.status)} /></div>
      </div>
      {cancelled && inv.cancel_reason ? <div className="warning-box">Cancelled: {s(inv.cancel_reason)}</div> : null}
      <div className="table-scroll" style={{ marginTop: 10 }}>
        <table className="data-table">
          <thead>
            <tr><th>Product</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Disc %</th><th className="num">Amount</th>{seeCost && <th className="num">COGS</th>}</tr>
          </thead>
          <tbody>
            {detail.lines.map((l, i) => (
              <tr key={s(l.id) || i}>
                <td>{productName(l.product_id)}</td>
                <td className="num">{fmtNum(n(l.qty))}</td>
                <td className="num">{fmtMoney(l.rate as number)}</td>
                <td className="num">{fmtNum(n(l.discount_pct))}</td>
                <td className="num">{fmtMoney(l.amount as number)}</td>
                {seeCost && <td className="num">{fmtMoney(l.cogs as number)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="totals-box" style={{ marginTop: 10 }}>
        <div className="t-row"><span>Gross Total</span><span>{fmtMoney(inv.gross_total as number)}</span></div>
        <div className="t-row"><span>Discount</span><span>- {fmtMoney(inv.discount_total as number)}</span></div>
        <div className="t-row"><span>Other Charges</span><span>+ {fmtMoney(inv.other_charges as number)}</span></div>
        {n(inv.gst_amount) > 0 && <div className="t-row"><span>GST</span><span>+ {fmtMoney(inv.gst_amount as number)}</span></div>}
        <div className="t-row grand"><span>Grand Total</span><span>Rs {fmtMoney(inv.grand_total as number)}</span></div>
        <div className="t-row"><span>Paid at Invoice</span><span>{fmtMoney(inv.paid_amount as number)}</span></div>
      </div>

      {detail.allocations.length > 0 && (
        <>
          <h3 style={{ marginTop: 14 }}>Payments / Allocations</h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Reference</th><th className="num">Amount</th><th>Status</th></tr></thead>
              <tbody>
                {detail.allocations.map((a, i) => (
                  <tr key={s(a.id) || i}>
                    <td>{s(a.voucher_number ?? a.voucher_id ?? a.cheque_serial ?? a.cheque_id ?? "—")}</td>
                    <td className="num">{fmtMoney(a.amount as number)}</td>
                    <td><StatusBadge status={s(a.status)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {detail.returns.length > 0 && (
        <>
          <h3 style={{ marginTop: 14 }}>Returns Against This Invoice</h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Return No.</th><th>Date</th><th>Reason</th><th className="num">Total</th><th>Status</th><th></th></tr></thead>
              <tbody>
                {detail.returns.map((r, i) => (
                  <tr key={s(r.id) || i}>
                    <td>{s(r.number)}</td>
                    <td>{fmtDate(s(r.date))}</td>
                    <td>{s(r.reason)}</td>
                    <td className="num">{fmtMoney(r.total as number)}</td>
                    <td><StatusBadge status={s(r.status)} /></td>
                    <td>
                      <span className="row-actions">
                        {canEdit && s(r.status) !== "cancelled" && <button type="button" className="btn btn-small" disabled={busy} onClick={() => onEditReturn(r)}>Edit</button>}
                        {canCancel && s(r.status) !== "cancelled" && <button type="button" className="btn btn-small btn-danger" disabled={busy} onClick={() => onCancelReturn(r)}>Delete</button>}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="modal-foot">
        {canPrint && <Link className="btn" href={`/sales/${s(inv.id)}/print`}>Print A4</Link>}
        {canPrint && <Link className="btn" href={`/sales/${s(inv.id)}/print?thermal=1`}>Thermal</Link>}
        {canEdit && !cancelled && <button type="button" className="btn" disabled={busy} onClick={onEdit}>Edit Invoice</button>}
        {!cancelled && <button type="button" className="btn" onClick={onReturn}>Create Return</button>}
        {!cancelled && <Link className="btn" href={`/cash-bank?action=receive&party=${s(inv.party_id)}`}>Receive Payment</Link>}
        {canCancel && !cancelled && <button type="button" className="btn btn-danger" disabled={busy} onClick={onCancel}>Delete Invoice</button>}
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function ReturnEditor({
  open, detail, editingReturn, productName, onClose, onSaved,
}: {
  open: boolean;
  detail: Detail;
  editingReturn: Rec | null;
  productName: (id: unknown) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const editLines = editingReturn && Array.isArray(editingReturn.lines) ? (editingReturn.lines as Rec[]) : [];
  const [date, setDate] = useState(() => (editingReturn ? s(editingReturn.date).slice(0, 10) : todayISO()));
  const [reason, setReason] = useState(() => (editingReturn ? s(editingReturn.reason) : ""));
  const [qty, setQty] = useState<Record<string, string>>(() =>
    Object.fromEntries(editLines.map((l) => [s(l.sale_line_id), s(l.qty_base)])),
  );
  const [action, setAction] = useState<Record<string, string>>(() =>
    Object.fromEntries(editLines.map((l) => [s(l.sale_line_id), s(l.action) || "restock"])),
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  // Edit = delete (reverse) old return, then create the corrected one.
  // If create fails, keep the form and do not delete twice on retry.
  const [oldDeleted, setOldDeleted] = useState(false);

  const returnedBase = (lineId: string) =>
    detail.returns
      .filter((r) => s(r.status) !== "cancelled" && s(r.id) !== s(editingReturn?.id))
      .flatMap((r) => (Array.isArray(r.lines) ? (r.lines as Rec[]) : []))
      .filter((l) => s(l.sale_line_id) === lineId)
      .reduce((a, l) => a + n(l.qty_base), 0);

  const submit = async () => {
    setError(null);
    if (!reason.trim()) { setError("Reason is required for a return."); return; }
    const lines = detail.lines
      .map((l) => ({ sale_line_id: s(l.id), qty_base: Number(qty[s(l.id)] || 0), action: action[s(l.id)] ?? "restock" }))
      .filter((l) => l.qty_base > 0);
    if (!lines.length) { setError("Enter a return quantity for at least one line."); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    if (editingReturn && !oldDeleted) {
      const del = (await cancelSaleReturnAction(s(editingReturn.id), "Edited — replaced by corrected return")) as unknown as ActionResult;
      if (!del.ok) {
        busyRef.current = false;
        setBusy(false);
        setError(errText(del, "Could not delete the old return, so nothing was changed."));
        return;
      }
      setOldDeleted(true);
    }
    const res = (await createSaleReturnAction({
      invoice_id: s(detail.invoice.id),
      date,
      reason: reason.trim(),
      lines,
    })) as unknown as ActionResult;
    busyRef.current = false;
    setBusy(false);
    if (res.ok) onSaved();
    else if (editingReturn) setError(`Old return ${s(editingReturn.number)} was deleted (reversed), but the corrected return could not be saved: ${errText(res, "unknown error")} Fix the form and Save again.`);
    else setError(errText(res, "Could not save the return."));
  };

  return (
    <Modal open={open} onClose={onClose} title={editingReturn ? `Edit Sales Return ${s(editingReturn.number)} — ${s(detail.invoice.number)}` : `Sales Return — ${s(detail.invoice.number)}`} size="wide">
      {editingReturn && <div className="warning-box">Saving deletes (reverses) return {s(editingReturn.number)} and creates a corrected return with a new number. Stock and ledger are re-posted from the quantities below.</div>}
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Return Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Reason" required><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged pieces, wrong item" /></FormField>
      </div>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr><th>Product</th><th className="num">Invoiced (base)</th><th className="num">Already Returned</th><th>Return Qty (base)</th><th>Action</th></tr>
          </thead>
          <tbody>
            {detail.lines.map((l) => {
              const already = returnedBase(s(l.id));
              const max = n(l.qty_base) - already;
              return (
                <tr key={s(l.id)}>
                  <td>{productName(l.product_id)}</td>
                  <td className="num">{fmtNum(n(l.qty_base))}</td>
                  <td className="num">{fmtNum(already)}</td>
                  <td>
                    <input
                      className="inp" type="number" min="0" max={max} step="1" style={{ maxWidth: 110 }}
                      value={qty[s(l.id)] ?? ""} onChange={(e) => setQty({ ...qty, [s(l.id)]: e.target.value })}
                      aria-label="Return quantity"
                    />
                  </td>
                  <td>
                    <select className="inp" style={{ width: "auto" }} value={action[s(l.id)] ?? "restock"} onChange={(e) => setAction({ ...action, [s(l.id)]: e.target.value })}>
                      <option value="restock">Restock (good)</option>
                      <option value="damage">Damage (write off)</option>
                    </select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">Return value is calculated at the original invoice rates. If the return exceeds the invoice pending amount, the excess becomes a customer advance.</p>
      <div className="modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : editingReturn ? "Save Edited Return" : "Save Return"}</button>
      </div>
    </Modal>
  );
}

interface EditLine {
  product_id: string; qty: string; bonus_qty: string; unit_id: string;
  rate: string; discount_pct: string; trade_offer: string;
  flow_id: string; batch_id: string; batch_no: string; expiry_date: string;
}

/**
 * Edit a posted sale. InvoiceEditor has no prefill/initial prop and this
 * task may not edit it, so this is a detail-prefilled editor in-file.
 * Save = delete (cancel/reverse) the old invoice, then create the
 * corrected one — the only path the existing actions allow. The old
 * number is not reused. Blocked when returns or later payment
 * allocations exist, because cancelling would orphan them.
 */
function InvoiceEditEditor({
  detail, customers, products, units, salesmen, banks, gstEnabled, gstRate, rateEdit, productName, onClose, onSaved,
}: {
  detail: Detail;
  customers: PartyOption[];
  products: ProductOption[];
  units: { id: string; name: string }[];
  salesmen: { id: string; name: string }[];
  banks: BankOption[];
  gstEnabled: boolean;
  gstRate: number;
  rateEdit: boolean;
  productName: (id: unknown) => string;
  onClose: () => void;
  onSaved: (invoice: Rec) => void;
}) {
  const inv = detail.invoice;
  const lineDiscounts = detail.lines.reduce((a, l) => a + n(l.discount_amount) + n(l.trade_offer), 0);
  const [date, setDate] = useState(s(inv.date).slice(0, 10));
  const [partyId, setPartyId] = useState(s(inv.party_id));
  const [salesmanId, setSalesmanId] = useState(s(inv.salesman_id));
  const [lines, setLines] = useState<EditLine[]>(() =>
    detail.lines.map((l) => ({
      product_id: s(l.product_id), qty: s(l.qty), bonus_qty: s(l.bonus_qty ?? 0),
      unit_id: s(l.unit_id), rate: s(l.rate), discount_pct: s(l.discount_pct ?? 0),
      trade_offer: s(l.trade_offer ?? 0), flow_id: s(l.flow_id), batch_id: s(l.batch_id),
      batch_no: s(l.batch_no), expiry_date: s(l.expiry_date).slice(0, 10),
    })),
  );
  const [invDisc, setInvDisc] = useState(String(Math.max(0, Math.round((n(inv.discount_total) - lineDiscounts) * 100) / 100)));
  const [otherCharges, setOtherCharges] = useState(s(inv.other_charges ?? 0));
  // Cash/bank split of paid-at-invoice is not stored on the invoice;
  // prefill as cash and let the user correct the split before saving.
  const [paidCash, setPaidCash] = useState(s(inv.paid_amount ?? 0));
  const [paidBank, setPaidBank] = useState("0");
  const [bankAccountId, setBankAccountId] = useState("");
  const [remarks, setRemarks] = useState(s(inv.remarks));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [oldDeleted, setOldDeleted] = useState(false);
  const [confirmCredit, setConfirmCredit] = useState(false);

  const postedReturns = detail.returns.filter((r) => s(r.status) !== "cancelled");
  const activeAlloc = detail.allocations
    .filter((a) => s(a.status) !== "reversed")
    .reduce((a, x) => a + n(x.amount), 0);
  const laterPayments = Math.round((activeAlloc - n(inv.paid_amount)) * 100) / 100;
  const blocked = postedReturns.length > 0
    ? `This invoice has ${postedReturns.length} posted return(s). Delete the return(s) first, then edit.`
    : laterPayments > 0.005
      ? `Payments/cheques of ${fmtMoney(laterPayments)} are allocated to this invoice beyond the amount paid at invoice time. Editing would orphan those allocations, so it is blocked — delete/reverse those payments first, or delete this invoice and re-enter it.`
      : null;

  const gross = lines.reduce((a, l) => a + (Number(l.qty) || 0) * (Number(l.rate) || 0), 0);
  const lineDisc = lines.reduce(
    (a, l) => a + ((Number(l.qty) || 0) * (Number(l.rate) || 0) * (Number(l.discount_pct) || 0)) / 100 + (Number(l.trade_offer) || 0),
    0,
  );
  const taxable = gross - lineDisc - (Number(invDisc) || 0) + (Number(otherCharges) || 0);
  const grand = taxable + (gstEnabled ? (taxable * gstRate) / 100 : 0);
  const paid = (Number(paidCash) || 0) + (Number(paidBank) || 0);

  const setLine = (i: number, patch: Partial<EditLine>) =>
    setLines(lines.map((l, li) => (li === i ? { ...l, ...patch } : l)));

  const submit = async () => {
    setError(null);
    if (blocked && !oldDeleted) { setError(blocked); return; }
    if (!partyId) { setError("Select a customer."); return; }
    const valid = lines.filter((l) => l.product_id && Number(l.qty) > 0);
    if (!valid.length) { setError("Add at least one item line with quantity."); return; }
    if (valid.some((l) => !l.unit_id)) { setError("Every line needs a unit."); return; }
    if (valid.some((l) => !l.batch_no.trim())) { setError("Batch number is required on every line. Type the batch number in the Batch column — bina batch invoice save nahi hogi."); return; }
    if (paid > grand + 0.005) { setError("Paid amount exceeds the invoice total."); return; }
    if ((Number(paidBank) || 0) > 0 && !bankAccountId) { setError("Select the bank account for the bank payment."); return; }
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      if (!oldDeleted) {
        const del = (await cancelSaleAction(s(inv.id), "Edited — replaced by corrected invoice")) as unknown as ActionResult;
        if (!del.ok) {
          setError(errText(del, "Could not delete the old invoice, so nothing was changed."));
          return;
        }
        setOldDeleted(true);
      }
      const res = (await createSaleAction({
        date,
        party_id: partyId,
        salesman_id: salesmanId || null,
        lines: valid.map((l) => ({
          product_id: l.product_id,
          flow_id: l.flow_id || null,
          batch_id: l.batch_id || null,
          batch_no: l.batch_no.trim() || undefined,
          expiry_date: l.expiry_date || undefined,
          qty: Number(l.qty),
          bonus_qty: Number(l.bonus_qty) || 0,
          unit_id: l.unit_id,
          rate: l.rate === "" ? undefined : Number(l.rate),
          discount_pct: Number(l.discount_pct) || 0,
          trade_offer: Number(l.trade_offer) || 0,
        })),
        invoice_discount_amount: Number(invDisc) || 0,
        other_charges: Number(otherCharges) || 0,
        paid_cash: Number(paidCash) || 0,
        paid_bank: Number(paidBank) || 0,
        bank_account_id: (Number(paidBank) || 0) > 0 ? bankAccountId : null,
        cheque: null,
        remarks: remarks.trim() || undefined,
        confirm_credit: confirmCredit || undefined,
      })) as unknown as ActionResult;
      if (res.ok) {
        onSaved(((res.invoice as Rec) ?? res) as Rec);
        return;
      }
      if (res.code === "credit_limit") setConfirmCredit(true);
      setError(
        `Old invoice ${s(inv.number)} was deleted (reversed), but the corrected invoice could not be saved: ${errText(res, "unknown error")}` +
          (res.code === "credit_limit" ? " Press Save again to confirm exceeding the credit limit." : " Fix the form and Save again — the old invoice will not be deleted twice."),
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  return (
    <Modal open onClose={onClose} title={`Edit Sale Invoice ${s(inv.number)}`} size="full">
      {error && <div className="error">{error}</div>}
      <div className="warning-box">
        Saving deletes (reverses) invoice {s(inv.number)} — stock, ledger and paid-at-invoice entries are reversed —
        and creates a corrected invoice with a <b>new number</b>. Flow/batch on each line is kept as originally posted;
        changing a line&apos;s product clears its flow/batch.
        {n(inv.paid_amount) > 0 && " The cash/bank split of the amount paid at invoice time is not stored, so it is prefilled as cash — correct the split below if part was bank."}
      </div>
      {blocked && !oldDeleted && <div className="error">{blocked}</div>}
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Customer" required>
          <select value={partyId} onChange={(e) => setPartyId(e.target.value)}>
            <option value="">Select customer</option>
            {customers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            {partyId && !customers.some((c) => c.id === partyId) && <option value={partyId}>{partyNameFallback(detail, partyId)}</option>}
          </select>
        </FormField>
        <FormField label="Salesman">
          <select value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)}>
            <option value="">No salesman</option>
            {salesmen.map((sm) => <option key={sm.id} value={sm.id}>{sm.name}</option>)}
          </select>
        </FormField>
        <FormField label="Remarks"><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></FormField>
      </div>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr><th>Product</th><th>Batch * (type)</th><th>Unit</th><th>Qty</th><th>Bonus</th><th>Rate (Rs)</th><th>Disc %</th><th>Trade Offer</th><th className="num">Amount</th><th></th></tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const amount = (Number(l.qty) || 0) * (Number(l.rate) || 0) * (1 - (Number(l.discount_pct) || 0) / 100) - (Number(l.trade_offer) || 0);
              return (
                <tr key={i}>
                  <td>
                    <select
                      value={l.product_id}
                      onChange={(e) => setLine(i, { product_id: e.target.value, flow_id: "", batch_id: "", batch_no: "", expiry_date: "" })}
                      aria-label="Product"
                    >
                      <option value="">Select product</option>
                      {products.map((p) => <option key={p.id} value={p.id}>{p.code} — {p.name}</option>)}
                      {l.product_id && !products.some((p) => p.id === l.product_id) && <option value={l.product_id}>{productName(l.product_id)}</option>}
                    </select>
                    {(l.flow_id || l.batch_no) && <div className="muted">Flow/batch kept from original{l.batch_no ? ` · Batch ${l.batch_no}` : ""}</div>}
                  </td>
                  <td><input className="inp" style={{ maxWidth: 130 }} value={l.batch_no} onChange={(e) => setLine(i, { batch_no: e.target.value, batch_id: "", flow_id: "" })} placeholder="Type batch no." aria-label="Batch number" /></td>
                  <td>
                    <select value={l.unit_id} onChange={(e) => setLine(i, { unit_id: e.target.value })} aria-label="Unit">
                      <option value="">Unit</option>
                      {units.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                    </select>
                  </td>
                  <td><input className="inp" type="number" min="0" step="1" style={{ maxWidth: 90 }} value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} aria-label="Quantity" /></td>
                  <td><input className="inp" type="number" min="0" step="1" style={{ maxWidth: 80 }} value={l.bonus_qty} onChange={(e) => setLine(i, { bonus_qty: e.target.value })} aria-label="Bonus quantity" /></td>
                  <td><input className="inp" type="number" min="0" step="0.01" style={{ maxWidth: 110 }} value={l.rate} readOnly={!rateEdit} onChange={(e) => setLine(i, { rate: e.target.value })} aria-label="Rate" /></td>
                  <td><input className="inp" type="number" min="0" max="100" step="0.01" style={{ maxWidth: 80 }} value={l.discount_pct} onChange={(e) => setLine(i, { discount_pct: e.target.value })} aria-label="Discount percent" /></td>
                  <td><input className="inp" type="number" min="0" step="0.01" style={{ maxWidth: 100 }} value={l.trade_offer} onChange={(e) => setLine(i, { trade_offer: e.target.value })} aria-label="Trade offer" /></td>
                  <td className="num">{fmtMoney(amount)}</td>
                  <td><button type="button" className="btn btn-small" disabled={busy} onClick={() => setLines(lines.length > 1 ? lines.filter((_, li) => li !== i) : lines)}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button
        type="button" className="btn btn-small" style={{ marginTop: 8 }} disabled={busy}
        onClick={() => setLines([...lines, { product_id: "", qty: "1", bonus_qty: "0", unit_id: "", rate: "", discount_pct: "0", trade_offer: "0", flow_id: "", batch_id: "", batch_no: "", expiry_date: "" }])}
      >
        + Add Item
      </button>
      <div className="form-grid" style={{ marginTop: 14 }}>
        <FormField label="Invoice Discount (Rs)"><input type="number" min="0" step="0.01" value={invDisc} onChange={(e) => setInvDisc(e.target.value)} /></FormField>
        <FormField label="Other Charges (Rs)"><input type="number" min="0" step="0.01" value={otherCharges} onChange={(e) => setOtherCharges(e.target.value)} /></FormField>
        <FormField label="Paid Cash at Invoice (Rs)"><input type="number" min="0" step="0.01" value={paidCash} onChange={(e) => setPaidCash(e.target.value)} /></FormField>
        <FormField label="Paid Bank at Invoice (Rs)"><input type="number" min="0" step="0.01" value={paidBank} onChange={(e) => setPaidBank(e.target.value)} /></FormField>
        <FormField label="Bank Account">
          <select value={bankAccountId} onChange={(e) => setBankAccountId(e.target.value)}>
            <option value="">Select bank account</option>
            {banks.map((b) => <option key={b.id} value={b.id}>{b.bank_name} — {b.account_no}</option>)}
          </select>
        </FormField>
      </div>
      <div className="totals-box" style={{ marginTop: 10 }}>
        <div className="t-row"><span>Gross Total</span><span>{fmtMoney(gross)}</span></div>
        <div className="t-row"><span>Line Discounts / Trade Offer</span><span>- {fmtMoney(lineDisc)}</span></div>
        <div className="t-row"><span>Invoice Discount</span><span>- {fmtMoney(Number(invDisc) || 0)}</span></div>
        <div className="t-row"><span>Other Charges</span><span>+ {fmtMoney(Number(otherCharges) || 0)}</span></div>
        {gstEnabled && <div className="t-row"><span>GST ({gstRate}%)</span><span>+ {fmtMoney((taxable * gstRate) / 100)}</span></div>}
        <div className="t-row grand"><span>Grand Total (new invoice)</span><span>Rs {fmtMoney(grand)}</span></div>
        <div className="t-row"><span>Paid at Invoice</span><span>{fmtMoney(paid)}</span></div>
      </div>
      <div className="modal-foot">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy || (Boolean(blocked) && !oldDeleted)} onClick={submit}>
          {busy ? "Saving…" : "Save Edited Invoice"}
        </button>
      </div>
    </Modal>
  );
}

function partyNameFallback(detail: Detail, partyId: string): string {
  return s(detail.invoice.party_id) === partyId ? "Current customer (inactive / not in list)" : partyId;
}
