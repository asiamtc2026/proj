"use client";

import { useMemo, useState, type ReactNode } from "react";
import * as XLSX from "xlsx";

export interface Column<T> {
  key: string;
  label: string;
  numeric?: boolean;
  sortable?: boolean;
  render?: (row: T) => ReactNode;
  value?: (row: T) => string | number;
  exportValue?: (row: T) => string | number;
}

export function exportExcel<T>(rows: T[], columns: Column<T>[], fileName: string) {
  const data = rows.map((r) => {
    const o: Record<string, string | number> = {};
    for (const c of columns) {
      o[c.label] = c.exportValue ? c.exportValue(r) : c.value ? c.value(r) : String((r as Record<string, unknown>)[c.key] ?? "");
    }
    return o;
  });
  const ws = XLSX.utils.json_to_sheet(data);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  XLSX.writeFile(wb, fileName.endsWith(".xlsx") ? fileName : `${fileName}.xlsx`);
}

export function DataTable<T extends Record<string, unknown>>({
  rows,
  columns,
  searchPlaceholder = "Search…",
  searchKeys,
  exportName,
  canExport = true,
  pageSize = 25,
  filterSlot,
  emptyText = "No records found.",
  rowClass,
  footer,
}: {
  rows: T[];
  columns: Column<T>[];
  searchPlaceholder?: string;
  searchKeys?: string[];
  exportName?: string;
  canExport?: boolean;
  pageSize?: number;
  filterSlot?: ReactNode;
  emptyText?: string;
  rowClass?: (row: T) => string;
  footer?: ReactNode;
}) {
  const [q, setQ] = useState("");
  const [sortKey, setSortKey] = useState<string>("");
  const [sortDir, setSortDir] = useState<1 | -1>(1);
  const [page, setPage] = useState(1);

  const cellValue = (row: T, c: Column<T>): string | number => {
    if (c.value) return c.value(row);
    const v = row[c.key];
    return typeof v === "number" ? v : String(v ?? "");
  };

  const filtered = useMemo(() => {
    const query = q.trim().toLowerCase();
    let out = rows;
    if (query) {
      out = rows.filter((r) => {
        const keys = searchKeys ?? columns.map((c) => c.key);
        return keys.some((k) => {
          const c = columns.find((x) => x.key === k);
          const v = c ? cellValue(r, c) : String(r[k] ?? "");
          return String(v).toLowerCase().includes(query);
        });
      });
    }
    if (sortKey) {
      const c = columns.find((x) => x.key === sortKey);
      if (c) {
        out = [...out].sort((a, b) => {
          const va = cellValue(a, c);
          const vb = cellValue(b, c);
          if (typeof va === "number" && typeof vb === "number") return (va - vb) * sortDir;
          return String(va).localeCompare(String(vb)) * sortDir;
        });
      }
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, q, sortKey, sortDir, columns, searchKeys]);

  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pages);
  const pageRows = filtered.slice((safePage - 1) * pageSize, safePage * pageSize);

  const toggleSort = (c: Column<T>) => {
    if (c.sortable === false) return;
    if (sortKey === c.key) setSortDir((d) => (d === 1 ? -1 : 1));
    else {
      setSortKey(c.key);
      setSortDir(1);
    }
  };

  return (
    <div>
      <div className="toolbar">
        <div className="search-box" style={{ flex: "1 1 220px", maxWidth: 360 }}>
          <input
            type="search"
            value={q}
            onChange={(e) => { setQ(e.target.value); setPage(1); }}
            placeholder={searchPlaceholder}
            aria-label={searchPlaceholder}
          />
        </div>
        {filterSlot}
        <div className="spacer">
          {exportName && canExport && (
            <button type="button" className="btn btn-small" onClick={() => exportExcel(filtered, columns, exportName)}>
              Export Excel
            </button>
          )}
        </div>
      </div>
      {filtered.length === 0 ? (
        <div className="empty-box">
          <div className="empty-title">{q ? "No matches" : "Nothing here yet"}</div>
          <div>{q ? "No records match this search. Try a different word." : emptyText}</div>
          {q && (
            <button type="button" className="btn btn-small" onClick={() => { setQ(""); setPage(1); }}>
              Clear search
            </button>
          )}
        </div>
      ) : (
        <>
          <div className="table-scroll">
            <table className="data-table">
              <thead>
                <tr>
                  {columns.map((c) => (
                    <th
                      key={c.key}
                      className={`${c.numeric ? "num" : ""} ${c.sortable !== false ? "sortable" : ""}`.trim()}
                      onClick={() => toggleSort(c)}
                    >
                      {c.label}
                      {sortKey === c.key ? (sortDir === 1 ? " ↑" : " ↓") : ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r, i) => (
                  <tr key={String(r.id ?? i)} className={rowClass ? rowClass(r) : undefined}>
                    {columns.map((c) => (
                      <td key={c.key} className={c.numeric ? "num" : undefined}>
                        {c.render ? c.render(r) : String(cellValue(r, c))}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
              {footer}
            </table>
          </div>
          <div className="pager">
            <span>
              Showing {filtered.length === 0 ? 0 : (safePage - 1) * pageSize + 1}–
              {Math.min(safePage * pageSize, filtered.length)} of {filtered.length}
            </span>
            <div className="spacer">
              <button type="button" className="btn btn-small" disabled={safePage <= 1} onClick={() => setPage(safePage - 1)}>Previous</button>{" "}
              <span>Page {safePage} / {pages}</span>{" "}
              <button type="button" className="btn btn-small" disabled={safePage >= pages} onClick={() => setPage(safePage + 1)}>Next</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
