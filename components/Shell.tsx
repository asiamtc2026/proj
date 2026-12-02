"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useState, type ReactNode } from "react";
import type { SessionUser } from "@/lib/types";
import { logoutAction } from "@/app/actions/auth";
import { NAV, NAV_BOTTOM, can } from "./perms";
import ChatPanel from "./ChatPanel";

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
      ◐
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
        {companyName}
        <span className="sub">Trading Management Software</span>
      </div>
      {NAV.map((group) => {
        const items = group.items.filter((i) => can(user, i.module, "view"));
        if (!items.length) return null;
        return (
          <div key={group.group}>
            <div className="nav-group-label">{group.group}</div>
            {items.map((i) => (
              <Link key={i.href} href={i.href} prefetch={false} className={isActive(i.href) ? "nav-link active" : "nav-link"} onClick={() => setDrawer(false)}>
                {i.label}
              </Link>
            ))}
          </div>
        );
      })}
      <div className="sidebar-bottom">
        {NAV_BOTTOM.filter((i) => can(user, i.module, "view")).map((i) => (
          <Link key={i.href} href={i.href} prefetch={false} className={isActive(i.href) ? "nav-link active" : "nav-link"} onClick={() => setDrawer(false)}>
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
          <button type="button" className="icon-btn menu-btn" onClick={() => setDrawer(true)} aria-label="Open menu">☰</button>
          <span className="company">{companyName}</span>
          <div className="topbar-right">
            <Link href="/radar" prefetch={false} className="icon-btn" aria-label="Alerts" title="Business Radar alerts">
              🔔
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
    </div>
  );
}
