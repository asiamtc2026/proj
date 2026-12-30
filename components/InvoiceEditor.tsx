"use client";

import { useMemo, useRef, useState, type KeyboardEvent } from "react";
import { FormField } from "./Fields";
import { ConfirmDialog } from "./Modal";
import { BankAccountPicker, PartyPicker, ProductPicker, priceForLevel, type BankOption, type PartyOption, type ProductOption } from "./Pickers";
import { fmtDate, fmtMoney, fmtNum, round2, todayISO } from "./format";
import { errText, type ActionResult } from "./contract";

export interface EditorLine {
  product_id: string;
  flow_id: string;
  flow_name: string;
  batch_id: string;
  batch_no: string;
  expiry_date: string;
  qty: string;
  bonus_qty: string;
  unit_id: string;
  rate: string;
  discount_pct: string;
  trade_offer: string;
}

export interface InvoiceEditorProps {
  mode: "sale" | "purchase";
  parties: PartyOption[];
  products: ProductOption[];
  units: { id: string; name: string }[];
  salesmen?: { id: string; name: string }[];
  banks: BankOption[];
  gstEnabled: boolean;
  gstRate: number;
  rateEdit: boolean;
  seeCost: boolean;
  defaultSalesmanId?: string | null;
  onSubmit: (input: Record<string, unknown>) => Promise<ActionResult>;
  onClose: () => void;
  onSaved: (result: ActionResult) => void;
}

const emptyLine = (): EditorLine => ({ product_id: "", flow_id: "", flow_name: "", batch_id: "", batch_no: "", expiry_date: "", qty: "1", bonus_qty: "0", unit_id: "", rate: "", discount_pct: "0", trade_offer: "0" });

