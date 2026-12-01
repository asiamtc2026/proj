import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import type { ReactNode } from "react";
import { getSession } from "@/lib/auth";
import { getStore, isSupabaseConfigured } from "@/lib/store";
import Shell from "@/components/Shell";
import "./globals.css";

export const metadata: Metadata = {
  title: "Younis Melamine — Trading Management Software",
  description: "Trading management for Younis Melamine: inventory, stock, sales, purchase, ledger, cash & bank, recovery, cheques and business radar.",
};

// Every page reads the session cookie, so routes cannot prerender instantly.
// With cacheComponents enabled, instant = false allows blocking on the
// session check (same pattern as the reference app).
export const instant = false;

async function safe<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export default async function RootLayout({ children }: { children: ReactNode }) {
  const cookieStore = await cookies();
  const theme = cookieStore.get("ym-theme")?.value === "dark" ? "dark" : "light";
  const session = await safe(() => getSession(), null);

  if (!session) {
    const hdrs = await headers();
    const pathname = hdrs.get("x-pathname") ?? hdrs.get("next-url") ?? "";
    const cleanPath = pathname.split("?")[0];
    if (cleanPath && cleanPath !== "/login" && !cleanPath.startsWith("/login/")) {
      redirect("/login");
    }
    return (
      <html lang="en" data-theme={theme}>
        <body>{children}</body>
      </html>
    );
  }

  const store = getStore();
  const settings = await safe(() => store.getSettings(session), null);
  const companyName = settings?.company_name || "Younis Melamine";
  const alerts = await safe(() => store.getAlerts(session), []);
  const alertCount = alerts.filter((a) => a.status === "new").length;
  const demo = !isSupabaseConfigured();

  return (
    <html lang="en" data-theme={theme}>
      <body>
        <Shell user={session} companyName={companyName} alertCount={alertCount} demo={demo}>
          {children}
        </Shell>
      </body>
    </html>
  );
}
