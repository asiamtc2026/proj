import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import StockClient from "./StockClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function StockPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "summary");
  const productId = sp(params.product, "");
  const asOf = sp(params.asof, "");
  const filter = sp(params.filter, "");
  const from = sp(params.from, "");
  const to = sp(params.to, todayISO());
  const store = getStore();

  const summaryRes = await store.getStockSummary(session, asOf ? { asOf } : {}).catch(() => null);
  const summaryRows = (summaryRes?.rows ?? []).map((r) => ({
    ...r.product,
    product_id: r.product.id,
    category_name: r.category_name,
    qty_on_hand: r.qty_on_hand,
    avg_cost: r.avg_cost,
    value: r.value,
    status: r.status,
  }));
  const summaryTotals = summaryRes
    ? { total_qty: summaryRes.total_qty, total_value: summaryRes.total_value }
    : null;

  const products: unknown[] = [];
  try {
    let page = 1;
    for (;;) {
      const res = await store.listProducts(session, { page, pageSize: 200, status: "all" });
      products.push(...res.rows);
      if (products.length >= res.total || res.rows.length === 0 || page >= 10) break;
      page += 1;
    }
  } catch {
    /* empty list below */
  }

  let ledger: unknown[] = [];
  if (tab === "ledger" && productId) {
    const res = await store
      .getStockLedger(session, productId, { from: from || undefined, to })
      .catch(() => null);
    ledger = (res?.rows ?? []).map((r) => ({
      ...r.movement,
      running_qty: r.running_qty,
      running_value: r.running_value,
    }));
  }

  const tabs = [
    { key: "summary", label: "Summary" },
    { key: "ledger", label: "Ledger" },
    { key: "opening", label: "Opening Stock" },
    { key: "adjustments", label: "Adjustments" },
    { key: "count", label: "Physical Count" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Stock</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/stock" />
      <StockClient
        tab={tab}
        summary={summaryRows as never}
        summaryTotals={summaryTotals as never}
        products={products as never}
        ledger={ledger as never}
        productId={productId}
        asOf={asOf}
        filter={filter}
        from={from}
        to={to}
        canAdd={Boolean(session.role.perms.modules.stock?.includes("add"))}
        canExport={Boolean(session.role.perms.modules.stock?.includes("export"))}
        seeCost={Boolean(session.role.perms.see_cost)}
      />
    </div>
  );
}
