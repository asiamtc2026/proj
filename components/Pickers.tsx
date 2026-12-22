"use client";

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type Ref } from "react";
import { fmtMoney, fmtNum } from "./format";

export interface PartyOption {
  id: string;
  name: string;
  code?: string;
  type?: string;
  balance?: number;
  price_level?: string;
  credit_limit?: number;
  phone?: string | null;
  address?: string;
  city?: string;
  salesman_id?: string | null;
  is_walkin?: boolean;
  active?: boolean;
}


// Keyboard-first autocomplete: Down/Up move the highlight, Enter picks,
// Escape closes. The list is position:fixed (computed from the input rect)
// so it is never clipped by a scrolling table — the old absolute list
// inside .line-editor showed only 1-2 items.
function usePickerKeys<T>(matches: T[], pick: (item: T) => void, setOpen: (o: boolean) => void) {
  const [hi, setHi] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const [rect, setRect] = useState<{ left: number; top: number; width: number } | null>(null);
  const place = () => {
    const el = inputRef.current;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const width = Math.min(Math.max(r.width, 400), window.innerWidth - 16);
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8));
    const below = window.innerHeight - r.bottom;
    const top = below < 240 && r.top > below ? Math.max(8, r.top - Math.min(380, r.top - 8)) : r.bottom + 4;
    setRect({ left, top, width });
  };
  useEffect(() => { setHi(0); }, [matches.length]);
  useEffect(() => {
    listRef.current?.querySelector(".picker-item.highlighted")?.scrollIntoView({ block: "nearest" });
  }, [hi]);
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); place(); setHi((h) => Math.min(h + 1, matches.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setHi((h) => Math.max(h - 1, 0)); }
    else if (e.key === "Enter") {
      if (matches[hi]) { e.preventDefault(); pick(matches[hi]); }
    } else if (e.key === "Escape") { setOpen(false); }
  };
  const listStyle = rect ? { position: "fixed" as const, left: rect.left, top: rect.top, width: rect.width, maxHeight: 440 } : undefined;
  return { hi, setHi, inputRef, listRef, place, onKeyDown, listStyle };
}

