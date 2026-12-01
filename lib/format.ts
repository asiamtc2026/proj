// Formatting helpers: PKR with commas + 2 decimals, dates DD-MM-YYYY.
// All dates in the app are YYYY-MM-DD strings; "today" is Pakistan time.

/** 100000 -> "PKR 100,000.00" */
export function formatPKR(amount: number): string {
  const n = Math.round(amount * 100) / 100;
  return (
    "PKR " +
    n.toLocaleString("en-PK", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })
  );
}

/** 100000 -> "100,000.00" (no currency label). */
export function formatMoney(amount: number): string {
  const n = Math.round(amount * 100) / 100;
  return n.toLocaleString("en-PK", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
}

/** Plain number with commas, no decimals. */
export function formatNumber(amount: number): string {
  return Math.round(amount).toLocaleString("en-PK");
}

/** Quantity with commas (whole base units). */
export function formatQty(qty: number): string {
  return qty.toLocaleString("en-PK", { maximumFractionDigits: 2 });
}

/** "2026-11-19" -> "19-11-2026". Returns "—" for null/empty. */
export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const parts = iso.slice(0, 10).split("-");
  if (parts.length !== 3) return iso;
  return `${parts[2]}-${parts[1]}-${parts[0]}`;
}

/** Today's date in Pakistan time, as YYYY-MM-DD. */
export function todayPKT(): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Karachi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}

/** YYYY-MM-DD plus n days. */
export function addDays(iso: string, n: number): string {
  const d = new Date(iso + "T12:00:00");
  d.setDate(d.getDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Whole days from a to b (b - a). Negative when b is before a. */
export function daysBetween(a: string, b: string): number {
  const da = new Date(a + "T12:00:00").getTime();
  const db = new Date(b + "T12:00:00").getTime();
  return Math.round((db - da) / 86400000);
}

/** "2026-11-19" -> "19 Nov 2026". */
export function formatDateShort(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso + "T12:00:00");
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

/** First day of the month containing iso (YYYY-MM-DD). */
export function monthStart(iso: string): string {
  return iso.slice(0, 8) + "01";
}

/** Last day of the month containing iso (YYYY-MM-DD). */
export function monthEnd(iso: string): string {
  const y = Number(iso.slice(0, 4));
  const m = Number(iso.slice(5, 7));
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${iso.slice(0, 8)}${String(last).padStart(2, "0")}`;
}

/** "2026-12" -> "December 2026". */
export function formatMonth(month: string): string {
  const d = new Date(month + "-01T12:00:00");
  if (Number.isNaN(d.getTime())) return month;
  return d.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
}
