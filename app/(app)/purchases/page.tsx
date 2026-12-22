import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import PurchasesClient from "./PurchasesClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function PurchasesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "invoices");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const status = sp(params.status, "");
  const partyId = sp(params.party, "");
  const viewId = sp(params.view, "");
  const returnInvoiceId = sp(params.invoice, "");
  const store = getStore();

  const [purchasesRes, partiesRes, productsRes, banks, units, categories] = await Promise.all([
    store.listPurchases(session, {
      from, to,
      status: status || undefined,
      partyId: partyId || undefined,
      page: 1, pageSize: 200,
    }).catch(() => null),
    store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listProducts(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.listBankAccounts(session).catch(() => []),
    store.listUnits(session).catch(() => []),
    store.listCategories(session).catch(() => []),
  ]);

  const detailId = viewId || returnInvoiceId;
  let detail: { invoice: unknown; lines: unknown[]; allocations: unknown[]; returns: unknown[] } | null = null;
  if (detailId) {
    const d = await store.getPurchase(session, detailId).catch(() => null);
    if (d) {
      const [vouchersRes, chequesRes] = await Promise.all([
        store.listVouchers(session, { page: 1, pageSize: 200 }).catch(() => null),
        store.listCheques(session, { page: 1, pageSize: 200 }).catch(() => null),
      ]);
      const voucherNo = new Map((vouchersRes?.rows ?? []).map((v) => [v.id, v.number]));
      const chequeSerial = new Map((chequesRes?.rows ?? []).map((c) => [c.id, c.serial]));
      detail = {
        invoice: d.invoice,
        lines: d.lines,
        allocations: d.allocations.map((a) => ({
          ...a,
          voucher_number: a.voucher_id ? voucherNo.get(a.voucher_id) ?? a.voucher_id : null,
          cheque_serial: a.cheque_id ? chequeSerial.get(a.cheque_id) ?? a.cheque_id : null,
        })),
        returns: d.returns,
      };
    }
  }

  const tabs = [
    { key: "invoices", label: "Purchase Invoices" },
    { key: "returns", label: "Purchase Returns" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Purchase</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/purchases" />
      <PurchasesClient
        tab={tab}
        purchases={(purchasesRes?.rows ?? []) as never}
        parties={(partiesRes?.rows ?? []) as never}
        products={(productsRes?.rows ?? []) as never}
        categories={categories as never}
        banks={banks as never}
        units={units as never}
        detail={detail as never}
        viewId={viewId}
        returnInvoiceId={returnInvoiceId}
        from={from}
        to={to}
        status={status}
        partyId={partyId}
        canAdd={Boolean(session.role.perms.modules.purchase?.includes("add"))}
        canCancel={Boolean(session.role.perms.modules.purchase?.includes("cancel"))}
        canPrint={Boolean(session.role.perms.modules.purchase?.includes("print"))}
        canExport={Boolean(session.role.perms.modules.purchase?.includes("export"))}
        seeCost={Boolean(session.role.perms.see_cost)}
      />
    </div>
  );
}
