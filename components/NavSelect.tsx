"use client";

import { useState, type ReactNode } from "react";

// Filter dropdown whose value comes from the server (searchParams) and
// whose change navigates to load that filter's data. With a plain
// controlled <select value={serverProp}>, on a slow connection the
// chosen value visibly snaps back to the old one until the navigation
// lands — the user picks again and the navigations race, same bounce
// as the old tab links. Keep the picked value locally (optimistic)
// until the server prop catches up.
export function NavSelect({
  value,
  onNavigate,
  className,
  style,
  ariaLabel,
  children,
}: {
  value: string;
  onNavigate: (value: string) => void;
  className?: string;
  style?: React.CSSProperties;
  ariaLabel?: string;
  children: ReactNode;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  const [prevValue, setPrevValue] = useState(value);
  // Server navigation landed (or a real navigation changed the filter):
  // the server value wins again.
  if (value !== prevValue) {
    setPrevValue(value);
    setPicked(null);
  }
  return (
    <select
      className={className}
      style={style}
      aria-label={ariaLabel}
      value={picked ?? value}
      onChange={(e) => {
        setPicked(e.target.value);
        onNavigate(e.target.value);
      }}
    >
      {children}
    </select>
  );
}

// Close a server-driven detail modal instantly: strip its query param
// from the URL without a navigation, so no full page reload races the
// user's next click. Caller hides the modal with local state.
export function stripQueryParams(...keys: string[]) {
  const url = new URL(window.location.href);
  for (const k of keys) url.searchParams.delete(k);
  window.history.replaceState(null, "", url.toString());
}
