import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import PartiesClient from "./PartiesClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function PartiesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "parties");
  const type = sp(params.type, "");
  const historyParty = sp(params.party, "");
  const store = getStore();

  const settings = await store.getSettings(session).catch(() => null);
  const deadDays = settings?.dead_party_days ?? 90;

  const [partiesRes, salesmen, agingCustomers, agingSuppliers, deadRes] = await Promise.all([
    store.listParties(session, { type: type || undefined, page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listSalesmen(session).catch(() => []),
    tab === "aging" ? store.getAging(session, "customer").catch(() => []) : Promise.resolve([]),
    tab === "aging" ? store.getAging(session, "supplier").catch(() => []) : Promise.resolve([]),
    tab === "dead" ? store.getDeadParties(session, deadDays).catch(() => []) : Promise.resolve([]),
  ]);

  const aging = [
    ...agingCustomers.map((r) => ({ ...r, type: "customer" })),
    ...agingSuppliers.map((r) => ({ ...r, type: "supplier" })),
  ].sort((a, b) => b.total - a.total);
  const dead = deadRes.map((r) => ({
    ...r.party,
    party_id: r.party.id,
    last_sale_date: r.last_sale_date,
    days_since: r.days_since,
    balance: r.receivable,
  }));

  let history: unknown[] = [];
  if (historyParty && tab === "dealer") history = await store.getDealerHistory(session, historyParty).catch(() => []);
  if (historyParty && tab === "supplier") history = await store.getSupplierHistory(session, historyParty).catch(() => []);

  const tabs = [
    { key: "parties", label: "Parties" },
    { key: "aging", label: "Aging Report" },
    { key: "dead", label: "Dead Party Radar" },
    { key: "dealer", label: "Dealer History" },
    { key: "supplier", label: "Supplier History" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Customers &amp; Suppliers</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/parties" />
      <PartiesClient
        tab={tab}
        parties={(partiesRes?.rows ?? []) as never}
        salesmen={salesmen as never}
        aging={aging as never}
        dead={dead as never}
        deadDays={deadDays}
        history={history as never}
        historyParty={historyParty}
        type={type}
        canAdd={Boolean(session.role.perms.modules.parties?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.parties?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.parties?.includes("export"))}
      />
    </div>
  );
}
