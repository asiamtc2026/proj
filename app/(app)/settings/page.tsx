import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore, isSupabaseConfigured } from "@/lib/store";
import { Tabs } from "@/components/Bits";
import { sp } from "@/components/contract";
import { todayISO } from "@/components/format";
import SettingsClient from "./SettingsClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await getSession();
  if (!session) redirect("/login");
  const params = await searchParams;
  const tab = sp(params.tab, "general");
  const today = todayISO();
  const from = sp(params.from, today.slice(0, 8) + "01");
  const to = sp(params.to, today);
  const auditAction = sp(params.action, "");
  const auditEntity = sp(params.entity, "");
  const isAdmin = session.role.key === "admin";
  const store = getStore();

  const [settings, roles, users, salesmen, accounts, tb, auditRes] = await Promise.all([
    store.getSettings(session).catch(() => null),
    store.getRoles(session).catch(() => []),
    isAdmin ? store.getUsers(session).catch(() => []) : Promise.resolve([]),
    store.listSalesmen(session).catch(() => []),
    store.listAccounts(session).catch(() => []),
    store.getTrialBalance(session, { from, to }).catch(() => null),
    tab === "audit" && isAdmin
      ? store.getAuditLog(session, { from, to, entity: auditEntity || undefined, page: 1, pageSize: 200 }).catch(() => null)
      : Promise.resolve(null),
  ]);

  const tbById = new Map((tb?.rows ?? []).map((r) => [r.account.id, r]));
  const expenseHeads = accounts
    .filter((a) => a.type === "expense")
    .map((a) => ({
      ...a,
      debit: tbById.get(a.id)?.debit ?? 0,
      credit: tbById.get(a.id)?.credit ?? 0,
    }));
  const demo = !isSupabaseConfigured();

  const tabs = [
    { key: "general", label: "Company & General" },
    { key: "roles", label: "Roles & Permissions" },
    { key: "users", label: "Users" },
    { key: "heads", label: "Expense Heads" },
    { key: "backup", label: "Backup" },
    ...(isAdmin ? [{ key: "audit", label: "Audit Log" }] : []),
  ];

  return (
    <div>
      <div className="page-head">
        <h1>Settings</h1>
      </div>
      <Tabs tabs={tabs} active={tab} base="/settings" />
      <SettingsClient
        tab={tab}
        settings={(settings ?? {}) as never}
        roles={roles as never}
        users={users as never}
        salesmen={salesmen as never}
        expenseHeads={expenseHeads as never}
        audit={(auditRes?.rows ?? []) as never}
        from={from}
        to={to}
        auditAction={auditAction}
        auditEntity={auditEntity}
        demo={demo}
        isAdmin={isAdmin}
        canEdit={Boolean(session.role.perms.modules.settings?.includes("edit"))}
        canExport={Boolean(session.role.perms.modules.settings?.includes("export"))}
      />
    </div>
  );
}
