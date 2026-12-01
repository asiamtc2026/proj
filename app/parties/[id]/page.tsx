import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import PartyProfileClient from "./PartyProfileClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function PartyProfilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { id } = await params;
  const q = await searchParams;
  const tab = sp(q.tab, "overview");
  const today = todayISO();
  const from = sp(q.from, today.slice(0, 5) + "01-01");
  const to = sp(q.to, today);
  const store = getStore();

  const d = await store.getParty(session, id).catch(() => null);
  if (!d) notFound();

  const [ledgerRes, salesmen, settings, pendingAll] = await Promise.all([
    store.getPartyLedger(session, id, { from, to }).catch(() => null),
    store.listSalesmen(session).catch(() => []),
    store.getSettings(session).catch(() => null),
    store.getRecoveryPending(session).catch(() => []),
  ]);

  const party = {
    ...d.party,
    receivable: d.receivable,
    payable: d.payable,
    balance: Math.round((d.receivable - d.payable) * 100) / 100,
  };
  const ledger = ledgerRes?.lines ?? d.ledger.lines;
  const agingRow = d.aging.find((r) => r.party_id === id) ?? d.aging[0];
  const aging = agingRow
    ? {
        bucket_0_30: agingRow.bucket_0_30,
        bucket_31_60: agingRow.bucket_31_60,
        bucket_61_90: agingRow.bucket_61_90,
        bucket_90_plus: agingRow.bucket_90_plus,
        total: agingRow.total,
      }
    : {};
  const pendingInvoices = pendingAll
    .filter((r) => r.party_id === id)
    .map((r) => ({
      id: r.invoice_id,
      number: r.invoice_number,
      date: r.date,
      due_date: r.due_date,
      grand_total: r.grand_total,
      pending: r.pending,
      overdue_days: r.overdue_days,
    }));

  const tabs = [
    { key: "overview", label: "Overview" },
    { key: "transactions", label: "Transactions" },
    { key: "cheques", label: "Cheques" },
    { key: "recovery", label: "Recovery" },
    { key: "statement", label: "Statement" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>{d.party.name}</h1>
        <span className="note">{d.party.code}</span>
      </div>
      <Tabs tabs={tabs} active={tab} base={`/parties/${id}`} />
      <PartyProfileClient
        tab={tab}
        party={party as never}
        ledger={ledger as never}
        cheques={d.cheques as never}
        followups={d.followups as never}
        aging={aging as never}
        pendingInvoices={pendingInvoices as never}
        salesmen={salesmen as never}
        from={from}
        to={to}
        companyName={settings?.company_name || "Younis Melamine"}
        canEdit={Boolean(session.role.perms.modules.parties?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.parties?.includes("export"))}
        canReceive={Boolean(session.role.perms.modules.cashbank?.includes("add"))}
      />
    </div>
  );
}
