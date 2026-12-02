import Link from "next/link";
import type { ReactNode } from "react";
import { fmtDate, fmtMoney, fmtPKR, todayISO } from "./format";
import PrintButton from "./PrintButton";

export function Money({ value, pkr = false }: { value: number | null | undefined; pkr?: boolean }) {
  return <span>{pkr ? fmtPKR(value) : fmtMoney(value)}</span>;
}

export function DateFmt({ value }: { value: string | null | undefined }) {
  return <span>{fmtDate(value)}</span>;
}

export function StatCard({
  label,
  value,
  sub,
  tone = "",
  href,
}: {
  label: string;
  value: ReactNode;
  sub?: string;
  tone?: "" | "green" | "amber" | "red" | "blue";
  href?: string;
}) {
  const inner = (
    <>
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {sub && <div className="note">{sub}</div>}
    </>
  );
  const cls = `stat-card ${tone}`.trim();
  if (href) return <Link href={href} prefetch={false} className={cls}>{inner}</Link>;
  return <div className={cls}>{inner}</div>;
}

const BADGE_TONES: Record<string, string> = {
  posted: "badge-green", active: "badge-green", cleared: "badge-green", paid: "badge-green",
  present: "badge-green", resolved: "badge-green", open: "badge-blue",
  pending: "badge-amber", deposited: "badge-blue", generated: "badge-amber", new: "badge-red",
  read: "badge-blue", snoozed: "badge-amber", promised: "badge-blue", partially_paid: "badge-amber",
  disputed: "badge-red", late: "badge-amber", half_day: "badge-amber", leave: "badge-blue",
  cancelled: "badge-red", bounced: "badge-red", absent: "badge-red", inactive: "badge-red",
  closed: "badge", high: "badge-red", medium: "badge-amber", low: "badge-blue",
};

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const s = String(status ?? "—");
  const tone = BADGE_TONES[s.toLowerCase()] ?? "badge";
  const label = s.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
  return <span className={`badge ${tone}`}>{label}</span>;
}

export function EmptyState({
  text,
  title,
  action,
}: {
  text: string;
  title?: string;
  action?: ReactNode;
}) {
  if (!title && !action) return <div className="empty">{text}</div>;
  return (
    <div className="empty-box">
      {title && <div className="empty-title">{title}</div>}
      <div>{text}</div>
      {action}
    </div>
  );
}

export function Tabs({
  tabs,
  active,
  base,
  extra = {},
}: {
  tabs: { key: string; label: string }[];
  active: string;
  base: string;
  extra?: Record<string, string>;
}) {
  const qs = (key: string) => {
    const p = new URLSearchParams({ ...extra, tab: key });
    return `${base}?${p.toString()}`;
  };
  return (
    <nav className="tabs" aria-label="Tabs">
      {tabs.map((t) => (
        <Link key={t.key} href={qs(t.key)} prefetch={false} className={t.key === active ? "tab active" : "tab"}>
          {t.label}
        </Link>
      ))}
    </nav>
  );
}

export function PrintShell({
  title,
  companyName = "Younis Melamine",
  children,
  thermal = false,
}: {
  title: string;
  companyName?: string;
  children: ReactNode;
  thermal?: boolean;
}) {
  return (
    <div className={thermal ? "print-sheet thermal-sheet thermal-page" : "print-sheet"}>
      <div className="print-head">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="print-logo" src="/logo-mark.png" alt="" />
        <div className="co">{companyName}</div>
        <div className="sub">Trading Management Software</div>
        <div style={{ fontWeight: 700, marginTop: 4 }}>{title}</div>
        <div className="sub">Date: {fmtDate(todayISO())}</div>
      </div>
      {children}
      <div className="print-foot">{companyName} — </div>
    </div>
  );
}

export function PrintBar({ thermalHref, a4Href }: { thermalHref?: string; a4Href?: string }) {
  return (
    <div className="toolbar no-print">
      <PrintButton />
      {thermalHref && <Link className="btn" href={thermalHref}>Thermal 80mm</Link>}
      {a4Href && <Link className="btn" href={a4Href}>A4 view</Link>}
    </div>
  );
}
