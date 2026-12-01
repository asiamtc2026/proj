// Pure money / date / numbering helpers + the domain error type.
// Every posting boundary rounds to 2dp (numeric(14,2) PKR).

import type { Db } from "../types";

export class DomainError extends Error {
  code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "DomainError";
    this.code = code;
  }
}

export function fail(message: string, code?: string): never {
  throw new DomainError(message, code);
}

/** Round to 2 decimal places (half away from zero for positives). */
export function round2(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function isValidDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(value + "T12:00:00");
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

export function assertDate(value: string, label = "Date"): void {
  if (!isValidDate(value)) fail(`${label} must be a valid date (YYYY-MM-DD).`);
}

export function assertPositive(amount: number, label = "Amount"): void {
  if (!Number.isFinite(amount) || amount <= 0)
    fail(`${label} must be more than zero.`);
}

export function assertNonNegative(amount: number, label = "Amount"): void {
  if (!Number.isFinite(amount) || amount < 0)
    fail(`${label} cannot be negative.`);
}

/** Financial-year start year for a date, e.g. 2026-12-01 with FY start 7 -> 2026. */
export function fyStartYear(date: string, fyStartMonth: number): number {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  return m >= fyStartMonth ? y : y - 1;
}

/** FY label like "2026-27". */
export function fyLabel(date: string, fyStartMonth: number): string {
  const y = fyStartYear(date, fyStartMonth);
  return `${y}-${String(y + 1).slice(2)}`;
}

/** FY date range [from, to] inclusive for an FY label. */
export function fyRange(
  fy: string,
  fyStartMonth: number,
): { from: string; to: string } {
  const y = Number(fy.slice(0, 4));
  const from = `${y}-${String(fyStartMonth).padStart(2, "0")}-01`;
  const endYear = fyStartMonth === 1 ? y : y + 1;
  const endMonth = fyStartMonth === 1 ? 12 : fyStartMonth - 1;
  const last = new Date(Date.UTC(endYear, endMonth, 0)).getUTCDate();
  const to = `${endYear}-${String(endMonth).padStart(2, "0")}-${String(last).padStart(2, "0")}`;
  return { from, to };
}

/** Mint the next document number for a counter type in the date's FY. */
export function nextNumber(db: Db, type: string, date: string): string {
  const fy = fyLabel(date, db.settings.fy_start_month);
  let counter = db.doc_counters.find((c) => c.type === type && c.fy === fy);
  if (!counter) {
    counter = { type, fy, next_number: 1 };
    db.doc_counters.push(counter);
  }
  const n = counter.next_number;
  counter.next_number += 1;
  return `${type}-${String(n).padStart(4, "0")}`;
}

/** Reject postings dated inside a locked period. */
export function assertPeriodOpen(db: Db, date: string): void {
  const year = Number(date.slice(0, 4));
  const month = Number(date.slice(5, 7));
  const lock = db.period_locks.find((p) => p.year === year && p.month === month);
  if (lock?.locked) {
    fail(
      `Period ${String(month).padStart(2, "0")}-${year} is locked. Ask Admin to unlock it before posting.`,
      "period_locked",
    );
  }
}

/** Last calendar day of a YYYY-MM month, as YYYY-MM-DD. */
export function monthEnd(month: string): string {
  const [y, m] = month.split("-").map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${month}-${String(last).padStart(2, "0")}`;
}

export function nowISO(): string {
  return new Date().toISOString();
}

let idCounter = 0;
/** UUID-ish id; uses crypto.randomUUID when available. */
export function newId(): string {
  const c = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto;
  if (c?.randomUUID) return c.randomUUID();
  idCounter += 1;
  return `00000000-0000-4000-8000-${String(Date.now() % 1e9).padStart(9, "0")}${String(idCounter % 1000).padStart(3, "0")}`;
}
