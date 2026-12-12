import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import CashBankClient from "./CashBankClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function CashBankPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "cashbook");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const bankId = sp(params.bank, "");
  const closeDate = sp(params.date, today);
  // Cash/Bank book pattern: one selected day (month tabs + date strip).
  const bookDateRaw = sp(params.bookDate, today);
  const bookDate = /^\d{4}-\d{2}-\d{2}$/.test(bookDateRaw) ? bookDateRaw : today;
  const bookAccountRaw = sp(params.bookAccount, "");
  const store = getStore();

  const [cashBook, banks, expensesRes, vouchersRes, partiesRes, salesmen, recovery, purchasesRes, accounts] =
    await Promise.all([
      store.getCashBook(session, { from, to }).catch(() => null),
      store.listBankAccounts(session).catch(() => []),
      store.listExpenses(session, { from, to, page: 1, pageSize: 200 }).catch(() => null),
      store.listVouchers(session, { from, to, page: 1, pageSize: 200 }).catch(() => null),
      store.listParties(session, { page: 1, pageSize: 200, status: "all" }).catch(() => null),
      store.listSalesmen(session).catch(() => []),
      store.getRecoveryPending(session).catch(() => []),
      store.listPurchases(session, { page: 1, pageSize: 200 }).catch(() => null),
      store.listAccounts(session).catch(() => []),
    ]);

  const effectiveBank = bankId || banks[0]?.id || "";
  const bankBookRes = effectiveBank
    ? await store.getBankBook(session, effectiveBank, { from, to }).catch(() => null)
    : null;

  // Day book for the pattern view: opening = balance before the selected
  // day, lines = that day only, closing = opening + receipts - payments.
  const bookAccount =
    bookAccountRaw === "cash" || banks.some((b) => b.id === bookAccountRaw)
      ? bookAccountRaw
      : tab === "banks"
        ? effectiveBank
        : "cash";
  const dayBook =
    bookAccount === "cash"
      ? await store.getCashBook(session, { from: bookDate, to: bookDate }).catch(() => null)
      : await store.getBankBook(session, bookAccount, { from: bookDate, to: bookDate }).catch(() => null);

  // Vouchers carry no party; enrich receipts/payments with the party name
  // from the cash/bank book lines of the same period.
  const partyByVoucher = new Map<string, string>();
  const noteParty = (lines: { voucher_id: string; party_name: string | null }[]) => {
    for (const l of lines) {
      if (l.party_name && !partyByVoucher.has(l.voucher_id)) partyByVoucher.set(l.voucher_id, l.party_name);
    }
  };
  if (cashBook) noteParty(cashBook.lines);
  if (bankBookRes) noteParty(bankBookRes.lines);
  for (const b of banks) {
    if (b.id === effectiveBank) continue;
    const bb = await store.getBankBook(session, b.id, { from, to }).catch(() => null);
    if (bb) noteParty(bb.lines);
  }
  const vouchers = (vouchersRes?.rows ?? []).map((v) => ({
    ...v,
    amount: v.total,
    party_name: partyByVoucher.get(v.id) ?? "",
  }));

  const pendingSales = recovery.map((r) => ({
    id: r.invoice_id,
    invoice_id: r.invoice_id,
    number: r.invoice_number,
    date: r.date,
    due_date: r.due_date,
    party_id: r.party_id,
    party_name: r.party_name,
    grand_total: r.grand_total,
    pending: r.pending,
    overdue_days: r.overdue_days,
  }));

  const dayClosing = await store.getDayClosing(session, closeDate).catch(() => null);
  const expenseHeads = accounts.filter((a) => a.type === "expense");

  const tabs = [
    { key: "cashbook", label: "Cash Book" },
    { key: "banks", label: "Bank Accounts" },
    { key: "receipts", label: "Receipts" },
    { key: "payments", label: "Payments" },
    { key: "expenses", label: "Expenses" },
    { key: "transfers", label: "Transfers" },
    { key: "reconciliation", label: "Reconciliation" },
    { key: "dayclosing", label: "Day Closing" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Cash, Bank &amp; Expenses</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/cash-bank" />
      <CashBankClient
        tab={tab}
        cashLines={(cashBook?.lines ?? []) as never}
        cashOpening={cashBook?.opening_balance ?? 0}
        cashClosing={cashBook ? cashBook.closing_balance : null}
        banks={banks as never}
        bankBook={(bankBookRes?.lines ?? []) as never}
        bankBookMeta={(bankBookRes ? { opening_balance: bankBookRes.opening_balance, closing_balance: bankBookRes.closing_balance } : {}) as never}
        bankId={effectiveBank}
        expenses={(expensesRes?.rows ?? []) as never}
        vouchers={vouchers as never}
        parties={(partiesRes?.rows ?? []) as never}
        salesmen={salesmen as never}
        pendingSales={pendingSales as never}
        purchases={(purchasesRes?.rows ?? []) as never}
        expenseHeads={expenseHeads as never}
        dayClosing={dayClosing as never}
        closeDate={closeDate}
        bookDate={bookDate}
        bookAccount={bookAccount}
        bookLines={(dayBook?.lines ?? []) as never}
        bookOpening={dayBook?.opening_balance ?? 0}
        bookClosing={dayBook?.closing_balance ?? 0}
        from={from}
        to={to}
        canAdd={Boolean(session.role.perms.modules.cashbank?.includes("add"))}
        canCancel={Boolean(session.role.perms.modules.cashbank?.includes("cancel"))}
        canExport={Boolean(session.role.perms.modules.cashbank?.includes("export"))}
        isAdmin={session.role.key === "admin"}
      />
    </div>
  );
}
