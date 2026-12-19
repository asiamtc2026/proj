"use client";

// Read-only A-to-Z reports: one tab per business module for the selected
// period. Data is computed on the server (lib/domain/reports.ts
// moduleReports) from the same helpers the module pages use. Search and
// per-table Excel export come from DataTable; print shows the full
// (unpaginated) table for the open report on clean A4.

import * as XLSX from "xlsx";
import type {
  ModuleReports,
  ReportColumn,
  ReportSection,
  ReportStat,
  ReportTable,
} from "@/lib/domain/reports";
import { DataTable, type Column } from "@/components/DataTable";
import { fmtDate, fmtMoney, fmtNum } from "@/components/format";
import { useClientTab, TAB_EVENT } from "@/components/useClientTab";

type Row = Record<string, string | number | null>;

function statText(stat: ReportStat): string {
  if (stat.value === null || stat.value === undefined) return "—";
  return stat.money ? `Rs ${fmtMoney(stat.value)}` : fmtNum(stat.value);
}

function cellText(col: ReportColumn, value: string | number | null): string {
  if (value === null || value === undefined || value === "") return "—";
  if (col.date) return fmtDate(String(value));
  if (col.money) return fmtMoney(Number(value));
  if (col.numeric) return fmtNum(Number(value));
  return String(value);
}

const BADGE_KEYS = new Set(["status", "severity", "direction", "kind", "active", "type"]);

function badgeClass(value: string): string {
  const v = value.toLowerCase();
  if (["posted", "cleared", "active", "receipt", "ok", "present", "paid", "resolved"].includes(v))
    return "badge badge-green";
  if (["cancelled", "bounced", "inactive", "out", "high", "absent"].includes(v))
    return "badge badge-red";
  if (["pending", "deposited", "low", "medium", "payment", "issued"].includes(v))
    return "badge badge-amber";
  return "badge";
}

function toColumns(table: ReportTable): Column<Row>[] {
  return table.columns.map((col) => ({
    key: col.key,
    label: col.label,
    numeric: col.numeric,
    value: (row: Row) => {
      const v = row[col.key];
      return v === null || v === undefined ? "" : v;
    },
    render: (row: Row) => {
      const v = row[col.key];
      if (BADGE_KEYS.has(col.key) && typeof v === "string" && v !== "")
        return <span className={badgeClass(v)}>{v}</span>;
      return cellText(col, v);
    },
  }));
}

function sheetName(name: string, used: Set<string>): string {
  const base = name.replace(/[\\/?*[\]:]/g, " ").trim().slice(0, 31) || "Sheet";
  let candidate = base;
  let i = 2;
  while (used.has(candidate.toLowerCase())) {
    const suffix = ` ${i++}`;
    candidate = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(candidate.toLowerCase());
  return candidate;
}

function downloadAllExcel(data: ModuleReports) {
  const wb = XLSX.utils.book_new();
  const used = new Set<string>();
  const summary: Record<string, string | number>[] = [];
  for (const section of data.sections)
    for (const stat of section.stats)
      summary.push({
        Report: section.label,
        Figure: stat.label,
        Value: stat.value ?? "",
        Note: stat.hint ?? "",
      });
  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(summary),
    sheetName("Summary", used),
  );
  for (const section of data.sections) {
    for (const table of section.tables) {
      const rows = table.rows.map((row) => {
        const out: Record<string, string | number> = {};
        for (const col of table.columns) {
          const v = row[col.key];
          out[col.label] = v === null || v === undefined ? "" : v;
        }
        return out;
      });
      const ws = XLSX.utils.json_to_sheet(
        rows.length ? rows : [Object.fromEntries(table.columns.map((c) => [c.label, ""]))],
      );
      XLSX.utils.book_append_sheet(wb, ws, sheetName(table.title, used));
    }
  }
  XLSX.writeFile(wb, `reports-${data.range.from}-to-${data.range.to}.xlsx`);
}

function StatGrid({ stats }: { stats: ReportStat[] }) {
  return (
    <div className="stat-grid">
      {stats.map((stat) => (
        <div className="stat-card" key={stat.label}>
          <div className="stat-label">{stat.label}</div>
          <div className="stat-value">{statText(stat)}</div>
          {stat.hint && <div className="note">{stat.hint}</div>}
        </div>
      ))}
    </div>
  );
}

