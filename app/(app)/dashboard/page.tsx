import Link from "next/link";
import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { BarChart, LineChart, CHART_COLORS } from "@/components/Charts";
import { EmptyState, PrintShell, StatCard } from "@/components/Bits";
import PrintButton from "@/components/PrintButton";
import { fmtDate, fmtMoney, todayISO } from "@/components/format";
import { asRows, sp } from "@/components/contract";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

type Rec = Record<string, unknown>;

function num(obj: unknown, ...keys: string[]): number | null {
  if (!obj || typeof obj !== "object") return null;
  const o = obj as Rec;
  for (const k of keys) {
    if (o[k] !== undefined && o[k] !== null && !Number.isNaN(Number(o[k]))) return Number(o[k]);
  }
  return null;
}

function sub(obj: unknown, ...keys: string[]): Rec {
  if (!obj || typeof obj !== "object") return {};
  const o = obj as Rec;
  for (const k of keys) {
    if (o[k] && typeof o[k] === "object" && !Array.isArray(o[k])) return o[k] as Rec;
  }
  return {};
}

export default async function DashboardPage({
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

  let dash: Rec = {};
  try {
    dash = ((await getStore().getDashboard(session, { from, to })) ?? {}) as Rec;
  } catch {
    dash = {};
  }
  const cards = { ...sub(dash, "cards", "summary"), ...dash };
  const todayW = sub(dash, "today", "today_widgets");
  const radar = sub(dash, "radar", "radar_counts", "alerts");
  const seeProfit = Boolean(session.role?.perms?.see_profit);

  const sales = num(cards, "sales", "total_sales", "sales_total");
  const purchases = num(cards, "purchases", "total_purchases", "purchase_total");
  const grossProfit = seeProfit ? num(cards, "gross_profit", "grossProfit") : null;
  const expenses = num(cards, "expenses", "total_expenses", "expense_total");
  const netProfit = seeProfit ? num(cards, "net_profit", "netProfit") : null;
  const receivable = num(cards, "receivable", "total_receivable", "receivables");
  const payable = num(cards, "payable", "total_payable", "payables");
  const cash = num(cards, "cash", "cash_in_hand", "cash_balance");
  const bank = num(cards, "bank", "bank_balance", "total_bank");

  const trendRaw = asRows<Rec>(dash.trend ?? dash.trend_series ?? dash.sales_vs_purchases ?? []);
  const trend = trendRaw.map((r) => ({
    label: fmtDate(String(r.date ?? r.label ?? r.day ?? "")).slice(0, 5) || String(r.label ?? ""),
    sales: Number(r.sales ?? r.sale ?? 0),
    purchases: Number(r.purchases ?? r.purchase ?? 0),
  }));

  const topProducts = asRows<Rec>(dash.top_products ?? dash.topProducts ?? []).map((r) => ({
    label: String(r.name ?? r.product_name ?? r.product ?? "—"),
    value: Number(r.amount ?? r.value ?? r.total ?? r.qty ?? 0),
  }));
  const topCustomers = asRows<Rec>(dash.top_customers ?? dash.topCustomers ?? []).map((r) => ({
    label: String(r.name ?? r.party_name ?? r.customer ?? "—"),
    value: Number(r.amount ?? r.value ?? r.total ?? 0),
  }));
  const expByCat = asRows<Rec>(dash.expenses_by_category ?? dash.expense_by_category ?? dash.expensesByCategory ?? []).map((r) => ({
    label: String(r.name ?? r.head ?? r.category ?? "—"),
    value: Number(r.amount ?? r.value ?? r.total ?? 0),
  }));

  const lowStock = num(radar, "low_stock", "lowStock", "low_stock_count");
  const overdue = num(radar, "overdue", "overdue_count", "overdue_payments");
  const chequesDue = num(radar, "cheques_due_count", "cheques_due", "cheques_due_this_week", "chequesDue");

  return (
    <div>
      <div className="page-head">
        <h1>Dashboard</h1>
        <span className="note">{fmtDate(from)} to {fmtDate(to)}</span>
        <div className="spacer no-print">
          <PrintButton label="Print Snapshot" />
        </div>
      </div>

      <div className="card no-print" style={{ padding: 12 }}>
        <DateRangeFilter from={from} to={to} />
      </div>

      <div className="quick-actions no-print" style={{ margin: "12px 0" }}>
        <Link href="/sales?action=new" prefetch={false} className="btn btn-primary">+ New Sale</Link>
        <Link href="/purchases?action=new" prefetch={false} className="btn btn-primary">+ New Purchase</Link>
        <Link href="/cash-bank?action=receive" prefetch={false} className="btn">Receive Payment</Link>
        <Link href="/cash-bank?action=expense" prefetch={false} className="btn">Add Expense</Link>
      </div>

      <PrintShell title={`Dashboard — ${fmtDate(from)} to ${fmtDate(to)}`}>
        <div className="stat-grid">
          <StatCard label="Total Sales" value={sales === null ? "—" : `Rs ${fmtMoney(sales)}`} tone="green" href={`/sales?from=${from}&to=${to}`} />
          <StatCard label="Total Purchases" value={purchases === null ? "—" : `Rs ${fmtMoney(purchases)}`} tone="blue" href={`/purchases?from=${from}&to=${to}`} />
          {seeProfit && <StatCard label="Gross Profit" value={grossProfit === null ? "—" : `Rs ${fmtMoney(grossProfit)}`} tone="green" href={`/ledger?tab=pl&from=${from}&to=${to}`} />}
          <StatCard label="Total Expenses" value={expenses === null ? "—" : `Rs ${fmtMoney(expenses)}`} tone="red" href={`/cash-bank?tab=expenses&from=${from}&to=${to}`} />
          {seeProfit && <StatCard label="Net Profit" value={netProfit === null ? "—" : `Rs ${fmtMoney(netProfit)}`} tone="green" href={`/ledger?tab=pl&from=${from}&to=${to}`} />}
        </div>

        <div className="stat-grid">
          <StatCard label="Receivable (Customers)" value={receivable === null ? "—" : `Rs ${fmtMoney(receivable)}`} tone="amber" href="/recovery" />
          <StatCard label="Payable (Suppliers)" value={payable === null ? "—" : `Rs ${fmtMoney(payable)}`} tone="amber" href="/parties?tab=aging" />
          <StatCard label="Cash in Hand" value={cash === null ? "—" : `Rs ${fmtMoney(cash)}`} href="/cash-bank?tab=cashbook" />
          <StatCard label="Bank Balance" value={bank === null ? "—" : `Rs ${fmtMoney(bank)}`} href="/cash-bank?tab=banks" />
        </div>

        <div className="card">
          <h2>Today — {fmtDate(today)}</h2>
          <div className="stat-grid" style={{ marginBottom: 0 }}>
            <StatCard label="Today's Sales" value={`Rs ${fmtMoney(num(todayW, "sales", "today_sales") ?? 0)}`} tone="green" href={`/sales?from=${today}&to=${today}`} />
            <StatCard label="Today's Collections" value={`Rs ${fmtMoney(num(todayW, "collections", "today_collections", "received") ?? 0)}`} tone="green" href="/recovery?tab=history" />
            <StatCard label="Today's Purchases" value={`Rs ${fmtMoney(num(todayW, "purchases", "today_purchases") ?? 0)}`} tone="blue" href={`/purchases?from=${today}&to=${today}`} />
            <StatCard label="Today's Expenses" value={`Rs ${fmtMoney(num(todayW, "expenses", "today_expenses") ?? 0)}`} tone="red" href={`/cash-bank?tab=expenses&from=${today}&to=${today}`} />
          </div>
        </div>

        <div className="grid-2 section">
          <div className="card">
            <h2>Sales vs Purchases</h2>
            {trend.length && trend.some((t) => (num(t, "sales") ?? 0) > 0 || (num(t, "purchases") ?? 0) > 0) ? (
              <LineChart data={trend} series={[{ key: "sales", label: "Sales", color: CHART_COLORS.TEAL }, { key: "purchases", label: "Purchases", color: CHART_COLORS.AMBER }]} />
            ) : (
              <EmptyState text="No sales or purchases in this period yet." />
            )}
          </div>
          <div className="card">
            <h2>Business Radar</h2>
            <div className="stat-grid" style={{ marginBottom: 0 }}>
              <StatCard label="Low Stock Items" value={lowStock ?? 0} tone="amber" href="/stock?filter=low" />
              <StatCard label="Overdue Payments" value={overdue ?? 0} tone="red" href="/recovery" />
              <StatCard label="Cheques Due This Week" value={chequesDue ?? 0} tone="amber" href="/cheques" />
            </div>
            <p className="note" style={{ marginTop: 10 }}><Link href="/radar" prefetch={false}>Open Alert Center →</Link></p>
          </div>
        </div>

        <div className="grid-3 section">
          <div className="card">
            <h2>Top 10 Products</h2>
            {topProducts.length ? <BarChart data={topProducts.slice(0, 10)} horizontal /> : <EmptyState text="No product sales in this period." />}
          </div>
          <div className="card">
            <h2>Top 10 Customers</h2>
            {topCustomers.length ? <BarChart data={topCustomers.slice(0, 10)} horizontal /> : <EmptyState text="No customer sales in this period." />}
          </div>
          <div className="card">
            <h2>Expenses by Category</h2>
            {expByCat.length ? <BarChart data={expByCat.slice(0, 10)} horizontal /> : <EmptyState text="No expenses in this period." />}
          </div>
        </div>
      </PrintShell>
    </div>
  );
}
