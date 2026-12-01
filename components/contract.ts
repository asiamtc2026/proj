// Defensive normalizers for store read-API results (ARCHITECTURE §7). The
// backend builder works in parallel; list endpoints may return either an
// array or { rows, total }. These helpers accept both so pages render either
// way. Detail getters may return { invoice, lines, ... } or a flattened
// object; pick() helpers in pages handle both.

export function asRows<T = Record<string, unknown>>(res: unknown): T[] {
  if (Array.isArray(res)) return res as T[];
  if (res && typeof res === "object") {
    const r = res as Record<string, unknown>;
    if (Array.isArray(r.rows)) return r.rows as T[];
    if (Array.isArray(r.data)) return r.data as T[];
    if (Array.isArray(r.items)) return r.items as T[];
  }
  return [];
}

export function asTotal(res: unknown, fallback: number): number {
  if (res && typeof res === "object" && "total" in (res as Record<string, unknown>)) {
    const t = Number((res as Record<string, unknown>).total);
    if (!Number.isNaN(t)) return t;
  }
  return fallback;
}

export function pick<T = Record<string, unknown>>(res: unknown, ...keys: string[]): T {
  if (!res || typeof res !== "object") return {} as T;
  const r = res as Record<string, unknown>;
  for (const k of keys) {
    if (r[k] && typeof r[k] === "object") return r[k] as T;
  }
  return r as T;
}

export function pickArr<T = Record<string, unknown>>(res: unknown, ...keys: string[]): T[] {
  if (!res || typeof res !== "object") return [];
  const r = res as Record<string, unknown>;
  for (const k of keys) {
    if (Array.isArray(r[k])) return r[k] as T[];
  }
  return [];
}

export interface ActionResult {
  ok: boolean;
  error?: string;
  code?: string;
  warnings?: string[];
  [key: string]: unknown;
}

export function errText(res: ActionResult | null | undefined, fallback: string): string {
  if (!res) return fallback;
  if (res.error) return String(res.error);
  return fallback;
}

export function sp(v: string | string[] | undefined, fallback = ""): string {
  if (Array.isArray(v)) return v[0] ?? fallback;
  return v ?? fallback;
}

export function spNum(v: string | string[] | undefined, fallback = 0): number {
  const n = Number(sp(v, ""));
  return Number.isNaN(n) ? fallback : n;
}
