import type { Metadata } from "next";
import { cookies } from "next/headers";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: "Younis Melamine — Trading Management Software",
  description: "Trading management for Younis Melamine: inventory, stock, sales, purchase, ledger, cash & bank, recovery, cheques and business radar.",
};

// Root layout stays session-free so /login renders instantly with no
// database hole. The session gate lives in app/(app)/layout.tsx.
// instant = false allows the theme-cookie read to block prerendering.
export const instant = false;
export default async function RootLayout({ children }: { children: ReactNode }) {
  const theme = (await cookies()).get("ym-theme")?.value === "dark" ? "dark" : "light";
  return (
    <html lang="en" data-theme={theme}>
      <body>{children}</body>
    </html>
  );
}
