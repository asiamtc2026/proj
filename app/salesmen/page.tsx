import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import SalesmenClient from "./SalesmenClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function SalesmenPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const salesmanId = sp(params.salesman, "");
  const store = getStore();

  const [salesmen, employees, banks] = await Promise.all([
    store.listSalesmen(session).catch(() => []),
    store.listEmployees(session).catch(() => []),
    store.listBankAccounts(session).catch(() => []),
  ]);

  let report: unknown = {};
  if (salesmanId) {
    report = (await store.getSalesmanReport(session, salesmanId, { from, to }).catch(() => null)) ?? {};
  }

  return (
    <div>
      <div className="page-head">
        <h1>Salesmen</h1>
      </div>
      <SalesmenClient
        salesmen={salesmen as never}
        employees={employees as never}
        banks={banks as never}
        report={report as never}
        salesmanId={salesmanId}
        from={from}
        to={to}
        canAdd={Boolean(session.role.perms.modules.salesmen?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.salesmen?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.salesmen?.includes("export"))}
      />
    </div>
  );
}
