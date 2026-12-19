// Permission helpers reading SessionUser.role.perms directly (ARCHITECTURE §6
// RolePerms shape), so the UI does not depend on lib/permissions.ts function
// names. Server actions still enforce every rule; this only hides UI.
import type { ActionKey, ModuleKey, SessionUser } from "@/lib/types";

export function can(user: SessionUser | null | undefined, module: ModuleKey, action: ActionKey = "view"): boolean {
  if (!user) return false;
  // Admin always can (matches lib/permissions.ts). This also keeps a newly
  // added module visible to Admin before role perms in the DB list it.
  if (user.role?.key === "admin") return true;
  const mods = user.role?.perms?.modules;
  if (!mods) return false;
  const list = mods[module];
  return Array.isArray(list) && list.includes(action);
}

export function isAdmin(user: SessionUser | null | undefined): boolean {
  return user?.role?.key === "admin";
}

export const NAV: { group: string; items: { href: string; label: string; module: ModuleKey }[] }[] = [
  {
    group: "Core",
    items: [
      { href: "/dashboard", label: "Dashboard", module: "dashboard" },
      { href: "/inventory", label: "Inventory", module: "inventory" },
      { href: "/stock", label: "Stock", module: "stock" },
      { href: "/sales", label: "Sales", module: "sales" },
      { href: "/purchases", label: "Purchase", module: "purchase" },
      { href: "/parties", label: "Parties", module: "parties" },
      { href: "/ledger", label: "Ledger", module: "ledger" },
      { href: "/cash-bank", label: "Cash & Bank", module: "cashbank" },
      { href: "/reports", label: "Reports", module: "reports" },
    ],
  },
  {
    group: "Business Mgmt",
    items: [
      { href: "/employees", label: "Employees", module: "employees" },
      { href: "/salesmen", label: "Salesmen", module: "salesmen" },
      { href: "/recovery", label: "Recovery", module: "recovery" },
      { href: "/cheques", label: "Cheques", module: "cheques" },
      { href: "/radar", label: "Radar", module: "radar" },
      { href: "/chat", label: "Chat", module: "chatbot" },
    ],
  },
];

export const NAV_BOTTOM: { href: string; label: string; module: ModuleKey }[] = [
  { href: "/settings", label: "Settings", module: "settings" },
  { href: "/settings?tab=audit", label: "Audit Log", module: "audit" },
];
