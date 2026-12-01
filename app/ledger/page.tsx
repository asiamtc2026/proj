import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import LedgerClient from "./LedgerClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

function fyLabelFor(date: string, fyStartMonth: number): string {
  const y = Number(date.slice(0, 4));
  const m = Number(date.slice(5, 7));
  const startYear = m >= fyStartMonth ? y : y - 1;
  return `${startYear}-${String(startYear + 1).slice(2)}`;
}

export default async function LedgerPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "accounts");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const asOf = sp(params.asof, today);
  const viewId = sp(params.view, "");
  const ledgerTarget = sp(params.target, "");
  const fyParam = sp(params.fy, "");
  const vType = sp(params.vtype, "");
  const store = getStore();

  const settings = await store.getSettings(session).catch(() => null);
  const fyStartMonth = settings?.fy_start_month ?? 7;
  // The yearly tab's select carries the FY start year; the store wants a label like "2026-27".
  const fy = fyParam
    ? /^\d{4}$/.test(fyParam)
      ? `${fyParam}-${String(Number(fyParam) + 1).slice(2)}`
      : fyParam
    : fyLabelFor(today, fyStartMonth);

  const [accountsRaw, tb, vouchersRes, partiesRes, periods] = await Promise.all([
    store.listAccounts(session).catch(() => []),
    store.getTrialBalance(session, { from, to }).catch(() => null),
    tab === "vouchers"
      ? store.listVouchers(session, { from, to, type: vType || undefined, page: 1, pageSize: 200 }).catch(() => null)
      : Promise.resolve(null),
    store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
    store.getPeriodLocks(session).catch(() => []),
  ]);

  const tbRows = (tb?.rows ?? []).map((r) => ({
    ...r.account,
    account_id: r.account.id,
    opening_debit: r.opening_debit,
    opening_credit: r.opening_credit,
    period_debit: r.period_debit,
    period_credit: r.period_credit,
    debit: r.debit,
    credit: r.credit,
  }));
  const tbTotals = tb ? { total_debit: tb.total_debit, total_credit: tb.total_credit, balanced: tb.balanced } : null;
  const tbById = new Map(tbRows.map((r) => [r.account_id, r]));
  const accounts = accountsRaw.map((a) => ({
    ...a,
    debit: tbById.get(a.id)?.debit ?? 0,
    credit: tbById.get(a.id)?.credit ?? 0,
  }));
  const vouchers = (vouchersRes?.rows ?? []).map((v) => ({ ...v, amount: v.total }));
  const parties = partiesRes?.rows ?? [];

  let voucherDetail: { voucher: unknown; lines: unknown[] } | null = null;
  if (viewId) {
    const d = await store.getVoucher(session, viewId).catch(() => null);
    if (d) voucherDetail = { voucher: d.voucher, lines: d.lines };
  }

  const targetIsParty = parties.some((p) => p.id === ledgerTarget);
  const target = targetIsParty ? { partyId: ledgerTarget } : { accountId: ledgerTarget };

  let accountLedger: unknown[] = [];
  let ledgerOpening = 0;
  let ledgerClosing = 0;
  if (tab === "ledger" && ledgerTarget) {
    const res = await store.getAccountLedger(session, target, { from, to }).catch(() => null);
    if (res) {
      accountLedger = res.lines;
      ledgerOpening = res.opening_balance;
      ledgerClosing = res.closing_balance;
    }
  }

  let pl: unknown = {};
  if (tab === "pl") pl = (await store.getProfitLoss(session, { from, to }).catch(() => null)) ?? {};

  let bs: unknown = {};
  if (tab === "bs") bs = (await store.getBalanceSheet(session, asOf).catch(() => null)) ?? {};

  let yearly: unknown = {};
  if (tab === "yearly" && ledgerTarget) {
    yearly = (await store.getYearlyLedger(session, target, fy).catch(() => null)) ?? {};
  }

  const tabs = [
    { key: "accounts", label: "Chart of Accounts" },
    { key: "vouchers", label: "Vouchers" },
    { key: "ledger", label: "Account Ledger" },
    { key: "tb", label: "Trial Balance" },
    { key: "pl", label: "Profit & Loss" },
    { key: "bs", label: "Balance Sheet" },
    { key: "yearly", label: "Yearly Ledger" },
    { key: "periods", label: "Periods & FY" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>General Ledger &amp; Accounting</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/ledger" />
      <LedgerClient
        tab={tab}
        accounts={accounts as never}
        tbRows={tbRows as never}
        tbTotals={tbTotals as never}
        vouchers={vouchers as never}
        voucherDetail={voucherDetail as never}
        viewId={viewId}
        parties={parties as never}
        accountLedger={accountLedger as never}
        ledgerOpening={ledgerOpening}
        ledgerClosing={ledgerClosing}
        ledgerTarget={ledgerTarget}
        pl={pl as never}
        bs={bs as never}
        yearly={yearly as never}
        fy={fy.slice(0, 4)}
        fyStartMonth={fyStartMonth}
        periods={periods as never}
        from={from}
        to={to}
        asOf={asOf}
        vType={vType}
        canAdd={Boolean(session.role.perms.modules.ledger?.includes("add"))}
        canEdit={Boolean(session.role.perms.modules.ledger?.includes("edit"))}
        canCancel={Boolean(session.role.perms.modules.ledger?.includes("cancel"))}
        canExport={Boolean(session.role.perms.modules.ledger?.includes("export"))}
        seeLedger={Boolean(session.role.perms.see_ledger)}
        seeProfit={Boolean(session.role.perms.see_profit)}
        isAdmin={session.role.key === "admin"}
      />
    </div>
  );
}
