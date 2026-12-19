"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { SessionUser } from "@/lib/types";
import { logoutAction } from "@/app/actions/auth";
import { NAV, NAV_BOTTOM, can } from "./perms";
import ChatPanel from "./ChatPanel";
import { ToastHost } from "./Toast";

const NAV_ICONS: Record<string, ReactNode> = {
  dashboard: <><rect x="3" y="3" width="8" height="8" rx="1.5" /><rect x="13" y="3" width="8" height="5" rx="1.5" /><rect x="13" y="10" width="8" height="11" rx="1.5" /><rect x="3" y="13" width="8" height="8" rx="1.5" /></>,
  inventory: <><path d="M4 8l8-4 8 4v8l-8 4-8-4z" /><path d="M4 8l8 4 8-4M12 12v8" /></>,
  stock: <><path d="M4 20V10M10 20V4M16 20v-8M22 20H2" /></>,
  sales: <><path d="M4 5h16l-1.5 9h-13z" /><path d="M6 14l1 5h12" /><circle cx="9" cy="21" r="1" /><circle cx="17" cy="21" r="1" /></>,
  purchase: <><path d="M5 8h14l-1 12H6z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></>,
  parties: <><circle cx="9" cy="8" r="3.5" /><path d="M3 20c0-3.3 2.7-5 6-5s6 1.7 6 5" /><path d="M16 5.5a3.5 3.5 0 0 1 0 6M18.5 15.3c1.7.8 2.5 2.4 2.5 4.7" /></>,
  ledger: <><path d="M5 3h14v18H5z" /><path d="M9 8h6M9 12h6M9 16h4" /></>,
  cashbank: <><rect x="2.5" y="6" width="19" height="12" rx="2" /><circle cx="12" cy="12" r="2.6" /><path d="M6 9.5h.01M18 14.5h.01" /></>,
  employees: <><circle cx="12" cy="8" r="3.5" /><path d="M5 20c0-3.6 3.1-5.5 7-5.5s7 1.9 7 5.5" /></>,
  salesmen: <><path d="M4 19V6a2 2 0 0 1 2-2h4v15" /><path d="M10 19h10M14 9l3 3-3 3" /></>,
  recovery: <><path d="M4 12a8 8 0 1 0 2.3-5.6" /><path d="M4 4v4h4" /></>,
  cheques: <><rect x="3" y="6" width="18" height="12" rx="2" /><path d="M3 10h18M7 15h4" /></>,
  radar: <><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="4.5" /><path d="M12 12L19 5" /></>,
  reports: <><path d="M5 3h14v18H5z" /><path d="M9 17v-5M12.5 17V8M16 17v-3" /></>,
  chatbot: <><path d="M4 5h16v11H9l-5 4z" /></>,
  settings: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" /></>,
  audit: <><path d="M6 3h9l4 4v14H6z" /><path d="M15 3v4h4M9.5 13h5M9.5 17h5" /></>,
};

function NavIcon({ module }: { module: string }) {
  return (
    <svg className="nav-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {NAV_ICONS[module] ?? <circle cx="12" cy="12" r="8" />}
    </svg>
  );
}

function ThemeToggle() {
  const toggle = () => {
    const el = document.documentElement;
    const next = el.getAttribute("data-theme") === "dark" ? "light" : "dark";
    el.setAttribute("data-theme", next);
    try {
      localStorage.setItem("ym-theme", next);
    } catch { /* ignore */ }
    document.cookie = `ym-theme=${next}; path=/; max-age=${60 * 60 * 24 * 365}; samesite=lax`;
  };
  return (
    <button type="button" className="icon-btn" onClick={toggle} aria-label="Toggle theme" title="Light / dark theme">
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
        <circle cx="12" cy="12" r="4" />
        <path d="M12 2.5v2.5M12 19v2.5M2.5 12H5M19 12h2.5M5 5l1.8 1.8M17.2 17.2L19 19M19 5l-1.8 1.8M6.8 17.2L5 19" />
      </svg>
    </button>
  );
}

export default function Shell({
  user,
  companyName,
  alertCount,
  demo,
  children,
}: {
  user: SessionUser;
  companyName: string;
  alertCount: number;
  demo: boolean;
  children: ReactNode;
}) {
  const pathname = usePathname() ?? "";
  const [drawer, setDrawer] = useState(false);
  const isActive = (href: string) => {
    const base = href.split("?")[0];
    if (base === "/dashboard") return pathname === "/dashboard" || pathname === "/";
    return pathname === base || pathname.startsWith(base + "/");
  };

  const nav = (
    <>
      <div className="sidebar-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="brand-logo" src="/logo-mark-light.png" alt="" />
        <span className="brand-text">
          {companyName}
          <span className="sub">Trading Management Software</span>
        </span>
      </div>
      {NAV.map((group) => {
        const items = group.items.filter((i) => can(user, i.module, "view"));
        if (!items.length) return null;
        return (
          <div key={group.group}>
            <div className="nav-group-label">{group.group}</div>
            {items.map((i) => (
              <Link key={i.href} href={i.href} prefetch={false} className={isActive(i.href) ? "nav-link active" : "nav-link"} onClick={() => setDrawer(false)}>
                <NavIcon module={i.module} />
                {i.label}
              </Link>
            ))}
          </div>
        );
      })}
      <div className="sidebar-bottom">
        {NAV_BOTTOM.filter((i) => can(user, i.module, "view")).map((i) => (
          <Link key={i.href} href={i.href} prefetch={false} className={isActive(i.href) ? "nav-link active" : "nav-link"} onClick={() => setDrawer(false)}>
            <NavIcon module={i.module} />
            {i.label}
          </Link>
        ))}
      </div>
    </>
  );

  return (
    <div className="shell">
      {drawer && <div className="sidebar-scrim" onClick={() => setDrawer(false)} aria-hidden="true" />}
      <aside className={drawer ? "sidebar open" : "sidebar"} aria-label="Main navigation">{nav}</aside>
      <div className="main-wrap">
        <header className="topbar">
          <button type="button" className="icon-btn menu-btn" onClick={() => setDrawer(true)} aria-label="Open menu">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
              <path d="M4 7h16M4 12h16M4 17h16" />
            </svg>
          </button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img className="topbar-logo" src="/logo-mark.png" alt="" />
          <span className="company">{companyName}</span>
          <div className="topbar-right">
            <Link href="/radar" prefetch={false} className="icon-btn" aria-label="Alerts" title="Business Radar alerts">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M18 16H6c1.2-1.6 2-3 2-6a4 4 0 0 1 8 0c0 3 .8 4.4 2 6z" />
                <path d="M10 19a2 2 0 0 0 4 0" />
              </svg>
              {alertCount > 0 && <span className="bell-count">{alertCount > 99 ? "99+" : alertCount}</span>}
            </Link>
            <ThemeToggle />
            <div className="user-chip">
              <span className="who">
                <b>{user.display_name}</b>
                <span>{user.role?.name ?? ""}</span>
              </span>
              <form action={logoutAction}>
                <button type="submit" className="btn btn-small">Logout</button>
              </form>
            </div>
          </div>
        </header>
        {demo && <div className="demo-banner">Demo mode — local data (changes are saved on this device only)</div>}
        <main className="page">{children}</main>
      </div>
      <ChatPanel />
      <ToastHost />
    </div>
  );
}
