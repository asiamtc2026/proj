"use client";

import { useState } from "react";
import { TAB_EVENT } from "./useClientTab";

// Tab bar that switches instantly on the client. The page already loads
// every tab's data, so a tab click must never wait on the server — that
// wait (with the old tab still highlighted) is what made users click
// again and land back on the previous tab. The URL is updated with
// history.replaceState so refresh/share still opens the same tab.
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
  const [current, setCurrent] = useState(active);
  const [prevActive, setPrevActive] = useState(active);
  if (active !== prevActive) {
    setPrevActive(active);
    setCurrent(active);
  }

  const href = (key: string) => {
    const p = new URLSearchParams({ ...extra, tab: key });
    return `${base}?${p.toString()}`;
  };

  const select = (key: string) => {
    if (key === current) return;
    setCurrent(key);
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(extra)) url.searchParams.set(k, v);
    url.searchParams.set("tab", key);
    url.searchParams.delete("action");
    window.history.replaceState(null, "", url.toString());
    window.dispatchEvent(new CustomEvent(TAB_EVENT, { detail: { base, tab: key } }));
  };

  return (
    <nav className="tabs" aria-label="Tabs">
      {tabs.map((t) => (
        <a
          key={t.key}
          href={href(t.key)}
          className={t.key === current ? "tab active" : "tab"}
          aria-current={t.key === current ? "page" : undefined}
          onClick={(e) => {
            // Let modified clicks (new tab/window) behave normally.
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey || e.button !== 0) return;
            e.preventDefault();
            select(t.key);
          }}
        >
          {t.label}
        </a>
      ))}
    </nav>
  );
}
