import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import InventoryClient from "./InventoryClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function InventoryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "products");
  const productId = sp(params.product, "");
  const store = getStore();

  // The store caps pageSize at 200; fetch all pages so client-side
  // search/sort/export see the full catalogue.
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
  const categories = await store.listCategories(session).catch(() => []);
  const units = await store.listUnits(session).catch(() => []);

  let priceHistory: unknown[] = [];
  let historyProduct: unknown = null;
  if (tab === "history" && productId) {
    const detail = await store.getProduct(session, productId).catch(() => null);
    if (detail) {
      historyProduct = detail.product;
      priceHistory = detail.price_history;
    }
  }

  const tabs = [
    { key: "products", label: "Products" },
    { key: "categories", label: "Categories" },
    { key: "units", label: "Units" },
    { key: "history", label: "Price History" },
    { key: "labels", label: "Barcode Labels" },
    { key: "import", label: "Import" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Inventory</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/inventory" />
      <InventoryClient
        tab={tab}
        products={products as never}
        categories={categories as never}
        units={units as never}
        priceHistory={priceHistory as never}
        historyProduct={historyProduct as never}
        historyProductId={productId}
        canAdd={Boolean(session.role.perms.modules.inventory?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.inventory?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.inventory?.includes("export"))}
        seeCost={Boolean(session.role.perms.see_cost)}
      />
    </div>
  );
}
