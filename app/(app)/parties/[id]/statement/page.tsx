import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { PrintBar, PrintShell } from "@/components/Bits";
import { sp } from "@/components/contract";
import { fmtDate, fmtMoney, todayISO } from "@/components/format";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function PartyStatementPrintPage({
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
  const today = todayISO();
  const from = sp(q.from, today.slice(0, 5) + "01-01");
  const to = sp(q.to, today);
  const store = getStore();

  const d = await store.getParty(session, id).catch(() => null);
  if (!d) notFound();
  const party = d.party;
  const [ledgerRes, settings] = await Promise.all([
    store.getPartyLedger(session, id, { from, to }).catch(() => null),
    store.getSettings(session).catch(() => null),
  ]);
  const ledger = ledgerRes?.lines ?? [];
  const openingBalance = ledgerRes?.opening_balance ?? 0;
  const closingBalance = ledgerRes?.closing_balance ?? 0;
  const companyName = settings?.company_name || "Younis Melamine";
  const totalDebit = ledger.reduce((a, r) => a + r.debit, 0);
  const totalCredit = ledger.reduce((a, r) => a + r.credit, 0);

  return (
    <div className="print-standalone">
      <PrintBar />
      <PrintShell title="Statement of Account" companyName={companyName}>
        <p style={{ fontSize: 13 }}>
          <b>{party.name}</b>{party.business_name ? ` (${party.business_name})` : ""} · {party.code}
          {party.address ? <><br />{party.address}</> : null}
          {party.phone ? <><br />Phone: {party.phone}</> : null}
          <br />Period: {fmtDate(from)} to {fmtDate(to)}
        </p>
        <table className="print-table">
          <thead>
            <tr><th>Date</th><th>Document</th><th className="num">Debit</th><th className="num">Credit</th><th className="num">Balance</th></tr>
          </thead>
          <tbody>
            <tr>
              <td>{fmtDate(from)}</td>
              <td>Opening Balance</td>
              <td className="num">—</td>
              <td className="num">—</td>
              <td className="num">{fmtMoney(openingBalance)}</td>
            </tr>
            {ledger.map((r) => (
              <tr key={r.id}>
                <td>{fmtDate(r.date)}</td>
                <td>{r.voucher_number}{r.narration ? ` — ${r.narration}` : ""}</td>
                <td className="num">{r.debit ? fmtMoney(r.debit) : "—"}</td>
                <td className="num">{r.credit ? fmtMoney(r.credit) : "—"}</td>
                <td className="num">{fmtMoney(r.running_balance)}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2}><b>Total / Closing Balance</b></td>
              <td className="num"><b>{fmtMoney(totalDebit)}</b></td>
              <td className="num"><b>{fmtMoney(totalCredit)}</b></td>
              <td className="num"><b>{fmtMoney(closingBalance)}</b></td>
            </tr>
          </tbody>
        </table>
        <div className="sig-row">
          <div className="sig">Prepared By</div>
          <div className="sig">For {companyName}</div>
        </div>
      </PrintShell>
    </div>
  );
}
