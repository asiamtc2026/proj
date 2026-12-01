"use client";

import { useMemo, useState } from "react";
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
  salesman_id?: string | null;
  is_walkin?: boolean;
  active?: boolean;
}

export function PartyPicker({
  parties,
  value,
  onChange,
  placeholder = "Search party by name or code…",
  required = false,
}: {
  parties: PartyOption[];
  value: string;
  onChange: (id: string, party?: PartyOption) => void;
  placeholder?: string;
  required?: boolean;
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

  return (
    <div className="picker">
      <input
        type="text"
        value={open ? q : selected ? `${selected.name}${selected.code ? ` (${selected.code})` : ""}` : q}
        placeholder={placeholder}
        required={required && !value}
        onFocus={() => { setOpen(true); setQ(""); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        aria-label="Party"
      />
      {open && (
        <div className="picker-list">
          {matches.length === 0 && <div className="picker-item">No party found.</div>}
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              className="picker-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(p.id, p); setOpen(false); setQ(""); }}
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

export interface ProductOption {
  id: string;
  name: string;
  code?: string;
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
}: {
  products: ProductOption[];
  value: string;
  onChange: (id: string, product?: ProductOption) => void;
  priceLevel?: string;
  showCost?: boolean;
  placeholder?: string;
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

  return (
    <div className="picker">
      <input
        type="text"
        value={open ? q : selected ? selected.name : q}
        placeholder={placeholder}
        onFocus={() => { setOpen(true); setQ(""); }}
        onChange={(e) => { setQ(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 180)}
        aria-label="Product"
      />
      {open && (
        <div className="picker-list">
          {matches.length === 0 && <div className="picker-item">No product found.</div>}
          {matches.map((p) => (
            <button
              key={p.id}
              type="button"
              className="picker-item"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => { onChange(p.id, p); setOpen(false); setQ(""); }}
            >
              {p.name}
              <span className="sub">
                {p.code ? `${p.code} · ` : ""}Stock {fmtNum(p.qty_on_hand ?? 0)} · Price {fmtMoney(priceForLevel(p, priceLevel))}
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
