import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSession } from "@/lib/auth";
import { getStore, isSupabaseConfigured } from "@/lib/store";
import Shell from "@/components/Shell";

// App routes block on the session check (cacheComponents: instant = false
// allows blocking on dynamic data instead of streaming a shell).
export const instant = false;

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export default async function AppLayout({ children }: { children: ReactNode }) {
  const session = await safe(() => getSession(), null);
  if (!session) redirect("/api/session-expired");

  const store = getStore();
  const settings = await safe(() => store.getSettings(session), null);
  const companyName = settings?.company_name || "Younis Melamine";
  const alerts = await safe(() => store.getAlerts(session), []);
  const alertCount = alerts.filter((a) => a.status === "new").length;
  const demo = !isSupabaseConfigured();

  return (
    <Shell user={session} companyName={companyName} alertCount={alertCount} demo={demo}>
      {children}
    </Shell>
  );
}