export function PartyPicker({
  parties,
  value,
  onChange,
  placeholder = "Search party by name or code…",
  required = false,
  inputRef: outerRef,
  onPicked,
}: {
  parties: PartyOption[];
  value: string;
  onChange: (id: string, party?: PartyOption) => void;
  placeholder?: string;
  required?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onPicked?: () => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const selected = parties.find((p) => p.id === value);
  const matches = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = query
      ? parties.filter((p) => `${p.name} ${p.code ?? ""} ${p.phone ?? ""}`.toLowerCase().includes(query))
      : parties;
    return list.slice(0, 30);
  }, [parties, q]);

  const pick = (p: PartyOption) => { onChange(p.id, p); setOpen(false); setQ(""); onPicked?.(); };
  const keys = usePickerKeys(matches, pick, setOpen);
  return (
    <div className="picker">
      <input
        ref={(el) => { keys.inputRef.current = el; if (typeof outerRef === "function") outerRef(el); else if (outerRef) (outerRef as { current: HTMLInputElement | null }).current = el; }}
        type="text"
        value={open ? q : selected ? `${selected.name}${selected.code ? ` (${selected.code})` : ""}` : q}
        placeholder={placeholder}
        required={required && !value}
        onFocus={() => { setOpen(true); setQ(""); keys.place(); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); keys.place(); }}
        onKeyDown={keys.onKeyDown}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        aria-label="Party"
      />
      {open && (
        <div className="picker-list" ref={keys.listRef} style={keys.listStyle}>
          {matches.length === 0 && <div className="picker-item">No party found.</div>}
          {matches.map((p, i) => (
            <button
              key={p.id}
              type="button"
              tabIndex={-1}
              className={`picker-item${i === keys.hi ? " highlighted" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => keys.setHi(i)}
              onClick={() => pick(p)}
            >
              {p.name}
              <span className="sub">
                {p.code ? `${p.code} · ` : ""}{p.type ?? ""}
                {p.balance !== undefined ? ` · Balance ${fmtMoney(p.balance)}` : ""}
                {p.price_level ? ` · ${p.price_level}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BatchOption {
  id: string;
  batch_no: string;
  expiry_date?: string;
  qty_on_hand?: number;
  active?: boolean;
}

export interface FlowOption {
  id: string;
  name: string;
  active?: boolean;
  batches: BatchOption[];
}

export interface ProductOption {
  id: string;
  name: string;
  code?: string;
  category_id?: string;
  category_name?: string;
  flows?: FlowOption[];
  barcode?: string | null;
  qty_on_hand?: number;
  price_retail?: number;
  price_wholesale?: number;
  price_dealer?: number;
  cost_price?: number;
  min_price?: number;
  base_unit_id?: string;
  units?: { unit_id: string; factor: number; unit_name?: string }[];
  active?: boolean;
}

export function priceForLevel(p: ProductOption, level?: string): number {
  if (level === "wholesale") return p.price_wholesale ?? p.price_retail ?? 0;
  if (level === "dealer") return p.price_dealer ?? p.price_retail ?? 0;
  return p.price_retail ?? 0;
}

export function ProductPicker({
  products,
  value,
  onChange,
  priceLevel,
  showCost = false,
  placeholder = "Search product by name, code or barcode…",
  inputRef: outerRef,
  onPicked,
}: {
  products: ProductOption[];
  value: string;
  onChange: (id: string, product?: ProductOption) => void;
  priceLevel?: string;
  showCost?: boolean;
  placeholder?: string;
  inputRef?: Ref<HTMLInputElement>;
  onPicked?: () => void;
}) {
  const [q, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const selected = products.find((p) => p.id === value);
  const matches = useMemo(() => {
    const query = q.trim().toLowerCase();
    const list = query
      ? products.filter((p) => `${p.name} ${p.code ?? ""} ${p.barcode ?? ""}`.toLowerCase().includes(query))
      : products;
    return list.slice(0, 30);
  }, [products, q]);

  const pick = (p: ProductOption) => { onChange(p.id, p); setOpen(false); setQ(""); onPicked?.(); };
  const keys = usePickerKeys(matches, pick, setOpen);
  return (
    <div className="picker">
      <input
        ref={(el) => { keys.inputRef.current = el; if (typeof outerRef === "function") outerRef(el); else if (outerRef) (outerRef as { current: HTMLInputElement | null }).current = el; }}
        type="text"
        value={open ? q : selected ? selected.name : q}
        placeholder={placeholder}
        onFocus={() => { setOpen(true); setQ(""); keys.place(); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); keys.place(); }}
        onKeyDown={keys.onKeyDown}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        aria-label="Product"
      />
      {open && (
        <div className="picker-list" ref={keys.listRef} style={keys.listStyle}>
          {matches.length === 0 && <div className="picker-item">No product found.</div>}
          {matches.map((p, i) => (
            <button
              key={p.id}
              type="button"
              tabIndex={-1}
              className={`picker-item${i === keys.hi ? " highlighted" : ""}`}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => keys.setHi(i)}
              onClick={() => pick(p)}
            >
              {p.name}
              <span className="sub">
                {p.code ? `${p.code} · ` : ""}{p.category_name ? `${p.category_name} · ` : ""}Stock {fmtNum(p.qty_on_hand ?? 0)} · Price {fmtMoney(priceForLevel(p, priceLevel))}
                {showCost && p.cost_price !== undefined ? ` · Cost ${fmtMoney(p.cost_price)}` : ""}
              </span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export interface BankOption {
  id: string;
  bank_name: string;
  account_title?: string;
  account_no?: string;
  balance?: number;
  active?: boolean;
}

export function BankAccountPicker({
  banks,
  value,
  onChange,
  allowEmpty = false,
  emptyLabel = "Select bank account",
}: {
  banks: BankOption[];
  value: string;
  onChange: (id: string) => void;
  allowEmpty?: boolean;
  emptyLabel?: string;
}) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label="Bank account">
      {allowEmpty && <option value="">{emptyLabel}</option>}
      {!allowEmpty && <option value="">{emptyLabel}</option>}
      {banks.map((b) => (
        <option key={b.id} value={b.id}>
          {b.bank_name}{b.account_title ? ` — ${b.account_title}` : ""}{b.account_no ? ` (${b.account_no})` : ""}
          {b.balance !== undefined ? ` · ${fmtMoney(b.balance)}` : ""}
        </option>
      ))}
    </select>
  );
}
