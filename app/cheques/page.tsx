import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import ChequesClient from "./ChequesClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function ChequesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "register");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 5) + "01-01");
  const to = sp(params.to, today);
  const status = sp(params.status, "");
  const direction = sp(params.direction, "");
  const partyId = sp(params.party, "");
  const viewId = sp(params.view, "");
  const store = getStore();

  const settings = await store.getSettings(session).catch(() => null);
  const dueAlertDays = settings?.cheque_due_alert_days ?? 3;

  const [chequesRes, partiesRes, banks] = await Promise.all([
    store.listCheques(session, {
      from, to,
      status: status || undefined,
      direction: direction || undefined,
      partyId: partyId || undefined,
      page: 1, pageSize: 200,
    }).catch(() => null),
    store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listBankAccounts(session).catch(() => []),
  ]);

  let detail: { cheque: unknown; events: unknown[]; allocations: unknown[] } | null = null;
  if (viewId) {
    const d = await store.getCheque(session, viewId).catch(() => null);
    if (d) {
      // Allocations carry invoice ids; resolve numbers for display.
      const [salesRes, purchasesRes] = await Promise.all([
        store.listSales(session, { page: 1, pageSize: 200 }).catch(() => null),
        store.listPurchases(session, { page: 1, pageSize: 200 }).catch(() => null),
      ]);
      const numberById = new Map<string, string>();
      for (const r of salesRes?.rows ?? []) numberById.set(r.id, r.number);
      for (const r of purchasesRes?.rows ?? []) numberById.set(r.id, r.number);
      detail = {
        cheque: d.cheque,
        events: d.events,
        allocations: d.allocations.map((a) => ({
          ...a,
          invoice_number: numberById.get(a.invoice_id) ?? a.invoice_id,
        })),
      };
    }
  }

  let partyCheques: unknown[] = [];
  if (tab === "partywise" && partyId) {
    partyCheques = await store.getPartyCheques(session, partyId).catch(() => []);
  }

  const tabs = [
    { key: "register", label: "Cheque Register" },
    { key: "partywise", label: "Party-Wise" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Cheque Management</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/cheques" />
      <ChequesClient
        tab={tab}
        cheques={(chequesRes?.rows ?? []) as never}
        partyCheques={partyCheques as never}
        parties={(partiesRes?.rows ?? []) as never}
        banks={banks as never}
        detail={detail as never}
        viewId={viewId}
        from={from}
        to={to}
        status={status}
        direction={direction}
        partyId={partyId}
        dueAlertDays={dueAlertDays}
        canAdd={Boolean(session.role.perms.modules.cheques?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.cheques?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.cheques?.includes("export"))}
      />
    </div>
  );
}
