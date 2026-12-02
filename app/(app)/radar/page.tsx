import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import RadarClient from "./RadarClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function RadarPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "alerts");
  const store = getStore();

  const [alerts, settings] = await Promise.all([
    store.getAlerts(session).catch(() => []),
    store.getSettings(session).catch(() => null),
  ]);

  const tabs = [
    { key: "alerts", label: "Alert Center" },
    { key: "settings", label: "Alert Settings" },
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Business Radar &amp; Alerts</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/radar" />
      <RadarClient
        tab={tab}
        alerts={alerts as never}
        settings={(settings ?? {}) as never}
        canEdit={Boolean(session.role.perms.modules.radar?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.radar?.includes("export"))}
        isAdmin={session.role.key === "admin"}
      />
    </div>
  );
}
