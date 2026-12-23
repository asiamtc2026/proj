"use client";

import { toast } from "@/components/Toast";
import { useClientTab } from "@/components/useClientTab";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useRef, useState } from "react";
import * as XLSX from "xlsx";
import {
  deactivateProductAction,
  deleteProductAction,
  deleteProductBatchAction,
  deleteProductFlowAction,
  importProductsAction,
  saveCategoryAction,
  saveProductAction,
  saveProductBatchAction,
  saveProductFlowAction,
  saveUnitAction,
} from "@/app/actions/inventory";
import { deleteMasterAction } from "@/app/actions/editdelete";
import Barcode from "@/components/Barcode";
import { EmptyState, StatusBadge } from "@/components/Bits";
import { DataTable, type Column } from "@/components/DataTable";
import { FormField } from "@/components/Fields";
import { ConfirmDialog, Modal } from "@/components/Modal";
import { NavSelect } from "@/components/NavSelect";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtDateTime, fmtMoney, fmtNum } from "@/components/format";
import { errText, type ActionResult } from "@/components/contract";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

interface AltUnit { unit_id: string; factor: string }

interface FlowBatch {
  id: string;
  batch_no: string;
  expiry_date: string | null;
  qty_on_hand: number;
  active: boolean;
}
interface ProdFlow {
  id: string;
  name: string;
  active: boolean;
  batches: FlowBatch[];
}

function normBatch(v: unknown): FlowBatch {
  const b = (v && typeof v === "object" ? v : {}) as Rec;
  return {
    id: s(b.id),
    batch_no: s(b.batch_no),
    expiry_date: b.expiry_date ? s(b.expiry_date).slice(0, 10) : null,
    qty_on_hand: n(b.qty_on_hand),
    active: b.active !== false,
  };
}
function normFlows(v: unknown): ProdFlow[] {
  if (!Array.isArray(v)) return [];
  return v.map((item) => {
    const fl = (item && typeof item === "object" ? item : {}) as Rec;
    return {
      id: s(fl.id),
      name: s(fl.name),
      active: fl.active !== false,
      batches: Array.isArray(fl.batches) ? fl.batches.map(normBatch) : [],
    };
  }).filter((fl) => fl.id);
}

function emptyProduct(): Rec {
  return {
    id: "", code: "", barcode: "", name: "", category_id: "", subcategory_id: "",
    brand: "", size: "", colour: "", description: "", image_url: "", base_unit_id: "",
    cost_price: "", price_retail: "", price_wholesale: "", price_dealer: "", min_price: "",
    reorder_level: "", max_level: "", active: true,
  };
}

