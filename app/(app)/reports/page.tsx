import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { can } from "@/lib/permissions";
import { Tabs } from "@/components/Bits";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { addDaysISO, todayISO } from "@/components/format";
import { sp } from "@/components/contract";
import ReportsClient from "./ReportsClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export default async function ReportsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "overview");
  // Default: This Week (daily + weekly reporting); Today/Month/Custom via filter.
  const today = todayISO();
  let from = DATE_RE.test(sp(params.from)) ? sp(params.from) : addDaysISO(today, -6);
  let to = DATE_RE.test(sp(params.to)) ? sp(params.to) : today;
  if (from > to) [from, to] = [to, from];

  if (!can(session, "reports", "view")) {
    return (
      <div>
        <div className="page-head">
          <h1>Reports</h1>
        </div>
        <div className="empty-box">
          <div className="empty-title">No access</div>
          <div>
            Your role ({session.role.name}) does not have permission to view
            Reports. Ask the Admin to enable Reports for your role in
            Settings → Roles.
          </div>
        </div>
      </div>
    );
  }

  const store = getStore();
  const [data, settings] = await Promise.all([
    store.getModuleReports(session, { from, to }).catch(() => null),
    store.getSettings(session).catch(() => null),
  ]);
  const sections = data?.sections ?? [];
  const tabs = [
    { key: "overview", label: "Overview" },
    ...sections.map((s) => ({ key: s.key, label: s.label })),
  ];
  const activeTab = tabs.some((t) => t.key === tab) ? tab : "overview";

  return (
    <div>
      <div className="page-head no-print">
        <h1>Reports</h1>
        <span className="note">Every module, one period — read-only.</span>
      </div>
      <div className="card filter-card no-print" style={{ marginBottom: 14 }}>
        <DateRangeFilter
          from={from}
          to={to}
          presets={["today", "week", "month", "custom"]}
        />
      </div>
      <div className="no-print">
        <Tabs tabs={tabs} active={activeTab} base="/reports" extra={{ from, to }} />
      </div>
      <ReportsClient
        tab={activeTab}
        data={data ?? { range: { from, to }, sections: [] }}
        companyName={settings?.company_name || "Younis Melamine"}
        canPrint={can(session, "reports", "print")}
        canExport={can(session, "reports", "export")}
      />
    </div>
  );
}
