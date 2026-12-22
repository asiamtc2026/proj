"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import {
  cancelPurchaseAction, cancelPurchaseReturnAction, createPurchaseAction, createPurchaseReturnAction,
} from "@/app/actions/purchases";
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

export default function PurchasesClient(props: {
  tab: string;
  purchases: Rec[];
  parties: Rec[];
  products: Rec[];
  categories?: Rec[];
  banks: Rec[];
  units: Rec[];
  detail: Detail | null;
  viewId: string;
  returnInvoiceId: string;
  from: string;
  to: string;
  status: string;
  partyId: string;
  canAdd: boolean;
  canCancel: boolean;
  canPrint: boolean;
  canExport: boolean;
  seeCost: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(props.tab, "/purchases");
  const searchParams = useSearchParams();
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [newOpen, setNewOpen] = useState(() => searchParams.get("action") === "new" && props.canAdd);
  const [cancelTarget, setCancelTarget] = useState<Rec | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const [cancelReturnTarget, setCancelReturnTarget] = useState<Rec | null>(null);
  const [cancelReturnReason, setCancelReturnReason] = useState("");
  const [returnOpen, setReturnOpen] = useState(false);
  const [savedInvoice, setSavedInvoice] = useState<{ id: string; number: string } | null>(null);

  const suppliers: PartyOption[] = props.parties
    .filter((p) => ["supplier", "both"].includes(s(p.type)))
    .map((p) => ({
      id: s(p.id), name: s(p.name), code: s(p.code), type: s(p.type),
      balance: n(p.balance), price_level: s(p.price_level) || "retail",
      phone: s(p.phone) || null,
      address: s(p.address) || undefined, city: s(p.city) || undefined,
    }));
  const productOptions: ProductOption[] = props.products
    .filter((p) => p.active !== false)
    .map((p) => ({
      id: s(p.id), name: s(p.name), code: s(p.code), barcode: s(p.barcode) || null,
      qty_on_hand: n(p.qty_on_hand), price_retail: n(p.price_retail), price_wholesale: n(p.price_wholesale),
      price_dealer: n(p.price_dealer), cost_price: n(p.cost_price), min_price: n(p.min_price),
      base_unit_id: s(p.base_unit_id),
      category_id: s(p.category_id) || undefined, category_name: s(p.category_name) || undefined,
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
  const productName = (id: unknown) => s(props.products.find((p) => s(p.id) === s(id))?.name) || s(id);
  const pendingOf = (r: Rec) => n(r.pending ?? r.pending_amount ?? n(r.grand_total) - n(r.paid_amount));

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
      {warnings.length > 0 && <div className="warning-box">{warnings.join(" ")}</div>}
      {savedInvoice && (
        <div className="saved-bar">
          <span>✓ Purchase {savedInvoice.number} saved.</span>
          <span className="spacer">
            <Link className="btn btn-small" href={`/purchases/${savedInvoice.id}/print`}>Print</Link>
            <button type="button" className="btn btn-small btn-ghost" onClick={() => setSavedInvoice(null)}>Dismiss</button>
          </span>
        </div>
      )}
    </>
  );

  const [dismissedView, setDismissedView] = useState<string | null>(null);
  const [dismissedReturn, setDismissedReturn] = useState<string | null>(null);
  const viewModal = props.detail && props.viewId && dismissedView !== props.viewId ? (
    <PurchaseView
      detail={props.detail}
      partyName={partyName(props.detail.invoice.party_id)}
      productName={productName}
      canCancel={props.canCancel}
      canPrint={props.canPrint}
      seeCost={props.seeCost}
      onClose={() => { setDismissedView(props.viewId); stripQueryParams("view"); }}
      onCancel={() => setCancelTarget(props.detail!.invoice)}
      onReturn={() => setReturnOpen(true)}
      onCancelReturn={(ret) => { setCancelReturnTarget(ret); setCancelReturnReason(""); }}
    />
  ) : null;

  const returnModal = props.detail ? (
    <PurchaseReturnEditor
      open={returnOpen || (tab === "returns" && Boolean(props.returnInvoiceId) && dismissedReturn !== props.returnInvoiceId)}
      detail={props.detail}
      productName={productName}
      onClose={() => { setReturnOpen(false); setDismissedReturn(props.returnInvoiceId); stripQueryParams("invoice"); }}
      onSaved={() => { setReturnOpen(false); toast("Purchase return saved."); router.refresh(); }}
    />
  ) : null;

  const cancelDialog = (
    <ConfirmDialog
      open={Boolean(cancelTarget)}
      title="Cancel Purchase Invoice"
      message={`Cancel purchase ${s(cancelTarget?.number)}? Stock and ledger entries will be reversed.`}
      confirmLabel="Cancel Purchase"
      requireReason
      reason={cancelReason}
      onReasonChange={setCancelReason}
      busy={busy}
      onCancel={() => { setCancelTarget(null); setCancelReason(""); }}
      onConfirm={async () => {
        if (!cancelTarget) return;
        setBusy(true);
        const res = (await cancelPurchaseAction(s(cancelTarget.id), cancelReason.trim())) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Purchase cancelled."); setCancelTarget(null); setCancelReason(""); router.refresh(); }
        else setError(errText(res, "Could not cancel the purchase."));
      }}
    />
  );

  const cancelReturnDialog = (
    <ConfirmDialog
      open={Boolean(cancelReturnTarget)}
      title="Cancel Purchase Return"
      message={`Cancel return ${s(cancelReturnTarget?.number)}? Its stock and ledger effects will be reversed.`}
      confirmLabel="Cancel Return"
      requireReason
      reason={cancelReturnReason}
      onReasonChange={setCancelReturnReason}
      busy={busy}
      onCancel={() => { setCancelReturnTarget(null); setCancelReturnReason(""); }}
      onConfirm={async () => {
        if (!cancelReturnTarget) return;
        setBusy(true);
        const res = (await cancelPurchaseReturnAction(s(cancelReturnTarget.id), cancelReturnReason.trim())) as unknown as ActionResult;
        setBusy(false);
        if (res.ok) { toast("Purchase return cancelled."); setCancelReturnTarget(null); setCancelReturnReason(""); router.refresh(); }
        else setError(errText(res, "Could not cancel the return."));
      }}
    />
  );

  if (tab === "returns") {
    const posted = props.purchases.filter((r) => s(r.status) !== "cancelled");
    const cols: Column<Rec>[] = [
      { key: "number", label: "Purchase No.", value: (r) => s(r.number) },
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "party", label: "Supplier", value: (r) => partyName(r.party_id) },
      { key: "bill", label: "Supplier Bill", value: (r) => s(r.supplier_bill_no) },
      { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
      { key: "pending", label: "Pending", numeric: true, value: (r) => pendingOf(r), render: (r) => fmtMoney(pendingOf(r)) },
      { key: "actions", label: "Actions", sortable: false, render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/purchases?tab=returns&invoice=${s(r.id)}`}>Create Return</Link>
          <Link className="btn btn-small" href={`/purchases?view=${s(r.id)}`}>View / Returns</Link>
        </span>
      ) },
    ];
    return (
      <div className="card">
        {banners}
        <h2>Purchase Returns</h2>
        <p className="note">Choose a purchase invoice to return goods to the supplier. Stock reduces at average cost and the supplier payable reduces by the return value.</p>
        <DataTable rows={posted} columns={cols} exportName="purchases-for-returns" canExport={props.canExport} emptyText="No posted purchases in this period." />
        {viewModal}
        {returnModal}
        {cancelDialog}
        {cancelReturnDialog}
      </div>
    );
  }

  const cols: Column<Rec>[] = [
    { key: "number", label: "Purchase No.", value: (r) => s(r.number), render: (r) => <Link href={`/purchases?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>{s(r.number)}</Link> },
    { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
    { key: "party", label: "Supplier", value: (r) => partyName(r.party_id) },
    { key: "bill", label: "Supplier Bill", value: (r) => s(r.supplier_bill_no), render: (r) => <span>{s(r.supplier_bill_no) || "—"}{r.supplier_bill_date ? <div className="muted">{fmtDate(s(r.supplier_bill_date))}</div> : null}</span> },
    { key: "grand", label: "Grand Total", numeric: true, value: (r) => n(r.grand_total), render: (r) => fmtMoney(r.grand_total as number) },
    { key: "paid", label: "Paid", numeric: true, value: (r) => n(r.paid_amount), render: (r) => fmtMoney(r.paid_amount as number) },
    { key: "pending", label: "Pending", numeric: true, value: (r) => pendingOf(r), render: (r) => <span className={pendingOf(r) > 0 ? "warn" : "pos"}>{fmtMoney(pendingOf(r))}</span> },
    { key: "status", label: "Status", value: (r) => s(r.status), render: (r) => <StatusBadge status={s(r.status)} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          <Link className="btn btn-small" href={`/purchases?view=${s(r.id)}&from=${props.from}&to=${props.to}`}>View</Link>
          {props.canPrint && <Link className="btn btn-small" href={`/purchases/${s(r.id)}/print`}>Print</Link>}
          {props.canCancel && s(r.status) !== "cancelled" && <button type="button" className="btn btn-small" onClick={() => setCancelTarget(r)}>Cancel</button>}
        </span>
      ),
    },
  ];

  const totalGrand = props.purchases.filter((r) => s(r.status) !== "cancelled").reduce((a, r) => a + n(r.grand_total), 0);
  const totalPending = props.purchases.filter((r) => s(r.status) !== "cancelled").reduce((a, r) => a + pendingOf(r), 0);

  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Purchase Invoices</h2>
        <div className="spacer">
          {props.canAdd && <button type="button" className="btn btn-primary" onClick={() => setNewOpen(true)}>+ New Purchase</button>}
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
        <FormField label="Supplier">
          <select name="party" defaultValue={props.partyId}>
            <option value="">All suppliers</option>
            {suppliers.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </FormField>
        <button type="submit" className="btn btn-small btn-primary">Filter</button>
      </form>
      <DataTable
        rows={props.purchases}
        columns={cols}
        exportName="purchases"
        canExport={props.canExport}
        searchPlaceholder="Search purchase no., supplier or bill no.…"
        emptyText="No purchases in this period."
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

      <Modal open={newOpen} onClose={() => setNewOpen(false)} title="New Purchase Invoice" size="full">
        <InvoiceEditor
          mode="purchase"
          categories={(props.categories ?? []).map((c) => ({ id: s(c.id), name: s(c.name) }))}
          parties={suppliers}
          products={productOptions}
          units={unitList}
          banks={bankOptions}
          gstEnabled={false}
          gstRate={0}
          rateEdit
          seeCost={props.seeCost}
          onSubmit={async (input) => (await createPurchaseAction(input)) as unknown as ActionResult}
          onClose={() => setNewOpen(false)}
          onSaved={(res) => {
            const inv = (res.invoice as Rec) ?? res;
            setSavedInvoice({ id: s(inv.id), number: s(inv.number) || "purchase" });
            if (res.warnings?.length) setWarnings(res.warnings);
            setNewOpen(false);
            router.refresh();
          }}
        />
      </Modal>

      {viewModal}
      {returnModal}
      {cancelDialog}
        {cancelReturnDialog}
    </div>
  );
}

function PurchaseView({
  detail, partyName, productName, canCancel, canPrint, seeCost, onClose, onCancel, onReturn, onCancelReturn,
}: {
  detail: Detail;
  partyName: string;
  productName: (id: unknown) => string;
  canCancel: boolean;
  canPrint: boolean;
  seeCost: boolean;
  onClose: () => void;
  onCancel: () => void;
  onReturn: () => void;
  onCancelReturn: (ret: Rec) => void;
}) {
  const inv = detail.invoice;
  const cancelled = s(inv.status) === "cancelled";
  return (
    <Modal open onClose={onClose} title={`Purchase ${s(inv.number)}`} size="wide">
      <div className="form-grid">
        <div><b>Supplier:</b> {partyName}</div>
        <div><b>Date:</b> {fmtDate(s(inv.date))}</div>
        <div><b>Supplier Bill:</b> {s(inv.supplier_bill_no) || "—"}{inv.supplier_bill_date ? ` (${fmtDate(s(inv.supplier_bill_date))})` : ""}</div>
        <div><b>Status:</b> <StatusBadge status={s(inv.status)} /></div>
      </div>
      {cancelled && inv.cancel_reason ? <div className="warning-box">Cancelled: {s(inv.cancel_reason)}</div> : null}
      <div className="table-scroll" style={{ marginTop: 10 }}>
        <table className="data-table">
          <thead>
            <tr><th>Product</th><th className="num">Qty</th><th className="num">Rate</th><th className="num">Disc %</th><th className="num">Amount</th>{seeCost && <th className="num">Landed Cost</th>}</tr>
          </thead>
          <tbody>
            {detail.lines.map((l, i) => (
              <tr key={s(l.id) || i}>
                <td>{productName(l.product_id)}</td>
                <td className="num">{fmtNum(n(l.qty))}</td>
                <td className="num">{fmtMoney(l.rate as number)}</td>
                <td className="num">{fmtNum(n(l.discount_pct))}</td>
                <td className="num">{fmtMoney(l.amount as number)}</td>
                {seeCost && <td className="num">{fmtMoney(l.landed_unit_cost as number)}</td>}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="totals-box" style={{ marginTop: 10 }}>
        <div className="t-row"><span>Gross Total</span><span>{fmtMoney(inv.gross_total as number)}</span></div>
        <div className="t-row"><span>Discount</span><span>- {fmtMoney(inv.discount_total as number)}</span></div>
        <div className="t-row"><span>Additional Costs{inv.landed ? " (landed)" : ""}</span><span>+ {fmtMoney(inv.other_charges as number)}</span></div>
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
          <h3 style={{ marginTop: 14 }}>Returns Against This Purchase</h3>
          <div className="table-scroll">
            <table className="data-table">
              <thead><tr><th>Return No.</th><th>Date</th><th>Reason</th><th className="num">Total</th><th>Status</th><th>Action</th></tr></thead>
              <tbody>
                {detail.returns.map((r, i) => (
                  <tr key={s(r.id) || i}>
                    <td>{s(r.number)}</td>
                    <td>{fmtDate(s(r.date))}</td>
                    <td>{s(r.reason)}</td>
                    <td className="num">{fmtMoney(r.total as number)}</td>
                    <td><StatusBadge status={s(r.status)} /></td>
                    <td>{canCancel && s(r.status) !== "cancelled" ? <button type="button" className="btn btn-small btn-danger" onClick={() => onCancelReturn(r)}>Cancel Return</button> : null}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      <div className="modal-foot">
        {canPrint && <Link className="btn" href={`/purchases/${s(inv.id)}/print`}>Print</Link>}
        {!cancelled && <button type="button" className="btn" onClick={onReturn}>Create Return</button>}
        {!cancelled && <Link className="btn" href={`/cash-bank?action=pay&party=${s(inv.party_id)}`}>Pay Supplier</Link>}
        {canCancel && !cancelled && <button type="button" className="btn btn-danger" onClick={onCancel}>Cancel Purchase</button>}
        <button type="button" className="btn btn-primary" onClick={onClose}>Close</button>
      </div>
    </Modal>
  );
}

function PurchaseReturnEditor({
  open, detail, productName, onClose, onSaved,
}: {
  open: boolean;
  detail: Detail;
  productName: (id: unknown) => string;
  onClose: () => void;
  onSaved: () => void;
}) {
  const [date, setDate] = useState(todayISO());
  const [reason, setReason] = useState("");
  const [qty, setQty] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const returnedBase = (lineId: string) =>
    detail.returns
      .filter((r) => s(r.status) !== "cancelled")
      .flatMap((r) => (Array.isArray(r.lines) ? (r.lines as Rec[]) : []))
      .filter((l) => s(l.purchase_line_id) === lineId || s(l.sale_line_id) === lineId)
      .reduce((a, l) => a + n(l.qty_base), 0);

  const submit = async () => {
    setError(null);
    if (!reason.trim()) { setError("Reason is required for a return."); return; }
    const lines = detail.lines
      .map((l) => ({ purchase_line_id: s(l.id), qty_base: Number(qty[s(l.id)] || 0) }))
      .filter((l) => l.qty_base > 0);
    if (!lines.length) { setError("Enter a return quantity for at least one line."); return; }
    setBusy(true);
    const res = (await createPurchaseReturnAction({
      invoice_id: s(detail.invoice.id),
      date,
      reason: reason.trim(),
      lines,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) onSaved();
    else setError(errText(res, "Could not save the return."));
  };

  return (
    <Modal open={open} onClose={onClose} title={`Purchase Return — ${s(detail.invoice.number)}`} size="wide">
      {error && <div className="error">{error}</div>}
      <div className="form-grid">
        <FormField label="Return Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} /></FormField>
        <FormField label="Reason" required><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Damaged in transit, wrong item" /></FormField>
      </div>
      <div className="table-scroll">
        <table className="data-table">
          <thead>
            <tr><th>Product</th><th className="num">Purchased (base)</th><th className="num">Already Returned</th><th>Return Qty (base)</th></tr>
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
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="note">Stock must be available for the returned quantity (negative-stock rule applies).</p>
      <div className="modal-foot">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={submit}>{busy ? "Saving…" : "Save Return"}</button>
      </div>
    </Modal>
  );
}