function PrintTable({ table }: { table: ReportTable }) {
  return (
    <div className="print-only" style={{ marginTop: 14 }}>
      <h3 style={{ margin: "0 0 6px" }}>{table.title}</h3>
      {table.rows.length === 0 ? (
        <p>{table.emptyText}</p>
      ) : (
        <table className="print-table">
          <thead>
            <tr>
              {table.columns.map((col) => (
                <th key={col.key} className={col.numeric ? "num" : undefined}>
                  {col.label}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, i) => (
              <tr key={String(row.id ?? i)}>
                {table.columns.map((col) => (
                  <td key={col.key} className={col.numeric ? "num" : undefined}>
                    {cellText(col, row[col.key])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export default function ReportsClient({
  tab: initialTab,
  data,
  companyName,
  canPrint,
  canExport,
}: {
  tab: string;
  data: ModuleReports;
  companyName: string;
  canPrint: boolean;
  canExport: boolean;
}) {
  const tab = useClientTab(initialTab, "/reports");
  const { from, to } = data.range;
  const periodLabel =
    from === to ? fmtDate(from) : `${fmtDate(from)} to ${fmtDate(to)}`;
  const section: ReportSection | undefined = data.sections.find(
    (s) => s.key === tab,
  );

  const goTo = (key: string) => {
    const url = new URL(window.location.href);
    url.searchParams.set("tab", key);
    url.searchParams.set("from", from);
    url.searchParams.set("to", to);
    window.history.replaceState(null, "", url.toString());
    window.dispatchEvent(
      new CustomEvent(TAB_EVENT, { detail: { base: "/reports", tab: key } }),
    );
  };

  const actions = (
    <div className="toolbar no-print">
      <span className="note">
        Period: <b>{periodLabel}</b>
        {section ? ` · ${section.label} report` : " · All modules"}
      </span>
      <div className="spacer">
        {canExport && (
          <button
            type="button"
            className="btn btn-small"
            onClick={() => downloadAllExcel(data)}
          >
            Download All Reports (Excel)
          </button>
        )}
        {canPrint && (
          <button
            type="button"
            className="btn btn-small btn-primary"
            onClick={() => window.print()}
          >
            Print {section ? section.label : "Overview"}
          </button>
        )}
      </div>
    </div>
  );

  const printHead = (
    <div className="print-head">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img className="print-logo" src="/logo-mark-light.png" alt="" />
      <div className="co">{companyName}</div>
      <div className="sub">
        {section ? `${section.label} Report` : "Reports Overview"} · {periodLabel}
      </div>
    </div>
  );

  if (data.sections.length === 0) {
    return (
      <div className="empty-box">
        <div className="empty-title">No reports available</div>
        <div>
          Your role cannot view any business module, so there is nothing to
          report. Ask the Admin to check your role permissions.
        </div>
      </div>
    );
  }

  if (!section) {
    return (
      <div>
        {printHead}
        {actions}
        <div className="grid-3">
          {data.sections.map((s) => (
            <button
              key={s.key}
              type="button"
              className="card"
              style={{ textAlign: "left", cursor: "pointer", font: "inherit", color: "inherit" }}
              onClick={() => goTo(s.key)}
            >
              <div className="stat-label">{s.label}</div>
              {s.stats.slice(0, 3).map((stat) => (
                <div
                  key={stat.label}
                  style={{ display: "flex", justifyContent: "space-between", gap: 10, marginTop: 6 }}
                >
                  <span className="note">{stat.label}</span>
                  <b style={{ fontVariantNumeric: "tabular-nums" }}>{statText(stat)}</b>
                </div>
              ))}
              <div className="note no-print" style={{ marginTop: 8 }}>
                Open {s.label} report →
              </div>
            </button>
          ))}
        </div>
        <div className="print-foot" />
      </div>
    );
  }

  return (
    <div>
      {printHead}
      {actions}
      {section.note && (
        <p className="note" style={{ marginTop: 0 }}>
          {section.note}
        </p>
      )}
      <StatGrid stats={section.stats} />
      {section.tables.map((table) => (
        <div className="card report-card" key={table.key}>
          <h2 style={{ marginTop: 0 }}>{table.title}</h2>
          <div className="no-print">
            <DataTable
              rows={table.rows}
              columns={toColumns(table)}
              exportName={`report-${table.key}-${from}-to-${to}`}
              canExport={canExport}
              pageSize={50}
              emptyText={table.emptyText}
              searchPlaceholder={`Search ${section.label.toLowerCase()}…`}
            />
          </div>
          <PrintTable table={table} />
        </div>
      ))}
      <div className="print-foot" />
    </div>
  );
}
