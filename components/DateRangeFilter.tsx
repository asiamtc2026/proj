"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { addDaysISO, todayISO } from "./format";

export function rangeFor(preset: string): { from: string; to: string } {
  const today = todayISO();
  switch (preset) {
    case "today":
      return { from: today, to: today };
    case "yesterday": {
      const y = addDaysISO(today, -1);
      return { from: y, to: y };
    }
    case "week":
      return { from: addDaysISO(today, -6), to: today };
    case "month":
      return { from: today.slice(0, 8) + "01", to: today };
    case "year":
      return { from: today.slice(0, 5) + "01-01", to: today };
    default:
      return { from: today.slice(0, 8) + "01", to: today };
  }
}

export function DateRangeFilter({
  from,
  to,
  presets = ["today", "yesterday", "week", "month", "year", "custom"],
}: {
  from: string;
  to: string;
  presets?: string[];
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const [f, setF] = useState(from);
  const [t, setT] = useState(to);
  // Optimistic preset highlight: activePreset is derived from server
  // props, so on a slow connection the clicked preset would not light
  // up (and the old one stays lit) until navigation lands — user
  // clicks again and the navigations race. Light it immediately.
  const [pickedPreset, setPickedPreset] = useState<string | null>(null);
  const [prevRange, setPrevRange] = useState(`${from}|${to}`);
  if (`${from}|${to}` !== prevRange) {
    setPrevRange(`${from}|${to}`);
    setPickedPreset(null);
    setF(from);
    setT(to);
  }

  const apply = (nf: string, nt: string) => {
    const p = new URLSearchParams(searchParams.toString());
    p.set("from", nf);
    p.set("to", nt);
    router.push(`?${p.toString()}`);
  };

  const labels: Record<string, string> = {
    today: "Today", yesterday: "Yesterday", week: "This Week", month: "This Month", year: "This Year", custom: "Custom",
  };

  const activePreset = presets.find((p) => {
    if (p === "custom") return false;
    const r = rangeFor(p);
    return r.from === from && r.to === to;
  });

  return (
    <div className="filter-bar" style={{ margin: 0 }}>
      <div className="field">
        <label>Period</label>
        <div className="preset-row">
          {presets.filter((p) => p !== "custom").map((p) => (
            <button
              key={p}
              type="button"
              className={p === (pickedPreset ?? activePreset) ? "btn btn-small btn-primary" : "btn btn-small"}
              onClick={() => { const r = rangeFor(p); setPickedPreset(p); setF(r.from); setT(r.to); apply(r.from, r.to); }}
            >
              {labels[p]}
            </button>
          ))}
        </div>
      </div>
      <div className="field">
        <label>From</label>
        <input type="date" value={f} onChange={(e) => setF(e.target.value)} />
      </div>
      <div className="field">
        <label>To</label>
        <input type="date" value={t} onChange={(e) => setT(e.target.value)} />
      </div>
      <button type="button" className="btn btn-small btn-primary" onClick={() => { setPickedPreset("custom"); apply(f, t); }}>Apply</button>
    </div>
  );
}