export default function InvoiceEditor(props: InvoiceEditorProps) {
  const { mode, parties, products, units, salesmen = [], banks, gstEnabled, gstRate, rateEdit, seeCost } = props;
  const isSale = mode === "sale";

  const [date, setDate] = useState(todayISO());
  const [partyId, setPartyId] = useState("");
  const [salesmanId, setSalesmanId] = useState(props.defaultSalesmanId ?? "");
  const [lines, setLines] = useState<EditorLine[]>([emptyLine()]);
  const [invDiscMode, setInvDiscMode] = useState<"pct" | "amount">("pct");
  const [invDisc, setInvDisc] = useState("0");
  const [otherCharges, setOtherCharges] = useState("0");
  const [paidCash, setPaidCash] = useState("0");
  const [paidBank, setPaidBank] = useState("0");
  const [bankAccountId, setBankAccountId] = useState("");
  const [useCheque, setUseCheque] = useState(false);
  const [cheque, setCheque] = useState({ cheque_no: "", bank: "", branch: "", amount: "", cheque_date: todayISO(), due_date: todayISO() });
  const [remarks, setRemarks] = useState("");
  const [billNo, setBillNo] = useState("");
  const [billDate, setBillDate] = useState(todayISO());
  const [landed, setLanded] = useState(true);
  const [purchaseType, setPurchaseType] = useState<"credit" | "cash">("credit");
  const [storeName, setStoreName] = useState("GODAM 1");
  const [customStore, setCustomStore] = useState("");
  const [despatch, setDespatch] = useState("");
  const [lessUnloading, setLessUnloading] = useState("0");
  const [lessFreight, setLessFreight] = useState("0");
  const [lessLeakage, setLessLeakage] = useState("0");
  const [consumerOffer, setConsumerOffer] = useState("0");
  const [footerTradeOffer, setFooterTradeOffer] = useState("0");
  const [extraCosts, setExtraCosts] = useState<{ label: string; amount: string; landed: boolean }[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  // Synchronous guard: busy state alone updates async, so a fast double
  // click could fire submit twice before the button disables.
  const submittingRef = useRef(false);
  const [confirmKind, setConfirmKind] = useState<null | "credit" | "duplicate" | "cheque">(null);
  // Keyboard flow refs: Date -> Customer -> Salesman -> Item -> Qty -> Rate -> next Item.
  const partyInputRef = useRef<HTMLInputElement>(null);
  const salesmanRef = useRef<HTMLSelectElement>(null);
  const productRefs = useRef<(HTMLInputElement | null)[]>([]);
  const qtyRefs = useRef<(HTMLInputElement | null)[]>([]);
  const rateRefs = useRef<(HTMLInputElement | null)[]>([]);
  const focusSoon = (el: HTMLElement | null | undefined, select = false) =>
    setTimeout(() => { el?.focus(); if (select && el instanceof HTMLInputElement) el.select(); }, 0);
  // Sale invoices have no Payment/Discount sections (client order
  // 2026-12-15): paid/discount stay 0 in the payload. Walk-in is the one
  // exception — the backend requires walk-in to pay in full, so the
  // Payment section appears only when Walk-in Customer is selected.


  const party = parties.find((p) => p.id === partyId);
  const showPayment = !isSale || Boolean(party?.is_walkin);
  const unitName = (id: string) => units.find((u) => u.id === id)?.name ?? "";
  const productOf = (id: string) => products.find((p) => p.id === id);
  const flowsOf = (p?: ProductOption) => (p?.flows ?? []).filter((f) => f.active !== false);
  const flowOf = (l: EditorLine) => flowsOf(productOf(l.product_id)).find((f) => f.id === l.flow_id);
  const batchesOf = (l: EditorLine) => (flowOf(l)?.batches ?? []).filter((b) => b.active !== false);
  const batchOf = (l: EditorLine) => batchesOf(l).find((b) => b.id === l.batch_id);

  const unitOptions = (p?: ProductOption) => {
    if (!p) return [];
    const opts = [{ unit_id: p.base_unit_id ?? "", factor: 1 }];
    for (const u of p.units ?? []) {
      if (u.unit_id && u.unit_id !== p.base_unit_id) opts.push({ unit_id: u.unit_id, factor: u.factor });
    }
    return opts;
  };
  const factorOf = (l: EditorLine) => {
    const p = productOf(l.product_id);
    const o = unitOptions(p).find((x) => x.unit_id === l.unit_id);
    return o?.factor ?? 1;
  };

  const computed = useMemo(() => {
    const rows = lines.map((l) => {
      const qty = Number(l.qty) || 0;
      const rate = Number(l.rate) || 0;
      const discPct = Number(l.discount_pct) || 0;
      const gross = round2(qty * rate);
      const disc = round2((gross * discPct) / 100);
      const trade = round2(Number(l.trade_offer) || 0);
      return { gross, disc, trade, amount: round2(gross - disc - trade), qtyBase: qty * factorOf(l) };
    });
    const grossTotal = round2(rows.reduce((a, r) => a + r.gross, 0));
    const lineDisc = round2(rows.reduce((a, r) => a + r.disc, 0));
    const netLines = round2(rows.reduce((a, r) => a + r.amount, 0));
    const invDiscAmt = invDiscMode === "pct" ? round2((netLines * (Number(invDisc) || 0)) / 100) : round2(Number(invDisc) || 0);
    const charges = isSale ? round2(Number(otherCharges) || 0) : round2(extraCosts.reduce((a, c) => a + (Number(c.amount) || 0), 0));
    const lineTrade = round2(rows.reduce((a, r) => a + r.trade, 0));
    const deductions = isSale ? 0 : round2(
      (Number(lessUnloading) || 0) + (Number(lessFreight) || 0) + (Number(lessLeakage) || 0) +
      (Number(consumerOffer) || 0) + (Number(footerTradeOffer) || 0),
    );
    const taxable = round2(netLines + charges - invDiscAmt - deductions);
    const gst = isSale && gstEnabled ? round2((taxable * gstRate) / 100) : 0;
    const grand = round2(taxable + gst);
    const chequeAmt = useCheque ? Number(cheque.amount) || 0 : 0;
    const paid = round2((Number(paidCash) || 0) + (Number(paidBank) || 0) + chequeAmt);
    const balance = round2(grand - paid);
    return { rows, grossTotal, lineDisc, lineTrade, deductions, netLines, invDiscAmt, charges, taxable, gst, grand, paid, balance };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [lines, invDiscMode, invDisc, otherCharges, extraCosts, gstEnabled, gstRate, isSale, paidCash, paidBank, useCheque, cheque.amount, products, lessUnloading, lessFreight, lessLeakage, consumerOffer, footerTradeOffer]);

  const stockWarnings = lines
    .map((l, i) => {
      const p = productOf(l.product_id);
      if (!p || !isSale) return null;
      const need = computed.rows[i]?.qtyBase ?? 0;
      const batch = batchOf(l);
      const have = batch?.qty_on_hand ?? p.qty_on_hand ?? 0;
      if (need > have) return `${p.name}${batch ? ` (batch ${batch.batch_no})` : ""}: need ${fmtNum(need)} but only ${fmtNum(have)} in stock.`;
      return null;
    })
    .filter(Boolean) as string[];

  const minPriceWarnings = lines
    .map((l) => {
      const p = productOf(l.product_id);
      if (!p || !isSale || !p.min_price) return null;
      const perBase = (Number(l.rate) || 0) / factorOf(l);
      if (perBase > 0 && perBase < p.min_price) return `${p.name}: rate is below minimum price ${fmtMoney(p.min_price)}.`;
      return null;
    })
    .filter(Boolean) as string[];

  const creditWarning = useMemo(() => {
    if (!isSale || !party || party.is_walkin) return null;
    const limit = party.credit_limit ?? 0;
    if (!limit) return null;
    const after = (party.balance ?? 0) + computed.balance;
    if (after > limit) return `Credit limit exceeded: balance after this invoice would be ${fmtMoney(after)} (limit ${fmtMoney(limit)}).`;
    return null;
  }, [isSale, party, computed.balance]);

  const walkinWarning = isSale && party?.is_walkin && computed.balance > 0
    ? "Walk-in customer must pay in full (cash, bank or cheque)."
    : null;

  const setLine = (i: number, patch: Partial<EditorLine>) =>
    setLines(lines.map((l, li) => (li === i ? { ...l, ...patch } : l)));

  const pickProduct = (i: number, id: string, p?: ProductOption) => {
    if (!p) { setLine(i, { product_id: id, flow_id: "", flow_name: "", batch_id: "", batch_no: "", expiry_date: "" }); return; }
    const baseUnit = p.base_unit_id ?? "";
    const basePrice = isSale ? priceForLevel(p, party?.price_level) : p.cost_price ?? 0;
    setLine(i, {
      product_id: id,
      flow_id: "", flow_name: "", batch_id: "", batch_no: "", expiry_date: "",
      unit_id: baseUnit, rate: String(basePrice),
    });
  };

  const changeFlow = (i: number, flowId: string) =>
    setLine(i, { flow_id: flowId, batch_id: "", batch_no: "", expiry_date: "" });

  // Batch is typed by hand (client order): the field is a free-text input
  // with existing batches as suggestions. Typing an existing batch name
  // links that batch (and its flow) automatically; typing a new name on a
  // purchase creates it on save; on a sale the typed name is kept on the
  // line. Saving never waits for a dropdown selection.
  const changeBatchText = (i: number, text: string) => {
    if (text.trim()) setError(null);
    const l = lines[i];
    const p = productOf(l.product_id);
    const all = flowsOf(p).flatMap((f) => (f.batches ?? []).filter((b) => b.active !== false).map((b) => ({ ...b, flow_id: f.id })));
    const named = all.filter((b) => b.batch_no.toLowerCase() === text.trim().toLowerCase());
    const match = named.find((b) => l.flow_id && b.flow_id === l.flow_id) ?? named[0];
    if (match) {
      setLine(i, { batch_no: text, batch_id: match.id, flow_id: match.flow_id, flow_name: "", expiry_date: match.expiry_date ?? l.expiry_date });
    } else {
      setLine(i, { batch_no: text, batch_id: "" });
    }
  };

  const advanceFromRate = (i: number) => {
    if (i === lines.length - 1) {
      setLines([...lines, emptyLine()]);
      setTimeout(() => productRefs.current[i + 1]?.focus(), 30);
    } else {
      focusSoon(productRefs.current[i + 1]);
    }
  };
  const rateKey = (i: number) => (e: KeyboardEvent<HTMLInputElement>) => {
    if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter") {
      if (lines[i].product_id) { e.preventDefault(); advanceFromRate(i); }
    }
  };

  const changeUnit = (i: number, unitId: string) => {
    const l = lines[i];
    const p = productOf(l.product_id);
    const opts = unitOptions(p);
    const factor = opts.find((o) => o.unit_id === unitId)?.factor ?? 1;
    const basePrice = p ? (isSale ? priceForLevel(p, party?.price_level) : p.cost_price ?? 0) : 0;
    setLine(i, { unit_id: unitId, rate: String(round2(basePrice * factor)) });
  };

  const buildInput = (overrides: Record<string, unknown>): Record<string, unknown> => {
    const input: Record<string, unknown> = {
      date,
      party_id: partyId,
      lines: lines
        .filter((l) => l.product_id && Number(l.qty) > 0)
        .map((l) => ({
          product_id: l.product_id,
          flow_id: l.flow_id || null,
          flow_name: !l.flow_id ? l.flow_name.trim() || undefined : undefined,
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
      invoice_discount_pct: invDiscMode === "pct" ? Number(invDisc) || 0 : undefined,
      invoice_discount_amount: invDiscMode === "amount" ? Number(invDisc) || 0 : undefined,
      // Purchase: costs travel in additional_costs only (backend adds both
      // fields, so sending the sum twice would double-count).
      other_charges: isSale ? computed.charges : 0,
      paid_cash: Number(paidCash) || 0,
      paid_bank: Number(paidBank) || 0,
      bank_account_id: Number(paidBank) > 0 ? bankAccountId || null : null,
      cheque: useCheque
        ? { cheque_no: cheque.cheque_no, bank: cheque.bank, branch: cheque.branch || undefined, amount: Number(cheque.amount) || 0, cheque_date: cheque.cheque_date, due_date: cheque.due_date }
        : null,
      remarks: remarks || undefined,
      ...overrides,
    };
    if (isSale) {
      input.salesman_id = salesmanId || null;
    } else {
      input.purchase_type = purchaseType;
      input.store_name = (storeName === "__custom" ? customStore.trim() : storeName) || "GODAM 1";
      input.despatch = despatch.trim() || undefined;
      input.less_unloading = Number(lessUnloading) || 0;
      input.less_freight = Number(lessFreight) || 0;
      input.less_leakage = Number(lessLeakage) || 0;
      input.consumer_offer = Number(consumerOffer) || 0;
      input.trade_offer = Number(footerTradeOffer) || 0;
      input.supplier_bill_no = billNo || undefined;
      input.supplier_bill_date = billNo ? billDate : undefined;
      input.landed = landed;
      input.additional_costs = extraCosts
        .filter((c) => Number(c.amount) > 0)
        .map((c) => ({ label: c.label || "Additional cost", amount: Number(c.amount), landed: c.landed }));
    }
    return input;
  };

  const submit = async (overrides: Record<string, unknown> = {}) => {
    setError(null);
    if (!partyId) { setError(isSale ? "Select a customer." : "Select a supplier."); return; }
    if (!lines.some((l) => l.product_id && Number(l.qty) > 0)) { setError("Add at least one item line."); return; }
    const noBatch = lines.find((l) => l.product_id && Number(l.qty) > 0 && !l.batch_no.trim());
    if (noBatch) { setError(`Batch number is required for ${productOf(noBatch.product_id)?.name ?? "every item"}. Type the batch number in the Batch column — bina batch invoice save nahi hogi.`); return; }
    if (walkinWarning) { setError(walkinWarning); return; }
    if (Number(paidBank) > 0 && !bankAccountId) { setError("Select the bank account for the bank payment."); return; }
    if (useCheque && (!cheque.cheque_no.trim() || !cheque.bank.trim() || !(Number(cheque.amount) > 0))) {
      setError("Cheque number, bank and amount are required for a cheque payment.");
      return;
    }
    if (submittingRef.current) return;
    submittingRef.current = true;
    setBusy(true);
    let res: ActionResult;
    try {
      res = await props.onSubmit(buildInput(overrides));
    } finally {
      submittingRef.current = false;
      setBusy(false);
    }
    if (res.ok) {
      if (res.warnings?.length) setWarnings(res.warnings);
      props.onSaved(res);
      return;
    }
    if (res.code === "credit_limit") { setConfirmKind("credit"); return; }
    if (res.code === "duplicate_bill") { setConfirmKind("duplicate"); return; }
    if (res.code === "duplicate_cheque") { setConfirmKind("cheque"); return; }
    setError(errText(res, isSale ? "Could not save the sale." : "Could not save the purchase."));
  };

  return (
    <div>
      {error && <div className="error">{error}</div>}
      {warnings.length > 0 && <div className="warning-box">{warnings.join(" ")}</div>}
      {stockWarnings.map((w, i) => <div key={i} className="warning-box">{w}</div>)}
      {minPriceWarnings.map((w, i) => <div key={`m${i}`} className="warning-box">{w}</div>)}
      {creditWarning && <div className="warning-box">{creditWarning}</div>}
      {walkinWarning && <div className="warning-box">{walkinWarning}</div>}

      <div className="form-section">{isSale ? "Sale Details" : "Purchase Details"}</div>
      <div className="form-grid">
        <FormField label="Date" required><input type="date" value={date} onChange={(e) => setDate(e.target.value)} onKeyDown={(e) => { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); focusSoon(partyInputRef.current); } }} /></FormField>
        {!isSale && (
          <FormField label="Purchase Type" required>
            <select value={purchaseType} onChange={(e) => setPurchaseType(e.target.value as "credit" | "cash")}>
              <option value="credit">CREDIT</option>
              <option value="cash">CASH</option>
            </select>
          </FormField>
        )}
        <FormField label={isSale ? "Customer" : "Supplier"} required>
          <PartyPicker
            parties={parties}
            value={partyId}
            inputRef={partyInputRef}
            onPicked={() => focusSoon(isSale ? salesmanRef.current : productRefs.current[0])}
            onChange={(id, p) => {
              setPartyId(id);
              if (isSale && p?.salesman_id) setSalesmanId(p.salesman_id);
              // Re-price lines for the new party's price level.
              if (isSale && p) {
                setLines((ls) => ls.map((l) => {
                  const prod = productOf(l.product_id);
                  if (!prod) return l;
                  return { ...l, rate: String(round2(priceForLevel(prod, p.price_level) * factorOf(l))) };
                }));
              }
            }}
          />
        </FormField>
        {isSale && (
          <FormField label="Salesman">
            <select ref={salesmanRef} value={salesmanId} onChange={(e) => setSalesmanId(e.target.value)} onKeyDown={(e) => { if (e.key === "Tab" && !e.shiftKey) { e.preventDefault(); focusSoon(productRefs.current[0]); } }}>
              <option value="">No salesman</option>
              {salesmen.map((sm) => <option key={sm.id} value={sm.id}>{sm.name}</option>)}
            </select>
          </FormField>
        )}
        {!isSale && party && (
          <>
            <FormField label="Vendor ID"><input value={party.code ?? ""} readOnly /></FormField>
            <FormField label="Vendor Name"><input value={party.name} readOnly /></FormField>
            <FormField label="Address"><input value={party.address ?? ""} readOnly /></FormField>
            <FormField label="City"><input value={party.city ?? ""} readOnly /></FormField>
          </>
        )}
        {!isSale && (
          <>
            <FormField label="Store / Godam">
              <select value={storeName} onChange={(e) => setStoreName(e.target.value)}>
                <option value="GODAM 1">GODAM 1</option>
                <option value="GODAM 2">GODAM 2</option>
                <option value="GODAM 3">GODAM 3</option>
                <option value="__custom">Custom…</option>
              </select>
              {storeName === "__custom" && (
                <input value={customStore} onChange={(e) => setCustomStore(e.target.value)} placeholder="Store / godam name" style={{ marginTop: 6 }} />
              )}
            </FormField>
            <FormField label="Invoice / Supplier Bill No."><input value={billNo} onChange={(e) => setBillNo(e.target.value)} placeholder="Supplier's bill number" /></FormField>
            <FormField label="Supplier Bill Date"><input type="date" value={billDate} onChange={(e) => setBillDate(e.target.value)} /></FormField>
            <FormField label="Despatch"><input value={despatch} onChange={(e) => setDespatch(e.target.value)} placeholder="Despatch details" /></FormField>
          </>
        )}
      </div>
      {party && (
        <p className="note">
          Balance: {fmtMoney(party.balance ?? 0)}
          {party.credit_limit ? ` · Credit limit ${fmtMoney(party.credit_limit)}` : ""}
          {party.price_level ? ` · Price level: ${party.price_level}` : ""}
        </p>
      )}

      <div className="form-section">Items</div>
      <div className="line-editor">
        <table style={{ minWidth: isSale ? 1030 : 1250 }}>
          <thead>
            <tr>
              <th style={{ minWidth: 260 }}>Product</th>
              <th style={{ minWidth: 140 }}>Flow</th>
              <th style={{ minWidth: 200 }}>Batch *</th>
              {!isSale && <th style={{ minWidth: 140 }}>Expiry Date</th>}
              <th>Unit</th>
              <th>Qty</th>
              <th>Bonus</th>
              <th>Rate (Rs)</th>
              {!isSale && <th>Disc %</th>}
              <th>Trade Offer</th>
              <th>Amount</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {lines.map((l, i) => {
              const p = productOf(l.product_id);
              const row = computed.rows[i];
              const needBase = row?.qtyBase ?? 0;
              const flows = flowsOf(p);
              const batch = batchOf(l);
              const have = batch?.qty_on_hand ?? p?.qty_on_hand ?? 0;
              const short = isSale && p && needBase > have;
              return (
                <tr key={i}>
                  <td>
                    <ProductPicker products={products} value={l.product_id} onChange={(id, prod) => pickProduct(i, id, prod)} priceLevel={party?.price_level} showCost={seeCost} inputRef={(el) => { productRefs.current[i] = el; }} onPicked={() => focusSoon(qtyRefs.current[i], true)} />
                    {p && (
                      <div className="stock-note" style={short ? { color: "var(--red)", fontWeight: 700 } : undefined}>
                        Stock: {fmtNum(p.qty_on_hand ?? 0)}
                        {batch ? ` · Batch ${batch.batch_no} qty: ${fmtNum(batch.qty_on_hand ?? 0)} ${unitName(p.base_unit_id ?? "")}` : ""}
                        {needBase ? ` · This line: ${fmtNum(needBase)} base` : ""}
                        {seeCost && p.cost_price !== undefined ? ` · Cost ${fmtMoney(p.cost_price)}` : ""}
                      </div>
                    )}
                  </td>
                  <td>
                    <select value={l.flow_id} onChange={(e) => changeFlow(i, e.target.value)} disabled={!p || flows.length === 0} aria-label="Flow">
                      <option value="">{!p ? "Select product first" : flows.length === 0 ? "No flow" : "Select flow (optional)"}</option>
                      {flows.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
                    </select>
                    {p && flows.length === 0 && (
                      <div className="stock-note">
                        {isSale
                          ? "No flow yet — batch is required; it must exist in inventory from a purchase."
                          : "No flow yet — type the batch number, flow + batch will be created on save."}
                      </div>
                    )}
                    {p && !l.flow_id && (
                      <input
                        value={l.flow_name}
                        onChange={(e) => setLine(i, { flow_name: e.target.value })}
                        placeholder="Or type new flow name"
                        aria-label="New flow name"
                        style={{ marginTop: 6 }}
                      />
                    )}
                  </td>
                  <td>
                    <input
                      value={l.batch_no}
                      onChange={(e) => changeBatchText(i, e.target.value)}
                      disabled={!p}
                      placeholder={!p ? "Select product first" : "Type batch no. (required)"}
                      aria-label="Batch number"
                      list={`batch-options-${i}`}
                      autoComplete="off"
                    />
                    <datalist id={`batch-options-${i}`}>
                      {flows.flatMap((f) => (f.batches ?? []).filter((b) => b.active !== false).map((b) => (
                        <option key={b.id} value={b.batch_no} label={`${f.name}${b.expiry_date ? ` · Exp ${fmtDate(b.expiry_date)}` : ""}${b.qty_on_hand !== undefined ? ` · Qty ${fmtNum(b.qty_on_hand)}` : ""}`} />
                      )))}
                    </datalist>
                    {batch ? (
                      <div className="stock-note">
                        Batch {batch.batch_no} qty: {fmtNum(batch.qty_on_hand ?? 0)} {p ? unitName(p.base_unit_id ?? "") : ""}{isSale && needBase ? ` · After sale: ${fmtNum((batch.qty_on_hand ?? 0) - needBase)}` : ""}{batch.expiry_date ? ` · Exp ${fmtDate(batch.expiry_date)}` : ""}
                      </div>
                    ) : p && l.batch_no.trim() ? (
                      <div className="stock-note">
                        {isSale ? "Ye batch inventory mein nahi hai — pehle purchase mein add karo." : "New batch will be created on save and show in Inventory."}
                      </div>
                    ) : null}
                  </td>
                  {!isSale && (
                    <td><input tabIndex={-1} type="date" value={l.expiry_date} onChange={(e) => setLine(i, { expiry_date: e.target.value })} aria-label="Expiry date" /></td>
                  )}
                  <td>
                    <select tabIndex={-1} value={l.unit_id} onChange={(e) => changeUnit(i, e.target.value)} disabled={!p}>
                      {unitOptions(p).map((o) => (
                        <option key={o.unit_id} value={o.unit_id}>{unitName(o.unit_id)}{o.factor > 1 ? ` (×${o.factor})` : ""}</option>
                      ))}
                    </select>
                  </td>
                  <td><input ref={(el) => { qtyRefs.current[i] = el; }} type="number" min="0" step="1" value={l.qty} onChange={(e) => setLine(i, { qty: e.target.value })} onKeyDown={(e) => { if ((e.key === "Tab" && !e.shiftKey) || e.key === "Enter") { e.preventDefault(); focusSoon(rateRefs.current[i], true); } }} /></td>
                  <td><input tabIndex={-1} type="number" min="0" step="1" value={l.bonus_qty} onChange={(e) => setLine(i, { bonus_qty: e.target.value })} aria-label="Bonus quantity" /></td>
                  <td><input ref={(el) => { rateRefs.current[i] = el; }} type="number" min="0" step="0.01" value={l.rate} readOnly={!rateEdit && isSale} onChange={(e) => setLine(i, { rate: e.target.value })} onKeyDown={rateKey(i)} /></td>
                  {!isSale && <td><input tabIndex={-1} type="number" min="0" max="100" step="0.01" value={l.discount_pct} onChange={(e) => setLine(i, { discount_pct: e.target.value })} /></td>}
                  <td><input tabIndex={-1} type="number" min="0" step="0.01" value={l.trade_offer} onChange={(e) => setLine(i, { trade_offer: e.target.value })} aria-label="Trade offer amount" /></td>
                  <td className="num">{fmtMoney(row?.amount ?? 0)}</td>
                  <td><button type="button" tabIndex={-1} className="btn btn-small" onClick={() => setLines(lines.length > 1 ? lines.filter((_, li) => li !== i) : [emptyLine()])}>Remove</button></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <button type="button" tabIndex={-1} className="btn btn-small" style={{ marginTop: 8 }} onClick={() => { setLines([...lines, emptyLine()]); setTimeout(() => productRefs.current[lines.length]?.focus(), 30); }}>+ Add Item</button>

      <div className="form-grid" style={{ marginTop: 14 }}>
        <div>
          <div className="form-grid-3">
            {!isSale && (<>
            <FormField label="Invoice Discount">
              <select value={invDiscMode} onChange={(e) => setInvDiscMode(e.target.value as "pct" | "amount")}>
                <option value="pct">Percent %</option>
                <option value="amount">Amount (Rs)</option>
              </select>
            </FormField>
            <FormField label={invDiscMode === "pct" ? "Discount %" : "Discount Amount"}>
              <input type="number" min="0" step="0.01" value={invDisc} onChange={(e) => setInvDisc(e.target.value)} />
            </FormField>
            </>)}
            {isSale && (
              <FormField label="Other Charges (freight etc.)">
                <input type="number" min="0" step="0.01" value={otherCharges} onChange={(e) => setOtherCharges(e.target.value)} />
              </FormField>
            )}
          </div>
          {!isSale && (
            <div>
              <div className="form-section">Less / Offers</div>
              <div className="form-grid-3">
                <FormField label="Less Unloading"><input type="number" min="0" step="0.01" value={lessUnloading} onChange={(e) => setLessUnloading(e.target.value)} /></FormField>
                <FormField label="Less Freight"><input type="number" min="0" step="0.01" value={lessFreight} onChange={(e) => setLessFreight(e.target.value)} /></FormField>
                <FormField label="Less Leakage"><input type="number" min="0" step="0.01" value={lessLeakage} onChange={(e) => setLessLeakage(e.target.value)} /></FormField>
                <FormField label="Consumer Offer"><input type="number" min="0" step="0.01" value={consumerOffer} onChange={(e) => setConsumerOffer(e.target.value)} /></FormField>
                <FormField label="Trade Offer"><input type="number" min="0" step="0.01" value={footerTradeOffer} onChange={(e) => setFooterTradeOffer(e.target.value)} /></FormField>
              </div>
            </div>
          )}
          {!isSale && (
            <div>
              <div className="form-section">Additional Costs</div>
              {extraCosts.map((c, i) => (
                <div key={i} className="form-grid-3" style={{ alignItems: "end" }}>
                  <FormField label="Cost label"><input value={c.label} onChange={(e) => setExtraCosts(extraCosts.map((x, xi) => (xi === i ? { ...x, label: e.target.value } : x)))} placeholder="Freight / Loading" /></FormField>
                  <FormField label="Amount"><input type="number" min="0" step="0.01" value={c.amount} onChange={(e) => setExtraCosts(extraCosts.map((x, xi) => (xi === i ? { ...x, amount: e.target.value } : x)))} /></FormField>
                  <label className="check-row">
                    <input type="checkbox" checked={c.landed} onChange={(e) => setExtraCosts(extraCosts.map((x, xi) => (xi === i ? { ...x, landed: e.target.checked } : x)))} />
                    Add into product cost (landed)
                  </label>
                </div>
              ))}
              <button type="button" className="btn btn-small" onClick={() => setExtraCosts([...extraCosts, { label: "", amount: "", landed }])}>+ Add Cost</button>
              <label className="check-row">
                <input type="checkbox" checked={landed} onChange={(e) => setLanded(e.target.checked)} />
                Landed cost by default (additional costs go into stock value)
              </label>
            </div>
          )}

          {showPayment && (<>
          <div className="form-section">Payment</div>
          <div className="form-grid-3">
            <FormField label="Paid Cash (Rs)"><input type="number" min="0" step="0.01" value={paidCash} onChange={(e) => setPaidCash(e.target.value)} /></FormField>
            <FormField label="Paid Bank (Rs)"><input type="number" min="0" step="0.01" value={paidBank} onChange={(e) => setPaidBank(e.target.value)} /></FormField>
            <FormField label="Bank Account"><BankAccountPicker banks={banks} value={bankAccountId} onChange={setBankAccountId} allowEmpty /></FormField>
          </div>
          <label className="check-row">
            <input type="checkbox" checked={useCheque} onChange={(e) => setUseCheque(e.target.checked)} />
            {isSale ? "Part paid by cheque (received)" : "Part paid by cheque (issued)"}
          </label>
          {useCheque && (
            <div className="form-grid-3">
              <FormField label="Cheque No." required><input value={cheque.cheque_no} onChange={(e) => setCheque({ ...cheque, cheque_no: e.target.value })} /></FormField>
              <FormField label="Bank" required><input value={cheque.bank} onChange={(e) => setCheque({ ...cheque, bank: e.target.value })} /></FormField>
              <FormField label="Branch"><input value={cheque.branch} onChange={(e) => setCheque({ ...cheque, branch: e.target.value })} /></FormField>
              <FormField label="Cheque Amount" required><input type="number" min="0" step="0.01" value={cheque.amount} onChange={(e) => setCheque({ ...cheque, amount: e.target.value })} /></FormField>
              <FormField label="Cheque Date"><input type="date" value={cheque.cheque_date} onChange={(e) => setCheque({ ...cheque, cheque_date: e.target.value })} /></FormField>
              <FormField label="Due Date"><input type="date" value={cheque.due_date} onChange={(e) => setCheque({ ...cheque, due_date: e.target.value })} /></FormField>
            </div>
          )}
          </>)}
          <FormField label="Remarks"><input value={remarks} onChange={(e) => setRemarks(e.target.value)} /></FormField>
        </div>

        <div className="totals-box card" style={{ padding: 14 }}>
          <div className="t-row"><span>Gross Total</span><span>{fmtMoney(computed.grossTotal)}</span></div>
          {!isSale && <div className="t-row"><span>Line Discounts</span><span>- {fmtMoney(computed.lineDisc)}</span></div>}
          {!isSale && <div className="t-row"><span>Invoice Discount</span><span>- {fmtMoney(computed.invDiscAmt)}</span></div>}
          {computed.lineTrade > 0 && <div className="t-row"><span>Trade Offer (lines)</span><span>- {fmtMoney(computed.lineTrade)}</span></div>}
          {!isSale && (<>
            <div className="t-row"><span>Less Unloading</span><span>- {fmtMoney(Number(lessUnloading) || 0)}</span></div>
            <div className="t-row"><span>Less Freight</span><span>- {fmtMoney(Number(lessFreight) || 0)}</span></div>
            <div className="t-row"><span>Less Leakage</span><span>- {fmtMoney(Number(lessLeakage) || 0)}</span></div>
            <div className="t-row"><span>Consumer Offer</span><span>- {fmtMoney(Number(consumerOffer) || 0)}</span></div>
            <div className="t-row"><span>Trade Offer</span><span>- {fmtMoney(Number(footerTradeOffer) || 0)}</span></div>
            <div className="t-row"><span>Total Deductions</span><span>- {fmtMoney(computed.deductions)}</span></div>
          </>)}
          <div className="t-row"><span>{isSale ? "Other Charges" : "Additional Costs"}</span><span>+ {fmtMoney(computed.charges)}</span></div>
          {isSale && gstEnabled && <div className="t-row"><span>GST ({gstRate}%)</span><span>+ {fmtMoney(computed.gst)}</span></div>}
          <div className="t-row grand"><span>{isSale ? "Grand Total" : "Net Amount / Grand Total"}</span><span>Rs {fmtMoney(computed.grand)}</span></div>
          {showPayment && <div className="t-row"><span>Paid (cash/bank/cheque)</span><span>{fmtMoney(computed.paid)}</span></div>}
          <div className="t-row"><span>{isSale ? "Balance (credit)" : "Balance payable"}</span><span className={computed.balance > 0 ? "warn" : "pos"}>{fmtMoney(computed.balance)}</span></div>
        </div>
      </div>

      <div className="modal-foot">
        <button type="button" className="btn" onClick={props.onClose} disabled={busy}>Cancel</button>
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => submit()}>
          {busy && <span className="spinner" aria-hidden="true" />}
          {busy ? "Saving…" : isSale ? "Save Sale Invoice" : "Save Purchase"}
        </button>
      </div>

      <ConfirmDialog
        open={confirmKind === "credit"}
        title="Credit Limit Exceeded"
        message="This invoice takes the customer over their credit limit. Save it anyway?"
        confirmLabel="Save Anyway"
        danger={false}
        busy={busy}
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => { setConfirmKind(null); submit({ confirm_credit: true }); }}
      />
      <ConfirmDialog
        open={confirmKind === "duplicate"}
        title="Possible Duplicate Bill"
        message="A purchase with this supplier bill number already exists. Save this purchase anyway?"
        confirmLabel="Save Anyway"
        danger={false}
        busy={busy}
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => { setConfirmKind(null); submit({ confirm_duplicate: true }); }}
      />
      <ConfirmDialog
        open={confirmKind === "cheque"}
        title="Possible Duplicate Cheque"
        message="A cheque with this number and bank already exists for this party. Save this invoice anyway?"
        confirmLabel="Save Anyway"
        danger={false}
        busy={busy}
        onCancel={() => setConfirmKind(null)}
        onConfirm={() => { setConfirmKind(null); submit({ confirm_duplicate_cheque: true }); }}
      />
    </div>
  );
}
