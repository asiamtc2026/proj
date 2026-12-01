import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import RecoveryClient from "./RecoveryClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function RecoveryPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "pending");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const salesmanId = sp(params.salesman, session.salesman_id ?? "");
  const partyId = sp(params.party, "");
  const store = getStore();

  const [pendingRaw, followups, historyRaw, partiesRes, salesmen, banks] = await Promise.all([
    store.getRecoveryPending(session, salesmanId ? { salesmanId } : {}).catch(() => []),
    store.listFollowUps(session, {}).catch(() => []),
    tab === "history"
      ? store.getRecoveryHistory(session, { from, to, partyId: partyId || undefined }).catch(() => [])
      : Promise.resolve([]),
    store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listSalesmen(session).catch(() => []),
    store.listBankAccounts(session).catch(() => []),
  ]);

  const pending = pendingRaw.map((r) => ({
    ...r,
    id: r.invoice_id,
    number: r.invoice_number,
  }));
  const history = historyRaw.map((h) => ({
    ...h.voucher,
    voucher_id: h.voucher.id,
    voucher_number: h.voucher.number,
    party_name: h.party_name,
    amount: h.amount,
  }));

  const tabs = [
    { key: "pending", label: "Pending Payments" },
    { key: "receive", label: "Receive Payment" },
    { key: "followups", label: "Follow-ups" },
    { key: "history", label: "History" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Sales Recovery</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/recovery" />
      <RecoveryClient
        tab={tab}
        pending={pending as never}
        followups={followups as never}
        history={history as never}
        parties={(partiesRes?.rows ?? []) as never}
        salesmen={salesmen as never}
        banks={banks as never}
        salesmanId={salesmanId}
        partyId={partyId}
        from={from}
        to={to}
        canAdd={Boolean(session.role.perms.modules.recovery?.includes("add"))}
        canExport={Boolean(session.role.perms.modules.recovery?.includes("export"))}
      />
    </div>
  );
}