export default function InventoryClient({
  tab: initialTab, products, categories, units, priceHistory, historyProduct, historyProductId,
  canAdd, canEdit, canExport, seeCost,
}: {
  tab: string;
  products: Rec[];
  categories: Rec[];
  units: Rec[];
  priceHistory: Rec[];
  historyProduct: Rec | null;
  historyProductId: string;
  canAdd: boolean;
  canEdit: boolean;
  canExport: boolean;
  seeCost: boolean;
}) {
  const router = useRouter();
  const tab = useClientTab(initialTab, "/inventory");
  const [error, setError] = useState<string | null>(null);
  const [warning, setWarning] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const catName = (id: unknown) => s(categories.find((c) => s(c.id) === s(id))?.name) || "—";
  const unitName = (id: unknown) => s(units.find((u) => s(u.id) === s(id))?.name) || "—";

  /* ---------------- Products ---------------- */
  const [prodOpen, setProdOpen] = useState(false);
  const [form, setForm] = useState<Rec>(emptyProduct());
  const [altUnits, setAltUnits] = useState<AltUnit[]>([]);
  const [confirmDup, setConfirmDup] = useState(false);
  const [deactivateTarget, setDeactivateTarget] = useState<Rec | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Rec | null>(null);
  /* Flows & batches (inside the product edit modal) */
  const [flows, setFlows] = useState<ProdFlow[]>([]);
  const [newFlowName, setNewFlowName] = useState("");
  const [editingFlow, setEditingFlow] = useState<{ id: string; name: string } | null>(null);
  const [batchForms, setBatchForms] = useState<Record<string, { batch_no: string; expiry_date: string; editingId: string }>>({});
  const [flowError, setFlowError] = useState<string | null>(null);
  const [confirmDeleteFlowId, setConfirmDeleteFlowId] = useState("");
  const [confirmDeleteBatchId, setConfirmDeleteBatchId] = useState("");
  const [opBusyKeys, setOpBusyKeys] = useState<string[]>([]);
  const opBusyRef = useRef<Set<string>>(new Set());
  const opBusy = (key: string) => opBusyKeys.includes(key);
  /** Duplicate guard: same operation key can never run twice at once. */
  const runOp = async (key: string, fn: () => Promise<void>) => {
    if (opBusyRef.current.has(key)) return;
    opBusyRef.current.add(key);
    setOpBusyKeys((ks) => [...ks, key]);
    try {
      await fn();
    } finally {
      opBusyRef.current.delete(key);
      setOpBusyKeys((ks) => ks.filter((k) => k !== key));
    }
  };
  const [statusFilter, setStatusFilter] = useState("active");
  const [catFilter, setCatFilter] = useState("");

  const filteredProducts = useMemo(
    () =>
      products.filter((p) => {
        if (statusFilter === "active" && p.active === false) return false;
        if (statusFilter === "inactive" && p.active !== false) return false;
        if (catFilter && s(p.category_id) !== catFilter) return false;
        return true;
      }),
    [products, statusFilter, catFilter],
  );

  const openProduct = (p?: Rec) => {
    setError(null); setWarning(null); setFlowError(null);
    setNewFlowName(""); setEditingFlow(null); setBatchForms({});
    setConfirmDeleteFlowId(""); setConfirmDeleteBatchId("");
    if (p) {
      setForm({ ...emptyProduct(), ...p });
      const pu = Array.isArray(p.units) ? (p.units as Rec[]) : [];
      setAltUnits(pu.map((u) => ({ unit_id: s(u.unit_id), factor: s(u.factor) })));
      setFlows(normFlows(p.flows));
    } else {
      setForm(emptyProduct());
      setAltUnits([]);
      setFlows([]);
    }
    setProdOpen(true);
  };

  /* ---------------- Product delete + flows/batches ---------------- */
  const deleteProduct = () =>
    runOp("delete-product", async () => {
      if (!deleteTarget) return;
      const res = (await deleteProductAction(s(deleteTarget.id))) as unknown as ActionResult;
      if (res.ok) {
        toast("Product deleted.");
        setDeleteTarget(null);
        router.refresh();
      } else {
        // Referenced products are protected server-side; show that message.
        const msg = errText(res, "Could not delete the product.");
        toast(msg, true);
        setError(msg);
        setDeleteTarget(null);
      }
    });

  const flowFail = (res: ActionResult, fallback: string) => {
    const msg = errText(res, fallback);
    setFlowError(msg);
    toast(msg, true);
  };

  const saveFlow = (input: { id?: string; name: string }) =>
    runOp(input.id ? `save-flow:${input.id}` : "add-flow", async () => {
      const productId = s(form.id);
      if (!productId || !input.name.trim()) return;
      setFlowError(null);
      const res = (await saveProductFlowAction({
        id: input.id,
        product_id: productId,
        name: input.name.trim(),
        active: true,
      })) as unknown as ActionResult & { flow?: unknown };
      if (!res.ok) { flowFail(res, "Could not save the flow."); return; }
      const saved = normFlows([res.flow])[0];
      setFlows((prev) => {
        if (input.id) {
          return prev.map((fl) =>
            fl.id === input.id
              ? { ...fl, name: saved?.name || input.name.trim(), active: saved?.active ?? fl.active }
              : fl,
          );
        }
        const created: ProdFlow = saved ?? { id: "", name: input.name.trim(), active: true, batches: [] };
        return created.id ? [...prev, created] : prev;
      });
      if (input.id) setEditingFlow(null); else setNewFlowName("");
      toast(input.id ? "Flow updated." : "Flow added.");
      router.refresh();
    });

  const deleteFlow = (flow: ProdFlow) =>
    runOp(`delete-flow:${flow.id}`, async () => {
      setFlowError(null);
      const res = (await deleteProductFlowAction(flow.id)) as unknown as ActionResult;
      setConfirmDeleteFlowId("");
      if (!res.ok) { flowFail(res, "Could not delete the flow."); return; }
      setFlows((prev) => prev.filter((fl) => fl.id !== flow.id));
      if (editingFlow?.id === flow.id) setEditingFlow(null);
      toast("Flow deleted.");
      router.refresh();
    });

  const batchFormFor = (flowId: string) =>
    batchForms[flowId] ?? { batch_no: "", expiry_date: "", editingId: "" };
  const setBatchForm = (flowId: string, patch: Partial<{ batch_no: string; expiry_date: string; editingId: string }>) =>
    setBatchForms((prev) => ({ ...prev, [flowId]: { ...batchFormFor(flowId), ...patch } }));

  const saveBatch = (flow: ProdFlow) => {
    const bf = batchFormFor(flow.id);
    return runOp(bf.editingId ? `save-batch:${bf.editingId}` : `add-batch:${flow.id}`, async () => {
      const productId = s(form.id);
      if (!productId || !bf.batch_no.trim()) return;
      setFlowError(null);
      const res = (await saveProductBatchAction({
        id: bf.editingId || undefined,
        product_id: productId,
        flow_id: flow.id,
        batch_no: bf.batch_no.trim(),
        expiry_date: bf.expiry_date || null,
        active: true,
      })) as unknown as ActionResult & { batch?: unknown };
      if (!res.ok) { flowFail(res, "Could not save the batch."); return; }
      const savedRaw = res.batch && typeof res.batch === "object" ? normBatch(res.batch) : null;
      const saved: FlowBatch | null = savedRaw?.id
        ? { ...savedRaw, batch_no: savedRaw.batch_no || bf.batch_no.trim(), expiry_date: savedRaw.expiry_date ?? (bf.expiry_date || null) }
        : bf.editingId
          ? { id: bf.editingId, batch_no: bf.batch_no.trim(), expiry_date: bf.expiry_date || null, qty_on_hand: flow.batches.find((b) => b.id === bf.editingId)?.qty_on_hand ?? 0, active: true }
          : null;
      if (saved) {
        setFlows((prev) =>
          prev.map((fl) =>
            fl.id !== flow.id
              ? fl
              : {
                  ...fl,
                  batches: bf.editingId
                    ? fl.batches.map((b) => (b.id === bf.editingId ? { ...saved, qty_on_hand: b.qty_on_hand } : b))
                    : [...fl.batches, saved],
                },
          ),
        );
      }
      setBatchForm(flow.id, { batch_no: "", expiry_date: "", editingId: "" });
      toast(bf.editingId ? "Batch updated." : "Batch added.");
      router.refresh();
    });
  };

  const deleteBatch = (flow: ProdFlow, batch: FlowBatch) =>
    runOp(`delete-batch:${batch.id}`, async () => {
      setFlowError(null);
      const res = (await deleteProductBatchAction(batch.id)) as unknown as ActionResult;
      setConfirmDeleteBatchId("");
      if (!res.ok) { flowFail(res, "Could not delete the batch."); return; }
      setFlows((prev) =>
        prev.map((fl) => (fl.id === flow.id ? { ...fl, batches: fl.batches.filter((b) => b.id !== batch.id) } : fl)),
      );
      if (batchFormFor(flow.id).editingId === batch.id) {
        setBatchForm(flow.id, { batch_no: "", expiry_date: "", editingId: "" });
      }
      toast("Batch deleted.");
      router.refresh();
    });

  const submitProduct = async (confirmDuplicate = false) => {
    // Duplicate-name warning (spec): the backend allows same names, so warn here first.
    if (!confirmDuplicate) {
      const nameKey = s(form.name).trim().toLowerCase();
      const dup = products.some((p) => s(p.id) !== s(form.id) && s(p.name).trim().toLowerCase() === nameKey);
      if (dup) { setConfirmDup(true); setError(null); return; }
    }
    setBusy(true); setError(null);
    const payload: Rec = {
      id: s(form.id) || undefined,
      code: s(form.code).trim() || undefined,
      barcode: s(form.barcode).trim() || null,
      name: s(form.name).trim(),
      category_id: s(form.category_id),
      subcategory_id: s(form.subcategory_id) || null,
      brand: s(form.brand).trim() || null,
      size: s(form.size).trim() || null,
      colour: s(form.colour).trim() || null,
      description: s(form.description).trim() || null,
      image_url: s(form.image_url).trim() || null,
      base_unit_id: s(form.base_unit_id),
      cost_price: n(form.cost_price),
      price_retail: n(form.price_retail),
      price_wholesale: n(form.price_wholesale),
      price_dealer: n(form.price_dealer),
      min_price: n(form.min_price),
      reorder_level: n(form.reorder_level),
      max_level: n(form.max_level),
      active: form.active !== false,
      units: altUnits.filter((u) => u.unit_id && Number(u.factor) >= 1).map((u) => ({ unit_id: u.unit_id, factor: Number(u.factor) })),
    };
    const res = (await saveProductAction(payload as never)) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) {
      toast("Product saved.");
      setProdOpen(false); setConfirmDup(false);
      router.refresh();
    } else {
      setError(errText(res, "Could not save the product."));
    }
  };

  const productColumns: Column<Rec>[] = [
    { key: "code", label: "Code", value: (r) => s(r.code), render: (r) => <span><b>{s(r.code)}</b>{r.barcode ? <div className="muted">{s(r.barcode)}</div> : null}</span> },
    { key: "name", label: "Product", value: (r) => s(r.name), render: (r) => <span>{s(r.name)}{r.brand ? <div className="muted">{s(r.brand)}{r.size ? ` · ${s(r.size)}` : ""}{r.colour ? ` · ${s(r.colour)}` : ""}</div> : null}</span> },
    { key: "category", label: "Category", value: (r) => catName(r.category_id) },
    { key: "unit", label: "Base Unit", value: (r) => unitName(r.base_unit_id) },
    { key: "qty", label: "Stock", numeric: true, value: (r) => n(r.qty_on_hand), render: (r) => fmtNum(r.qty_on_hand as number) },
    ...(seeCost ? [{ key: "cost", label: "Cost", numeric: true, value: (r: Rec) => n(r.cost_price), render: (r: Rec) => fmtMoney(r.cost_price as number) } as Column<Rec>] : []),
    { key: "retail", label: "Retail", numeric: true, value: (r) => n(r.price_retail), render: (r) => fmtMoney(r.price_retail as number) },
    { key: "wholesale", label: "Wholesale", numeric: true, value: (r) => n(r.price_wholesale), render: (r) => fmtMoney(r.price_wholesale as number) },
    { key: "dealer", label: "Dealer", numeric: true, value: (r) => n(r.price_dealer), render: (r) => fmtMoney(r.price_dealer as number) },
    { key: "reorder", label: "Reorder", numeric: true, value: (r) => n(r.reorder_level), render: (r) => fmtNum(r.reorder_level as number) },
    { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
    {
      key: "actions", label: "Actions", sortable: false,
      render: (r) => (
        <span className="row-actions">
          {canEdit && <button type="button" className="btn btn-small" onClick={() => openProduct(r)}>Edit</button>}
          <Link className="btn btn-small" href={`/inventory?tab=history&product=${s(r.id)}`}>History</Link>
          {canEdit && r.active !== false && <button type="button" className="btn btn-small" onClick={() => setDeactivateTarget(r)}>Deactivate</button>}
          {canEdit && (
            <button
              type="button"
              className="btn btn-small btn-danger"
              disabled={opBusy("delete-product")}
              onClick={() => setDeleteTarget(r)}
            >
              Delete
            </button>
          )}
        </span>
      ),
    },
  ];

  /* ---------------- Categories / Units ---------------- */
  const [catOpen, setCatOpen] = useState(false);
  const [catForm, setCatForm] = useState<Rec>({ id: "", name: "", parent_id: "", active: true });
  const [unitOpen, setUnitOpen] = useState(false);
  const [unitForm, setUnitForm] = useState<Rec>({ id: "", name: "", active: true });
  const [deleteMasterTarget, setDeleteMasterTarget] = useState<{ table: "categories" | "units"; id: string; name: string; label: string } | null>(null);

  const deleteMaster = () =>
    runOp("delete-master", async () => {
      if (!deleteMasterTarget) return;
      setError(null);
      const res = (await deleteMasterAction(deleteMasterTarget.table, deleteMasterTarget.id)) as unknown as ActionResult;
      if (res.ok) {
        toast(`${deleteMasterTarget.label} deleted.`);
        setDeleteMasterTarget(null);
        router.refresh();
      } else {
        // Blocked (still in use): show the server reason plainly.
        const msg = errText(res, `Could not delete this ${deleteMasterTarget.label.toLowerCase()}. It may still be in use.`);
        setError(msg);
        toast(msg, true);
        setDeleteMasterTarget(null);
      }
    });

  const deleteMasterDialog = (
    <ConfirmDialog
      open={Boolean(deleteMasterTarget)}
      title={`Delete ${deleteMasterTarget?.label ?? ""}`}
      message={`Delete "${deleteMasterTarget?.name ?? ""}" permanently? This only works if no product or other record uses it — if it is in use, deletion will be blocked.`}
      confirmLabel={`Delete ${deleteMasterTarget?.label ?? ""}`}
      busy={opBusy("delete-master")}
      onCancel={() => { if (!opBusyRef.current.has("delete-master")) setDeleteMasterTarget(null); }}
      onConfirm={deleteMaster}
    />
  );

  const submitCategory = async () => {
    setBusy(true); setError(null);
    const res = (await saveCategoryAction({
      id: s(catForm.id) || undefined,
      name: s(catForm.name).trim(),
      parent_id: s(catForm.parent_id) || null,
      active: catForm.active !== false,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Category saved."); setCatOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save the category."));
  };

  const submitUnit = async () => {
    setBusy(true); setError(null);
    const res = (await saveUnitAction({
      id: s(unitForm.id) || undefined,
      name: s(unitForm.name).trim(),
      active: unitForm.active !== false,
    })) as unknown as ActionResult;
    setBusy(false);
    if (res.ok) { toast("Unit saved."); setUnitOpen(false); router.refresh(); }
    else setError(errText(res, "Could not save the unit."));
  };

  /* ---------------- Import ---------------- */
  const [importRows, setImportRows] = useState<Rec[]>([]);
  const [importResults, setImportResults] = useState<Rec[] | null>(null);
  const onImportFile = async (file: File) => {
    setError(null); setImportResults(null);
    try {
      const buf = await file.arrayBuffer();
      const wb = XLSX.read(buf);
      const ws = wb.Sheets[wb.SheetNames[0]];
      const json = XLSX.utils.sheet_to_json<Rec>(ws, { defval: "" });
      const norm = json.map((r) => {
        const o: Rec = {};
        for (const [k, v] of Object.entries(r)) o[k.trim().toLowerCase().replace(/\s+/g, "_")] = v;
        return o;
      });
      setImportRows(norm);
      if (!norm.length) setError("No rows found in this file. First row must be headers.");
    } catch {
      setError("Could not read this Excel file.");
    }
  };
  const runImport = async () => {
    setBusy(true); setError(null);
    // Map spreadsheet rows to ProductInput: resolve category/unit names to ids.
    const catByName = new Map(categories.map((c) => [s(c.name).trim().toLowerCase(), s(c.id)]));
    const unitByName = new Map(units.map((u) => [s(u.name).trim().toLowerCase(), s(u.id)]));
    const localErrors: string[] = [];
    const payload: Rec[] = [];
    importRows.forEach((r, i) => {
      const rowNo = i + 2; // header is row 1
      const name = s(r.name).trim();
      const catId = catByName.get(s(r.category ?? r.category_name).trim().toLowerCase()) ?? "";
      const unitId = unitByName.get(s(r.base_unit ?? r.unit).trim().toLowerCase()) ?? "";
      if (!name) { localErrors.push(`Row ${rowNo}: name is missing.`); return; }
      if (!catId) { localErrors.push(`Row ${rowNo}: category "${s(r.category)}" not found — add it in the Categories tab first.`); return; }
      if (!unitId) { localErrors.push(`Row ${rowNo}: base unit "${s(r.base_unit)}" not found — add it in the Units tab first.`); return; }
      payload.push({
        code: s(r.code).trim() || undefined,
        barcode: s(r.barcode).trim() || null,
        name,
        category_id: catId,
        subcategory_id: catByName.get(s(r.subcategory).trim().toLowerCase()) || null,
        brand: s(r.brand).trim() || null,
        size: s(r.size).trim() || null,
        colour: s(r.colour ?? r.color).trim() || null,
        description: s(r.description).trim() || null,
        image_url: s(r.image_url).trim() || null,
        base_unit_id: unitId,
        cost_price: n(r.cost_price),
        price_retail: n(r.price_retail),
        price_wholesale: n(r.price_wholesale),
        price_dealer: n(r.price_dealer),
        min_price: n(r.min_price),
        reorder_level: n(r.reorder_level),
        max_level: n(r.max_level),
        active: true,
        units: [],
      });
    });
    if (!payload.length) {
      setBusy(false);
      setImportResults(localErrors.map((e) => ({ error: e })));
      setError("Nothing could be imported — see the row errors below.");
      return;
    }
    const res = (await importProductsAction(payload as never)) as unknown as ActionResult & { created?: number; updated?: number; errors?: string[] };
    setBusy(false);
    if (res.ok) {
      const allErrors = [...localErrors, ...((res.errors as string[]) ?? [])];
      setImportResults(allErrors.map((e) => ({ error: e })));
      toast(`Import finished: ${res.created ?? 0} created, ${res.updated ?? 0} updated, ${allErrors.length} row error(s).`);
      router.refresh();
    } else setError(errText(res, "Import failed."));
  };

  /* ---------------- Labels ---------------- */
  const [labelIds, setLabelIds] = useState<string[]>([]);
  const labelProducts = products.filter((p) => labelIds.includes(s(p.id)));

  const banners = (
    <>
      {error && <div className="error">{error}</div>}
      {warning && <div className="warning-box">{warning}</div>}
    </>
  );

  if (tab === "categories") {
    const cols: Column<Rec>[] = [
      { key: "name", label: "Category", value: (r) => s(r.name) },
      { key: "parent", label: "Parent", value: (r) => (r.parent_id ? catName(r.parent_id) : "—") },
      { key: "products", label: "Products", numeric: true, value: (r) => products.filter((p) => s(p.category_id) === s(r.id) || s(p.subcategory_id) === s(r.id)).length },
      { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
      { key: "actions", label: "Actions", sortable: false, render: (r) => canEdit ? (
        <span className="row-actions">
          <button type="button" className="btn btn-small" onClick={() => { setCatForm({ ...r, parent_id: s(r.parent_id) }); setCatOpen(true); }}>Edit</button>
          <button type="button" className="btn btn-small btn-danger" disabled={opBusy("delete-master")} onClick={() => setDeleteMasterTarget({ table: "categories", id: s(r.id), name: s(r.name), label: "Category" })}>Delete</button>
        </span>
      ) : null },
    ];
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Categories</h2>
          <div className="spacer">{canAdd && <button type="button" className="btn btn-primary" onClick={() => { setCatForm({ id: "", name: "", parent_id: "", active: true }); setCatOpen(true); }}>+ Add Category</button>}</div>
        </div>
        <DataTable rows={categories} columns={cols} exportName="categories" canExport={canExport} emptyText="No categories yet." />
        <Modal open={catOpen} onClose={() => setCatOpen(false)} title={s(catForm.id) ? "Edit Category" : "Add Category"}>
          <FormField label="Name" required><input value={s(catForm.name)} onChange={(e) => setCatForm({ ...catForm, name: e.target.value })} required /></FormField>
          <FormField label="Parent category (optional)">
            <select value={s(catForm.parent_id)} onChange={(e) => setCatForm({ ...catForm, parent_id: e.target.value })}>
              <option value="">None (top level)</option>
              {categories.filter((c) => !c.parent_id && s(c.id) !== s(catForm.id)).map((c) => <option key={s(c.id)} value={s(c.id)}>{s(c.name)}</option>)}
            </select>
          </FormField>
          <label className="check-row"><input type="checkbox" checked={catForm.active !== false} onChange={(e) => setCatForm({ ...catForm, active: e.target.checked })} /> Active</label>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={() => setCatOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !s(catForm.name).trim()} onClick={submitCategory}>{busy ? "Saving…" : "Save Category"}</button>
          </div>
        </Modal>
        {deleteMasterDialog}
      </div>
    );
  }

  if (tab === "units") {
    const cols: Column<Rec>[] = [
      { key: "name", label: "Unit", value: (r) => s(r.name) },
      { key: "status", label: "Status", value: (r) => (r.active === false ? "inactive" : "active"), render: (r) => <StatusBadge status={r.active === false ? "inactive" : "active"} /> },
      { key: "actions", label: "Actions", sortable: false, render: (r) => canEdit ? (
        <span className="row-actions">
          <button type="button" className="btn btn-small" onClick={() => { setUnitForm({ ...r }); setUnitOpen(true); }}>Edit</button>
          <button type="button" className="btn btn-small btn-danger" disabled={opBusy("delete-master")} onClick={() => setDeleteMasterTarget({ table: "units", id: s(r.id), name: s(r.name), label: "Unit" })}>Delete</button>
        </span>
      ) : null },
    ];
    return (
      <div className="card">
        {banners}
        <div className="toolbar">
          <h2 style={{ margin: 0 }}>Units</h2>
          <div className="spacer">{canAdd && <button type="button" className="btn btn-primary" onClick={() => { setUnitForm({ id: "", name: "", active: true }); setUnitOpen(true); }}>+ Add Unit</button>}</div>
        </div>
        <p className="note">Conversion factors (e.g. 1 Carton = 144 Pieces) are set per product in the product form, under Alternate Units.</p>
        <DataTable rows={units} columns={cols} exportName="units" canExport={canExport} emptyText="No units yet." />
        <Modal open={unitOpen} onClose={() => setUnitOpen(false)} title={s(unitForm.id) ? "Edit Unit" : "Add Unit"}>
          <FormField label="Unit name" required hint="e.g. Piece, Dozen, Carton, Set"><input value={s(unitForm.name)} onChange={(e) => setUnitForm({ ...unitForm, name: e.target.value })} required /></FormField>
          <label className="check-row"><input type="checkbox" checked={unitForm.active !== false} onChange={(e) => setUnitForm({ ...unitForm, active: e.target.checked })} /> Active</label>
          <div className="modal-foot">
            <button type="button" className="btn" onClick={() => setUnitOpen(false)}>Cancel</button>
            <button type="button" className="btn btn-primary" disabled={busy || !s(unitForm.name).trim()} onClick={submitUnit}>{busy ? "Saving…" : "Save Unit"}</button>
          </div>
        </Modal>
        {deleteMasterDialog}
      </div>
    );
  }

  if (tab === "history") {
    const cols: Column<Rec>[] = [
      { key: "changed_at", label: "Date", value: (r) => s(r.changed_at), render: (r) => fmtDateTime(s(r.changed_at)) },
      { key: "field", label: "Price", value: (r) => s(r.field) },
      { key: "old", label: "Old", numeric: true, value: (r) => n(r.old_value), render: (r) => fmtMoney(r.old_value as number) },
      { key: "new", label: "New", numeric: true, value: (r) => n(r.new_value), render: (r) => fmtMoney(r.new_value as number) },
      { key: "source", label: "Source", value: (r) => s(r.source) },
      { key: "by", label: "Changed By", value: (r) => s(r.changed_by) },
    ];
    return (
      <div className="card">
        {banners}
        <div className="filter-bar">
          <FormField label="Product">
            <NavSelect value={historyProductId} onNavigate={(v) => router.push(`/inventory?tab=history&product=${v}`)}>
              <option value="">Select a product…</option>
              {products.map((p) => <option key={s(p.id)} value={s(p.id)}>{s(p.code)} — {s(p.name)}</option>)}
            </NavSelect>
          </FormField>
        </div>
        {historyProduct ? (
          <>
            <h2>{s(historyProduct.code)} — {s(historyProduct.name)}</h2>
            <DataTable rows={priceHistory} columns={cols} exportName="price-history" canExport={canExport} emptyText="No price changes recorded for this product." />
          </>
        ) : (
          <EmptyState text="Select a product to see its price history." />
        )}
      </div>
    );
  }

  if (tab === "labels") {
    return (
      <div>
        <div className="card no-print">
          {banners}
          <h2>Barcode Labels</h2>
          <p className="note">Tick products, then print. The barcode uses the product barcode, or its code when no barcode is set.</p>
          <div className="toolbar">
            <button type="button" className="btn btn-small" onClick={() => setLabelIds(products.filter((p) => p.active !== false).map((p) => s(p.id)))}>Select all active</button>
            <button type="button" className="btn btn-small" onClick={() => setLabelIds([])}>Clear</button>
            <div className="spacer"><PrintButton label="Print Labels" /></div>
          </div>
          <div style={{ maxHeight: 260, overflowY: "auto" }}>
            {products.map((p) => (
              <label key={s(p.id)} className="check-row">
                <input
                  type="checkbox"
                  checked={labelIds.includes(s(p.id))}
                  onChange={(e) => setLabelIds((ids) => (e.target.checked ? [...ids, s(p.id)] : ids.filter((x) => x !== s(p.id))))}
                />
                {s(p.code)} — {s(p.name)}
              </label>
            ))}
          </div>
        </div>
        <div className="card">
          {labelProducts.length === 0 ? (
            <EmptyState text="No products selected for labels." />
          ) : (
            <div className="labels-grid">
              {labelProducts.map((p) => (
                <div key={s(p.id)} className="label-card">
                  <div style={{ fontWeight: 700, fontSize: 13 }}>Younis Melamine</div>
                  <div style={{ fontSize: 13 }}>{s(p.name)}</div>
                  <div style={{ fontSize: 12 }}>{s(p.code)} · Rs {fmtMoney(p.price_retail as number)}</div>
                  <Barcode value={s(p.barcode) || s(p.code)} />
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    );
  }

  if (tab === "import") {
    const previewCols: Column<Rec>[] = (importRows[0] ? Object.keys(importRows[0]) : []).slice(0, 8).map((k) => ({
      key: k, label: k, value: (r) => s(r[k]),
    }));
    const resultCols: Column<Rec>[] = [
      { key: "error", label: "Row error", value: (r) => s(r.error ?? r.message ?? "") },
    ];
    return (
      <div className="card">
        {banners}
        <h2>Import Products from Excel</h2>
        <p className="note">
          First row must be headers. Recognised columns: code, barcode, name, category, brand, size, colour,
          base_unit, cost_price, price_retail, price_wholesale, price_dealer, min_price, reorder_level, max_level.
        </p>
        <div className="field">
          <label>Excel file (.xlsx)</label>
          <input type="file" accept=".xlsx,.xls,.csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) onImportFile(f); }} />
        </div>
        {importRows.length > 0 && (
          <>
            <h3>Preview — {importRows.length} row(s)</h3>
            <DataTable rows={importRows} columns={previewCols} pageSize={10} emptyText="No rows." />
            <div className="modal-foot" style={{ justifyContent: "flex-start" }}>
              <button type="button" className="btn btn-primary" disabled={busy || !canAdd} onClick={runImport}>{busy ? "Importing…" : `Import ${importRows.length} Products`}</button>
              {!canAdd && <span className="note">Your role cannot add products.</span>}
            </div>
          </>
        )}
        {importResults && (
          <>
            <h3>Import row errors</h3>
            <DataTable rows={importResults} columns={resultCols} pageSize={15} emptyText="No row errors — every row imported cleanly." />
          </>
        )}
      </div>
    );
  }

  /* Products tab (default) */
  const f = (k: string) => s(form[k]);
  const set = (k: string, v: unknown) => setForm({ ...form, [k]: v });
  return (
    <div className="card">
      {banners}
      <div className="toolbar">
        <h2 style={{ margin: 0 }}>Products</h2>
        <div className="spacer">
          {canAdd && <button type="button" className="btn btn-primary" onClick={() => openProduct()}>+ Add Product</button>}
        </div>
      </div>
      <DataTable
        rows={filteredProducts}
        columns={productColumns}
        exportName="products"
        canExport={canExport}
        searchPlaceholder="Search by code, name, barcode…"
        emptyText="No products yet. Add your first product."
        filterSlot={
          <>
            <select className="inp" style={{ width: "auto" }} value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} aria-label="Status filter">
              <option value="active">Active only</option>
              <option value="all">All</option>
              <option value="inactive">Inactive</option>
            </select>
            <select className="inp" style={{ width: "auto" }} value={catFilter} onChange={(e) => setCatFilter(e.target.value)} aria-label="Category filter">
              <option value="">All categories</option>
              {categories.map((c) => <option key={s(c.id)} value={s(c.id)}>{s(c.name)}</option>)}
            </select>
          </>
        }
      />

      <Modal open={prodOpen} onClose={() => setProdOpen(false)} title={f("id") ? "Edit Product" : "Add Product"} size="wide">
        {error && <div className="error">{error}</div>}
        {confirmDup && (
          <div className="warning-box">
            A product with this name already exists. Save anyway?
            <div style={{ marginTop: 8, display: "flex", gap: 8 }}>
              <button type="button" className="btn btn-small btn-primary" disabled={busy} onClick={() => submitProduct(true)}>Save Anyway</button>
              <button type="button" className="btn btn-small" onClick={() => setConfirmDup(false)}>Go Back</button>
            </div>
          </div>
        )}
        <div className="form-grid">
          <FormField label="Item Code" hint="Leave blank to auto-generate; must be unique"><input value={f("code")} onChange={(e) => set("code", e.target.value)} /></FormField>
          <FormField label="Barcode / SKU"><input value={f("barcode")} onChange={(e) => set("barcode", e.target.value)} /></FormField>
          <FormField label="Product Name" required><input value={f("name")} onChange={(e) => set("name", e.target.value)} /></FormField>
          <FormField label="Category" required>
            <select value={f("category_id")} onChange={(e) => set("category_id", e.target.value)}>
              <option value="">Select category</option>
              {categories.filter((c) => !c.parent_id).map((c) => <option key={s(c.id)} value={s(c.id)}>{s(c.name)}</option>)}
            </select>
          </FormField>
          <FormField label="Sub-Category">
            <select value={f("subcategory_id")} onChange={(e) => set("subcategory_id", e.target.value)}>
              <option value="">None</option>
              {categories.filter((c) => c.parent_id && s(c.parent_id) === f("category_id")).map((c) => <option key={s(c.id)} value={s(c.id)}>{s(c.name)}</option>)}
            </select>
          </FormField>
          <FormField label="Base Unit" required>
            <select value={f("base_unit_id")} onChange={(e) => set("base_unit_id", e.target.value)}>
              <option value="">Select base unit</option>
              {units.map((u) => <option key={s(u.id)} value={s(u.id)}>{s(u.name)}</option>)}
            </select>
          </FormField>
          <FormField label="Brand"><input value={f("brand")} onChange={(e) => set("brand", e.target.value)} /></FormField>
          <FormField label="Size"><input value={f("size")} onChange={(e) => set("size", e.target.value)} /></FormField>
          <FormField label="Colour / Design"><input value={f("colour")} onChange={(e) => set("colour", e.target.value)} /></FormField>
          <FormField label="Image URL"><input value={f("image_url")} onChange={(e) => set("image_url", e.target.value)} placeholder="https://…" /></FormField>
        </div>
        <FormField label="Description"><textarea rows={2} value={f("description")} onChange={(e) => set("description", e.target.value)} /></FormField>

        <h3>Alternate Units (conversion to base unit)</h3>
        {altUnits.map((u, i) => (
          <div key={i} className="form-grid-3" style={{ alignItems: "end" }}>
            <FormField label="Unit">
              <select value={u.unit_id} onChange={(e) => setAltUnits(altUnits.map((x, xi) => (xi === i ? { ...x, unit_id: e.target.value } : x)))}>
                <option value="">Select unit</option>
                {units.filter((un) => s(un.id) !== f("base_unit_id")).map((un) => <option key={s(un.id)} value={s(un.id)}>{s(un.name)}</option>)}
              </select>
            </FormField>
            <FormField label="Factor (base units per 1)" hint="e.g. Carton = 144 Pieces">
              <input type="number" min="1" step="1" value={u.factor} onChange={(e) => setAltUnits(altUnits.map((x, xi) => (xi === i ? { ...x, factor: e.target.value } : x)))} />
            </FormField>
            <div className="field"><button type="button" className="btn btn-small" onClick={() => setAltUnits(altUnits.filter((_, xi) => xi !== i))}>Remove</button></div>
          </div>
        ))}
        <button type="button" className="btn btn-small" onClick={() => setAltUnits([...altUnits, { unit_id: "", factor: "" }])}>+ Add Alternate Unit</button>

        <h3 style={{ marginTop: 16 }}>Flows &amp; Batches</h3>
        {!f("id") ? (
          <p className="note">Save the product first, then open Edit to add its flows and batches.</p>
        ) : (
          <div>
            {flowError && <div className="error">{flowError}</div>}
            {flows.length === 0 && (
              <p className="note">No flows yet for this product. Add the first flow below, then add batches under it.</p>
            )}
            {flows.map((flow) => {
              const bf = batchFormFor(flow.id);
              const batchBusy = opBusy(bf.editingId ? `save-batch:${bf.editingId}` : `add-batch:${flow.id}`);
              return (
                <div
                  key={flow.id}
                  style={{ border: "1px solid var(--border)", borderRadius: 10, padding: 12, marginBottom: 12, minWidth: 0 }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    {editingFlow?.id === flow.id ? (
                      <>
                        <input
                          className="inp"
                          style={{ flex: "1 1 160px", width: "auto", minWidth: 0 }}
                          value={editingFlow.name}
                          onChange={(e) => setEditingFlow({ id: flow.id, name: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveFlow({ id: flow.id, name: editingFlow.name }); } }}
                          aria-label="Flow name"
                        />
                        <button
                          type="button"
                          className="btn btn-small btn-primary"
                          disabled={opBusy(`save-flow:${flow.id}`) || !editingFlow.name.trim()}
                          onClick={() => saveFlow({ id: flow.id, name: editingFlow.name })}
                        >
                          {opBusy(`save-flow:${flow.id}`) ? "Saving…" : "Save Flow"}
                        </button>
                        <button type="button" className="btn btn-small" disabled={opBusy(`save-flow:${flow.id}`)} onClick={() => setEditingFlow(null)}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <>
                        <b style={{ flex: "1 1 auto", minWidth: 0, overflowWrap: "anywhere" }}>
                          {flow.name}
                          {flow.active === false ? <span className="muted"> (inactive)</span> : null}
                        </b>
                        {canEdit && confirmDeleteFlowId !== flow.id && (
                          <>
                            <button type="button" className="btn btn-small" onClick={() => setEditingFlow({ id: flow.id, name: flow.name })}>
                              Edit
                            </button>
                            <button
                              type="button"
                              className="btn btn-small btn-danger"
                              disabled={opBusy(`delete-flow:${flow.id}`)}
                              onClick={() => setConfirmDeleteFlowId(flow.id)}
                            >
                              Delete
                            </button>
                          </>
                        )}
                        {canEdit && confirmDeleteFlowId === flow.id && (
                          <>
                            <span style={{ fontSize: 13 }}>Delete this flow and its batches?</span>
                            <button
                              type="button"
                              className="btn btn-small btn-danger"
                              disabled={opBusy(`delete-flow:${flow.id}`)}
                              onClick={() => deleteFlow(flow)}
                            >
                              {opBusy(`delete-flow:${flow.id}`) ? "Deleting…" : "Yes, Delete"}
                            </button>
                            <button type="button" className="btn btn-small" disabled={opBusy(`delete-flow:${flow.id}`)} onClick={() => setConfirmDeleteFlowId("")}>
                              No
                            </button>
                          </>
                        )}
                      </>
                    )}
                  </div>

                  {flow.batches.length === 0 ? (
                    <p className="note" style={{ margin: "8px 0" }}>No batches in this flow yet.</p>
                  ) : (
                    <div style={{ marginTop: 8 }}>
                      {flow.batches.map((batch) => (
                        <div
                          key={batch.id}
                          style={{
                            display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center",
                            padding: "6px 0", borderTop: "1px solid var(--border)", fontSize: 14,
                          }}
                        >
                          <span style={{ flex: "1 1 140px", minWidth: 0, overflowWrap: "anywhere" }}>
                            <b>{batch.batch_no}</b>
                            {batch.active === false ? <span className="muted"> (inactive)</span> : null}
                          </span>
                          <span className="muted">Expiry: {batch.expiry_date ? fmtDate(batch.expiry_date) : "—"}</span>
                          <span className="muted">Qty: {fmtNum(batch.qty_on_hand)}</span>
                          {canEdit && confirmDeleteBatchId !== batch.id && (
                            <>
                              <button
                                type="button"
                                className="btn btn-small"
                                onClick={() => setBatchForm(flow.id, { batch_no: batch.batch_no, expiry_date: batch.expiry_date ?? "", editingId: batch.id })}
                              >
                                Edit
                              </button>
                              <button
                                type="button"
                                className="btn btn-small btn-danger"
                                disabled={opBusy(`delete-batch:${batch.id}`)}
                                onClick={() => setConfirmDeleteBatchId(batch.id)}
                              >
                                Delete
                              </button>
                            </>
                          )}
                          {canEdit && confirmDeleteBatchId === batch.id && (
                            <>
                              <span style={{ fontSize: 13 }}>Delete this batch?</span>
                              <button
                                type="button"
                                className="btn btn-small btn-danger"
                                disabled={opBusy(`delete-batch:${batch.id}`)}
                                onClick={() => deleteBatch(flow, batch)}
                              >
                                {opBusy(`delete-batch:${batch.id}`) ? "Deleting…" : "Yes, Delete"}
                              </button>
                              <button type="button" className="btn btn-small" disabled={opBusy(`delete-batch:${batch.id}`)} onClick={() => setConfirmDeleteBatchId("")}>
                                No
                              </button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {canEdit && (
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end", marginTop: 10 }}>
                      <div className="field" style={{ flex: "1 1 150px", margin: 0, minWidth: 0 }}>
                        <label>{bf.editingId ? "Edit Batch No" : "Batch No"}</label>
                        <input
                          value={bf.batch_no}
                          onChange={(e) => setBatchForm(flow.id, { batch_no: e.target.value })}
                          onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveBatch(flow); } }}
                          placeholder="e.g. B-101"
                        />
                      </div>
                      <div className="field" style={{ flex: "1 1 150px", margin: 0, minWidth: 0 }}>
                        <label>Expiry Date</label>
                        <input
                          type="date"
                          value={bf.expiry_date}
                          onChange={(e) => setBatchForm(flow.id, { expiry_date: e.target.value })}
                        />
                      </div>
                      <button
                        type="button"
                        className="btn btn-small btn-primary"
                        disabled={batchBusy || !bf.batch_no.trim()}
                        onClick={() => saveBatch(flow)}
                      >
                        {batchBusy ? "Saving…" : bf.editingId ? "Save Batch" : "Add Batch"}
                      </button>
                      {bf.editingId && (
                        <button
                          type="button"
                          className="btn btn-small"
                          disabled={batchBusy}
                          onClick={() => setBatchForm(flow.id, { batch_no: "", expiry_date: "", editingId: "" })}
                        >
                          Cancel
                        </button>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
            {canEdit && (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "end" }}>
                <div className="field" style={{ flex: "1 1 200px", margin: 0, minWidth: 0 }}>
                  <label>New Flow Name</label>
                  <input
                    value={newFlowName}
                    onChange={(e) => setNewFlowName(e.target.value)}
                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); saveFlow({ name: newFlowName }); } }}
                    placeholder="e.g. Flow 1"
                  />
                </div>
                <button
                  type="button"
                  className="btn btn-small btn-primary"
                  disabled={opBusy("add-flow") || !newFlowName.trim()}
                  onClick={() => saveFlow({ name: newFlowName })}
                >
                  {opBusy("add-flow") ? "Adding…" : "Add Flow"}
                </button>
              </div>
            )}
          </div>
        )}

        <h3 style={{ marginTop: 16 }}>Prices (per base unit, Rs)</h3>
        <div className="form-grid-3">
          {seeCost && <FormField label="Cost Price"><input type="number" step="0.01" min="0" value={f("cost_price")} onChange={(e) => set("cost_price", e.target.value)} /></FormField>}
          <FormField label="Retail Price" required><input type="number" step="0.01" min="0" value={f("price_retail")} onChange={(e) => set("price_retail", e.target.value)} /></FormField>
          <FormField label="Wholesale Price"><input type="number" step="0.01" min="0" value={f("price_wholesale")} onChange={(e) => set("price_wholesale", e.target.value)} /></FormField>
          <FormField label="Dealer Price"><input type="number" step="0.01" min="0" value={f("price_dealer")} onChange={(e) => set("price_dealer", e.target.value)} /></FormField>
          <FormField label="Minimum Selling Price"><input type="number" step="0.01" min="0" value={f("min_price")} onChange={(e) => set("min_price", e.target.value)} /></FormField>
          <FormField label="Reorder Level"><input type="number" step="1" min="0" value={f("reorder_level")} onChange={(e) => set("reorder_level", e.target.value)} /></FormField>
          <FormField label="Maximum Level"><input type="number" step="1" min="0" value={f("max_level")} onChange={(e) => set("max_level", e.target.value)} /></FormField>
        </div>
        <label className="check-row"><input type="checkbox" checked={form.active !== false} onChange={(e) => set("active", e.target.checked)} /> Active</label>
        <div className="modal-foot">
          <button type="button" className="btn" onClick={() => setProdOpen(false)}>Cancel</button>
          <button type="button" className="btn btn-primary" disabled={busy || !f("name").trim() || !f("category_id") || !f("base_unit_id")} onClick={() => submitProduct(false)}>
            {busy ? "Saving…" : "Save Product"}
          </button>
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        title="Deactivate Product"
        message={`Deactivate "${s(deactivateTarget?.name)}"? It will no longer appear in sales/purchase selection, but old records stay.`}
        confirmLabel="Deactivate"
        busy={busy}
        onCancel={() => setDeactivateTarget(null)}
        onConfirm={async () => {
          if (!deactivateTarget) return;
          setBusy(true);
          const res = (await deactivateProductAction(s(deactivateTarget.id))) as unknown as ActionResult;
          setBusy(false);
          if (res.ok) { toast("Product deactivated."); setDeactivateTarget(null); router.refresh(); }
          else setError(errText(res, "Could not deactivate the product."));
        }}
      />

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Product"
        message={`Delete "${s(deleteTarget?.name)}" (${s(deleteTarget?.code)}) permanently? This cannot be undone. If the product is used in any purchase, sale or stock record, deletion will be blocked — use Deactivate instead.`}
        confirmLabel="Delete Product"
        busy={opBusy("delete-product")}
        onCancel={() => { if (!opBusyRef.current.has("delete-product")) setDeleteTarget(null); }}
        onConfirm={deleteProduct}
      />
    </div>
  );
}
