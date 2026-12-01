import { notFound, redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { PrintBar, PrintShell } from "@/components/Bits";
import { fmtDate, fmtMoney } from "@/components/format";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function VoucherPrintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const { id } = await params;
  const store = getStore();
  const d = await store.getVoucher(session, id).catch(() => null);
  if (!d) notFound();
  const { voucher, lines } = d;
  const [accounts, partiesRes, settings] = await Promise.all([
    store.listAccounts(session).catch(() => []),
    store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.getSettings(session).catch(() => null),
  ]);
  const parties = partiesRes?.rows ?? [];
  const accountName = (aid: string) => {
    const a = accounts.find((x) => x.id === aid);
    return a ? `${a.code} — ${a.name}` : aid;
  };
  const partyName = (pid: string | null) =>
    pid ? parties.find((p) => p.id === pid)?.name ?? "—" : "—";

  return (
    <div className="print-standalone">
      <PrintBar />
      <PrintShell title={`Voucher ${voucher.number}`} companyName={settings?.company_name || "Younis Melamine"}>
        <p style={{ fontSize: 13 }}>
          <b>Type:</b> {voucher.type.replace(/_/g, " ")} · <b>Date:</b> {fmtDate(voucher.date)} · <b>Status:</b> {voucher.status}
          {voucher.narration ? <><br /><b>Narration:</b> {voucher.narration}</> : null}
        </p>
        <table className="print-table">
          <thead>
            <tr><th>Account</th><th>Party</th><th className="num">Debit</th><th className="num">Credit</th></tr>
          </thead>
          <tbody>
            {lines.map((l) => (
              <tr key={l.id}>
                <td>{accountName(l.account_id)}</td>
                <td>{partyName(l.party_id)}</td>
                <td className="num">{l.debit ? fmtMoney(l.debit) : "—"}</td>
                <td className="num">{l.credit ? fmtMoney(l.credit) : "—"}</td>
              </tr>
            ))}
            <tr>
              <td colSpan={2}><b>Total</b></td>
              <td className="num"><b>{fmtMoney(lines.reduce((a, l) => a + l.debit, 0))}</b></td>
              <td className="num"><b>{fmtMoney(lines.reduce((a, l) => a + l.credit, 0))}</b></td>
            </tr>
          </tbody>
        </table>
        <div className="sig-row">
          <div className="sig">Prepared By</div>
          <div className="sig">Approved By</div>
        </div>
      </PrintShell>
    </div>
  );
}
