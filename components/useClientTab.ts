import { useEffect, useState } from "react";

// Instant client-side tab state. Tab clicks used to be full server
// navigations (?tab= links re-running every store query on the page);
// on a slow connection nothing visibly changed for seconds, the user
// clicked again, and the earlier navigation landed last — the screen
// "went back" to the previous tab. Now the Tabs bar switches the tab
// locally (all tab data is already loaded with the page) and only
// mirrors the choice into the URL with history.replaceState.
export const TAB_EVENT = "ym:tab";

export function useClientTab(initialTab: string, base: string): string {
  const [tab, setTab] = useState(initialTab);
  const [prevInitial, setPrevInitial] = useState(initialTab);
  // A real server navigation (link from another screen, refresh) wins.
  if (initialTab !== prevInitial) {
    setPrevInitial(initialTab);
    setTab(initialTab);
  }
  useEffect(() => {
    const onTab = (e: Event) => {
      const detail = (e as CustomEvent<{ base: string; tab: string }>).detail;
      if (detail && detail.base === base) setTab(detail.tab);
    };
    window.addEventListener(TAB_EVENT, onTab);
    return () => window.removeEventListener(TAB_EVENT, onTab);
  }, [base]);
  return tab;
}
