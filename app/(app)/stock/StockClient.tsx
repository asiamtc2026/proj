"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { openingStockAction } from "@/app/actions/inventory";
import { physicalCountAction, stockAdjustmentAction } from "@/app/actions/stock";
import { deleteStockEntryAction } from "@/app/actions/editdelete";
import { EmptyState, PrintShell } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { Modal } from "@/components/Modal";
import { NavSelect } from "@/components/NavSelect";
import { ProductPicker, type ProductOption } from "@/components/Pickers";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, fmtNum, todayISO } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

export default function StockClient({
  tab: initialTab, summary, summaryTotals, products, ledger, productId, asOf, filter, from, to,
  canAdd, canExport, seeCost,
}: {
  tab: string;
  summary: Rec[];
  summaryTotals: Rec | null;
  products: Rec[];
  ledger: Rec[];
  productId: string;
  asOf: string;
  filter: string;
  from: string;
  to: string;
  canAdd: boolean;
  canExport: boolean;
  seeCost: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(initialTab, "/stock");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [stockFilter, setStockFilter] = useState(filter || "all");

  const productOptions: ProductOption[] = products.map((p) => ({
    id: s(p.id), name: s(p.name), code: s(p.code), barcode: s(p.barcode) || null,
    qty_on_hand: n(p.qty_on_hand), price_retail: n(p.price_retail), cost_price: n(p.cost_price),
    base_unit_id: s(p.base_unit_id),
    units: Array.isArray(p.units) ? (p.units as Rec[]).map((u) => ({ unit_id: s(u.unit_id), factor: n(u.factor) })) : [],
  }));
  const prodById = (id: string) => products.find((p) => s(p.id) === id);

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
    </>
  );

  /* ---------------- Summary ---------------- */
  const summaryRows = useMemo(() => {
    const rows = summary.length ? summary : products;
    return rows.filter((r) => {
      const qty = n(r.qty_on_hand ?? r.qty);
      const reorder = n(r.reorder_level);
      if (stockFilter === "low") return qty > 0 && reorder > 0 && qty <= reorder;
      if (stockFilter === "out") return qty <= 0;
      if (stockFilter === "lowout") return qty <= 0 || (reorder > 0 && qty <= reorder);
      return true;
    });
  }, [summary, products, stockFilter]);

  const totalQty = summaryTotals ? n(summaryTotals.qty ?? summaryTotals.total_qty) : summaryRows.reduce((a, r) => a + n(r.qty_on_hand ?? r.qty), 0);
  const totalValue = summaryTotals ? n(summaryTotals.value ?? summaryTotals.total_value) : summaryRows.reduce((a, r) => a + n(r.value ?? n(r.qty_on_hand ?? r.qty) * n(r.avg_cost)), 0);

  const summaryCols: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code ?? prodById(s(r.product_id))?.code) },
    { key: "name", label: "Product", value: (r) => s(r.name ?? r.product_name ?? prodById(s(r.product_id))?.name), render: (r) => <Link href={`/stock?tab=ledger&product=${s(r.product_id ?? r.id)}`}>{s(r.name ?? r.product_name ?? prodById(s(r.product_id))?.name)}</Link> },
    {
      key: "flows", label: "Flow → Batch",
      value: (r) => {
        const p = prodById(s(r.product_id ?? r.id));
        const fls = Array.isArray(p?.flows) ? (p.flows as Rec[]) : [];
        return fls.map((fl) => `${s(fl.name)} (${(Array.isArray(fl.batches) ? (fl.batches as Rec[]) : []).map((b) => s(b.batch_no)).join(", ") || "no batch"})`).join("; ") || "No flow yet";
      },
      render: (r) => {
        const p = prodById(s(r.product_id ?? r.id));
        const fls = Array.isArray(p?.flows) ? (p.flows as Rec[]) : [];
        if (!fls.length) return <span className="muted">No flow yet</span>;
        return (
          <span>
            {fls.map((fl) => (
              <span key={s(fl.id)} style={{ display: "block" }}>
                <b>{s(fl.name)}</b>
                <span className="muted"> → {(Array.isArray(fl.batches) ? (fl.batches as Rec[]) : []).length ? (fl.batches as Rec[]).map((b) => `${s(b.batch_no)} (${fmtNum(n(b.qty_on_hand))})`).join(", ") : "no batch"}</span>
              </span>
            ))}
          </span>
        );
      },
    },
    { key: "qty", label: "Qty on Hand", numeric: true, value: (r) => n(r.qty_on_hand ?? r.qty), render: (r) => fmtNum(n(r.qty_on_hand ?? r.qty)) },
    ...(seeCost ? [
      { key: "avg", label: "Avg Cost", numeric: true, value: (r: Rec) => n(r.avg_cost), render: (r: Rec) => fmtMoney(r.avg_cost as number) } as Column<Rec>,
      { key: "value", label: "Stock Value", numeric: true, value: (r: Rec) => n(r.value ?? n(r.qty_on_hand ?? r.qty) * n(r.avg_cost)), render: (r: Rec) => fmtMoney(n(r.value ?? n(r.qty_on_hand ?? r.qty) * n(r.avg_cost))) } as Column<Rec>,
    ] : []),
    { key: "reorder", label: "Reorder Level", numeric: true, value: (r) => n(r.reorder_level ?? prodById(s(r.product_id))?.reorder_level), render: (r) => fmtNum(n(r.reorder_level ?? prodById(s(r.product_id))?.reorder_level)) },
    {
      key: "status", label: "Status", sortable: false,
      value: (r) => { const q = n(r.qty_on_hand ?? r.qty); const rl = n(r.reorder_level ?? prodById(s(r.product_id))?.reorder_level); return q <= 0 ? "Out of stock" : rl > 0 && q <= rl ? "Low stock" : "In stock"; },
      render: (r) => { const q = n(r.qty_on_hand ?? r.qty); const rl = n(r.reorder_level ?? prodById(s(r.product_id))?.reorder_level); return q <= 0 ? <span className="badge badge-red">Out of stock</span> : rl > 0 && q <= rl ? <span className="badge badge-amber">Low stock</span> : <span className="badge badge-green">In stock</span>; },
    },
  ];

  /* ---------------- Opening stock ---------------- */
  const [openOpen, setOpenOpen] = useState(false);
  const [openLines, setOpenLines] = useState<{ product_id: string; qty: string; unit_cost: string }[]>([{ product_id: "", qty: "", unit_cost: "" }]);
  const [openDate, setOpenDate] = useState(todayISO());
  const submitOpening = async () => {
    const lines = openLines.filter((l) => l.product_id && Number(l.qty) > 0).map((l) => ({ product_id: l.product_id, qty_base: Number(l.qty), unit_cost: Number(l.unit_cost || 0) }));
    if (!lines.length) { setError("Add at least one product with quantity."); return; }
    setBusy(true); setError(null);
    const res = (await openingStockAction({ date: openDate, lines })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Opening stock saved."); setOpenOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save opening stock."));
  };

  /* ---------------- Adjustment ---------------- */
  const [adjOpen, setAdjOpen] = useState(false);
  const [adj, setAdj] = useState({ date: todayISO(), product_id: "", type: "shortage", qty: "", reason: "" });
  const submitAdjustment = async () => {
    if (!adj.reason.trim()) { setError("Reason is mandatory for a stock adjustment."); return; }
    const qty = Number(adj.qty);
    if (!adj.product_id || !(qty > 0)) { setError("Select a product and enter a quantity."); return; }
    setBusy(true); setError(null);
    const reason = adj.type === "damage" || adj.type === "breakage"
      ? `${adj.type === "damage" ? "Damage" : "Breakage"}: ${adj.reason.trim()}`
      : adj.reason.trim();
    const res = (await stockAdjustmentAction({
      date: adj.date,
      product_id: adj.product_id,
      type: adj.type === "excess" ? "excess" : "shortage",
      qty_base: qty,
      reason,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Stock adjustment posted."); setAdjOpen(false); router.refresh(); }
    else setError(errText(res, "Could not post the adjustment."));
  };

  /* ---------------- Physical count ---------------- */
  const [countDate, setCountDate] = useState(todayISO());
  const [counted, setCounted] = useState<Record<string, string>>({});
  const submitCount = async () => {
    const lines = Object.entries(counted)
      .filter(([, v]) => v !== "")
      .map(([product_id, v]) => ({ product_id, counted_qty: Number(v) }));
    if (!lines.length) { setError("Enter counted quantities for at least one product."); return; }
    setBusy(true); setError(null);
    const res = (await physicalCountAction({ date: countDate, counts: lines })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Physical count saved — adjustment created for differences."); setCounted({}); router.refresh(); }
    else setError(errText(res, "Could not save the physical count."));
  };

  if (tab === "ledger") {
    const ledgerRows = ledger.map((r, i) => {
      const running = ledger.slice(0, i + 1).reduce((a, x) => a + n(x.qty_in) - n(x.qty_out), 0);
      return { ...r, _running: r.running_qty !== undefined ? n(r.running_qty) : r.running_balance !== undefined ? n(r.running_balance) : r.balance !== undefined ? n(r.balance) : running };
    });
    const cols: Column<Rec>[] = [
      { key: "date", label: "Date", value: (r) => s(r.date), render: (r) => fmtDate(s(r.date)) },
      { key: "doc", label: "Document", value: (r) => `${s(r.doc_type)} ${s(r.doc_number)}`, render: (r) => <span>{s(r.doc_number)}<div className="muted">{s(r.doc_type).replace(/_/g, " ")}</div></span> },
      { key: "in", label: "Qty In", numeric: true, value: (r) => n(r.qty_in), render: (r) => (n(r.qty_in) ? fmtNum(n(r.qty_in)) : "—") },
      { key: "out", label: "Qty Out", numeric: true, value: (r) => n(r.qty_out), render: (r) => (n(r.qty_out) ? fmtNum(n(r.qty_out)) : "—") },
      { key: "bal", label: "Balance", numeric: true, value: (r) => n(r._running), render: (r) => fmtNum(n(r._running)) },
      ...(seeCost ? [
        { key: "cost", label: "Unit Cost / COGS", numeric: true, value: (r: Rec) => n(r.unit_cost ?? r.cogs), render: (r: Rec) => fmtMoney(n(r.unit_cost ?? r.cogs)) } as Column<Rec>,
        { key: "avg", label: "Avg Cost After", numeric: true, value: (r: Rec) => n(r.avg_cost_after), render: (r: Rec) => fmtMoney(r.avg_cost_after as number) } as Column<Rec>,
      ] : []),
      { key: "reason", label: "Reason", value: (r) => s(r.reason) },
      {
        key: "actions", label: "Actions", sortable: false,
        render: (r) => {
          const docType = s(r.doc_type);
          const docId = s(r.doc_id);
          if (!docId) return <span className="muted">—</span>;
          // Sale/purchase movements are edited/deleted in their own module
          // (deep link opens that invoice's Edit form / Delete confirm).
          if (docType === "sale") {
            return (
              <span className="row-actions">
                <Link className="btn btn-small" href={`/sales?view=${docId}&edit=1`}>Edit</Link>
                <Link className="btn btn-small btn-danger" href={`/sales?view=${docId}&delete=1`}>Delete</Link>
              </span>
            );
          }
          if (docType === "purchase") {
            return (
              <span className="row-actions">
                <Link className="btn btn-small" href={`/purchases?view=${docId}&edit=1`}>Edit</Link>
                <Link className="btn btn-small btn-danger" href={`/purchases?view=${docId}&delete=1`}>Delete</Link>
              </span>
            );
          }
          // Return movements: the movement only carries the return id, not
          // its invoice id, so link to the returns list where the invoice
          // View holds each return's Edit/Delete.
          if (docType === "sale_return") {
            return <Link className="btn btn-small" href="/sales?tab=returns">Edit / Delete in Sales Returns</Link>;
          }
          if (docType === "purchase_return") {
            return <Link className="btn btn-small" href="/purchases?tab=returns">Edit / Delete in Purchase Returns</Link>;
          }
          if (docType === "reversal") return <span className="muted">Reversal</span>;
          if (docType === "opening" || docType === "adjustment") {
            return (
              <button type="button" className="btn btn-small btn-danger" disabled={busy}
                onClick={async () => {
                  if (busy) return;
                  if (!window.confirm("Delete this stock entry? Stock and ledger effects will be reversed.")) return;
                  setBusy(true); setError(null);
                  const res = (await deleteStockEntryAction(docId)) as unknown as ActionResult;
                  setBusy(false);
                  if (res.ok) { toast("Stock entry deleted — effects reversed."); router.refresh(); }
                  else setError(errText(res, "Could not delete the stock entry."));
                }}>Delete</button>
            );
          }
          return <span className="muted">—</span>;
        },
      },
    ];
    const prod = prodById(productId);
    return (
      <div className="card">
        {banners}
        <div className="filter-bar">
          <FormField label="Product">
            <NavSelect value={productId} onNavigate={(v) => router.push(`/stock?tab=ledger&product=${v}`)}>
              <option value="">Select a product…</option>
              {products.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.code)} — {s(p.name)}</option>)}
            </NavSelect>
          </FormField>
          <FormField label="From"><input type="date" defaultValue={from} id="led-from" /></FormField>
          <FormField label="To"><input type="date" defaultValue={to} id="led-to" /></FormField>
          <button type="button" className="btn btn-small btn-primary" onClick={() => {
            const f = (document.getElementById("led-from") as HTMLInputElement)?.value ?? "";
            const t = (document.getElementById("led-to") as HTMLInputElement)?.value ?? "";
            router.push(`/stock?tab=ledger&product=${productId}&from=${f}&to=${t}`);
          }}>Apply</button>
        </div>
        {prod ? (
          <>
            <h2>{s(prod.code)} — {s(prod.name)} <span className="note">(on hand: {fmtNum(n(prod.qty_on_hand))})</span></h2>
            <DataTable rows={ledgerRows} columns={cols} exportName="stock-ledger" canExport={canExport} emptyText="No stock movements for this product in the selected period." />
            <p className="note">Sale/purchase rows open Edit/Delete in Sales/Purchases. Return rows are edited/deleted from the invoice View in the Returns tab. Opening/adjustment entries delete here with full stock and ledger reversal.</p>
          </>
        ) : (
          <EmptyState text="Select a product to see its stock ledger." />
        )}
      </div>
    );
  }

  if (tab === "opening") {
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Opening Stock</h2>
          <div className="spacer">{canAdd && <button type="button" className="btn btn-primary" onClick={() => setOpenOpen(true)}>+ Opening Stock Entry</button>}</div>
        </div>
        <p className="note">Opening stock is entered once at system start (quantity + cost per product). It posts Dr Inventory / Cr Capital and appears in each product&apos;s stock ledger as an &quot;opening&quot; movement.</p>
        <DataTable
          rows={products}
          columns={[
            { key: "code", label: "Code", value: (r) => s(r.code) },
            { key: "name", label: "Product", value: (r) => s(r.name), render: (r) => <Link href={`/stock?tab=ledger&product=${s(r.id)}`}>{s(r.name)}</Link> },
            { key: "qty", label: "Current Qty", numeric: true, value: (r) => n(r.qty_on_hand), render: (r) => fmtNum(n(r.qty_on_hand)) },
            ...(seeCost ? [{ key: "avg", label: "Avg Cost", numeric: true, value: (r: Rec) => n(r.avg_cost), render: (r: Rec) => fmtMoney(r.avg_cost as number) } as Column<Rec>] : []),
          ]}
          exportName="opening-stock-products"
          canExport={canExport}
          emptyText="No products yet. Add products in Inventory first."
        />
        <Modal open={openOpen} onClose={() => setOpenOpen(false)} title="Opening Stock Entry" size="wide">
          {error && <div className="error">{error}</div>}
          <FormField label="Date" required><input type="date" value={openDate} onChange={(e) => setOpenDate(e.target.value)} /></FormField>
          {openLines.map((l, i) => (
            <div key={i} className="form-grid-3" style={{ alignItems: "end" }}>
              <FormField label="Product">
                <ProductPicker products={productOptions} value={l.product_id} onChange={(id) => setOpenLines(openLines.map((x, xi) => (xi === i ? { ...x, product_id: id } : x)))} />
              </FormField>
              <FormField label="Quantity (base unit)"><input type="number" min="0" step="1" value={l.qty} onChange={(e) => setOpenLines(openLines.map((x, xi) => (xi === i ? { ...x, qty: e.target.value } : x)))} /></FormField>
              <FormField label="Unit Cost (Rs)"><input type="number" min="0" step="0.01" value={l.unit_cost} onChange={(e) => setOpenLines(openLines.map((x, xi) => (xi === i ? { ...x, unit_cost: e.target.value } : x)))} /></FormField>
            </div>
          ))}
          <button type="button" className="btn btn-small" onClick={() => setOpenLines([...openLines, { product_id: "", qty: "", unit_cost: "" }])}>+ Add Product</button>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={() => setOpenOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submitOpening}>{busy ? "Saving…" : "Save Opening Stock"}</button>
          </div>
        </Modal>
      </div>
    );
  }

  if (tab === "adjustments") {
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Stock Adjustments</h2>
          <div className="spacer">{canAdd && <button type="button" className="btn btn-primary" onClick={() => setAdjOpen(true)}>+ New Adjustment</button>}</div>
        </div>
        <p className="note">Adjustments cover breakage, damage, shortage, excess and count corrections. A reason is mandatory. Each adjustment appears in the product&apos;s stock ledger and posts to the Stock Adjustment Gain/Loss accounts.</p>
        <DataTable
          rows={products}
          columns={[
            { key: "code", label: "Code", value: (r) => s(r.code) },
            { key: "name", label: "Product", value: (r) => s(r.name) },
            { key: "qty", label: "Current Qty", numeric: true, value: (r) => n(r.qty_on_hand), render: (r) => fmtNum(n(r.qty_on_hand)) },
            { key: "actions", label: "Actions", sortable: false, render: (r) => (
              <span className="row-actions">
                {canAdd && <button type="button" className="btn btn-small" onClick={() => { setAdj({ ...adj, product_id: s(r.id) }); setAdjOpen(true); }}>Adjust</button>}
                <Link className="btn btn-small" href={`/stock?tab=ledger&product=${s(r.id)}`}>Ledger</Link>
              </span>
            ) },
          ]}
          exportName="stock-adjustment-products"
          canExport={canExport}
          emptyText="No products yet."
        />
        <Modal open={adjOpen} onClose={() => setAdjOpen(false)} title="New Stock Adjustment">
          {error && <div className="error">{error}</div>}
          <FormField label="Date" required><input type="date" value={adj.date} onChange={(e) => setAdj({ ...adj, date: e.target.value })} /></FormField>
          <FormField label="Product" required>
            <ProductPicker products={productOptions} value={adj.product_id} onChange={(id) => setAdj({ ...adj, product_id: id })} showCost={seeCost} />
          </FormField>
          <div className="form-grid">
            <FormField label="Type" required>
              <select value={adj.type} onChange={(e) => setAdj({ ...adj, type: e.target.value })}>
                <option value="shortage">Shortage (stock out)</option>
                <option value="damage">Damage (stock out)</option>
                <option value="breakage">Breakage (stock out)</option>
                <option value="excess">Excess / Found (stock in)</option>
              </select>
            </FormField>
            <FormField label="Quantity" required><input type="number" min="0" step="1" value={adj.qty} onChange={(e) => setAdj({ ...adj, qty: e.target.value })} /></FormField>
          </div>
          <FormField label="Reason" required><textarea rows={2} value={adj.reason} onChange={(e) => setAdj({ ...adj, reason: e.target.value })} placeholder="Why is this adjustment needed?" /></FormField>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={() => setAdjOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy} onClick={submitAdjustment}>{busy ? "Posting…" : "Post Adjustment"}</button>
          </div>
        </Modal>
      </div>
    );
  }

  if (tab === "count") {
    return (
      <div>
        <div className="card no-print">
          {banners}
          <div className="toolbar">
            <h2 style={{ margin: 0 }}>Physical Stock Count</h2>
            <div className="spacer"><PrintButton label="Print Count Sheet" /></div>
          </div>
          <p className="note">Print the sheet, count the godown, then enter counted quantities. Saving creates one adjustment for all differences.</p>
          <div className="filter-bar">
            <FormField label="Count Date"><input type="date" value={countDate} onChange={(e) => setCountDate(e.target.value)} /></FormField>
            <button type="button" className="btn btn-primary" disabled={busy || !canAdd} onClick={submitCount}>{busy ? "Saving…" : "Save Count & Create Adjustment"}</button>
          </div>
        </div>
        <div className="card">
          <PrintShell title={`Physical Stock Count Sheet — ${fmtDate(countDate)}`}>
            <div className="table-scroll">
              <table className="data-table print-table">
                <thead>
                  <tr><th>Code</th><th>Product</th><th className="num">System Qty</th><th className="num">Counted Qty</th><th className="num">Difference</th></tr>
                </thead>
                <tbody>
                  {products.filter((p) => p.active !== false).map((p) => {
                    const sys = n(p.qty_on_hand);
                    const cv = counted[s(p.id)];
                    const diff = cv === undefined || cv === "" ? null : Number(cv) - sys;
                    return (
                      <tr key={s(p.id)}>
                        <td>{s(p.code)}</td>
                        <td>{s(p.name)}</td>
                        <td className="num">{fmtNum(sys)}</td>
                        <td className="num">
                          <input
                            className="inp no-print" type="number" min="0" step="1" style={{ maxWidth: 110, marginLeft: "auto" }}
                            value={cv ?? ""} onChange={(e) => setCounted({ ...counted, [s(p.id)]: e.target.value })}
                            aria-label={`Counted qty for ${s(p.name)}`}
                          />
                          <span className="print-only">________</span>
                        </td>
                        <td className="num">{diff === null ? "—" : <span className={diff === 0 ? "" : diff > 0 ? "pos" : "neg"}>{diff > 0 ? "+" : ""}{fmtNum(diff)}</span>}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="sig-row">
              <div className="sig">Counted By</div>
              <div className="sig">Checked By</div>
            </div>
          </PrintShell>
        </div>
      </div>
    );
  }

  /* Summary (default) */
  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Stock Summary{asOf ? ` — as of ${fmtDate(asOf)}` : ""}</h2>
        <div className="spacer no-print">
          <PrintButton label="Print Stock Report" />
        </div>
      </div>
      <div className="filter-bar no-print">
        <FormField label="Closing stock as of">
          <input type="date" defaultValue={asOf} id="asof-input" />
        </FormField>
        <button type="button" className="btn btn-small btn-primary" onClick={() => {
          const v = (document.getElementById("asof-input") as HTMLInputElement)?.value ?? "";
          router.push(v ? `/stock?asof=${v}` : "/stock");
        }}>Apply</button>
        {asOf && <button type="button" className="btn btn-small" onClick={() => router.push("/stock")}>Clear (current)</button>}
        <FormField label="Stock filter">
          <select value={stockFilter} onChange={(e) => setStockFilter(e.target.value)}>
            <option value="all">All products</option>
            <option value="lowout">Low + Out of stock</option>
            <option value="low">Low stock only</option>
            <option value="out">Out of stock only</option>
          </select>
        </FormField>
      </div>
      <DataTable
        rows={summaryRows}
        columns={summaryCols}
        exportName="stock-summary"
        canExport={canExport}
        emptyText="No stock records. Enter opening stock or a purchase to begin."
        rowClass={(r) => { const q = n(r.qty_on_hand ?? r.qty); const rl = n(r.reorder_level ?? prodById(s(r.product_id))?.reorder_level); return q <= 0 ? "row-danger" : rl > 0 && q <= rl ? "row-warn" : ""; }}
        footer={
          <tfoot>
            <tr className="total-row">
              <td colSpan={2}>Total ({summaryRows.length} products)</td>
              <td className="num">{fmtNum(totalQty)}</td>
              {seeCost && <><td></td><td className="num">{fmtMoney(totalValue)}</td></>}
              <td colSpan={2}></td>
            </tr>
          </tfoot>
        }
      />
    </div>
  );
}
