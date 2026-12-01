import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import InvoicePrint from "@/components/InvoicePrint";
import { sp } from "@/components/contract";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

const s = (v: unknown) => String(v ?? "");

export default async function PurchasePrintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { id } = await params;
  const sp2 = await searchParams;
  const thermal = sp(sp2.thermal, "") === "1";
  const store = getStore();

  const d = await store.getPurchase(session, id).catch(() => null);
  if (!d) notFound();

  const [productsRes, units, settings] = await Promise.all([
    store.listProducts(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listUnits(session).catch(() => []),
    store.getSettings(session).catch(() => null),
  ]);
  const products = productsRes?.rows ?? [];

  return (
    <InvoicePrint
      kind="purchase"
      invoice={{ ...d.invoice, pending: d.pending } as never}
      lines={d.lines as never}
      party={d.party as never}
      companyName={settings?.company_name || "Younis Melamine"}
      thermal={thermal}
      productName={(pid) => products.find((p) => p.id === s(pid))?.name || s(pid)}
      unitName={(uid) => units.find((u) => u.id === s(uid))?.name || ""}
    />
  );
}
