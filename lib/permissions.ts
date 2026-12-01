// Permission helpers shared by actions, store and UI.

import type { ActionKey, ModuleKey, SessionUser } from "./types";

/** True when the user's role allows `action` on `module`. Admin always can. */
export function can(
  user: SessionUser,
  module: ModuleKey,
  action: ActionKey,
): boolean {
  if (user.role.key === "admin") return true;
  const allowed = user.role.perms.modules[module] ?? [];
  return allowed.includes(action);
}

/** Throw a clear error when the user lacks the permission. */
export function assertCan(
  user: SessionUser,
  module: ModuleKey,
  action: ActionKey,
): void {
  if (!can(user, module, action)) {
    throw new Error(
      `Your role (${user.role.name}) does not have permission to ${action} in ${module}.`,
    );
  }
}

export function canSeeProfit(user: SessionUser): boolean {
  return user.role.key === "admin" || user.role.perms.see_profit;
}

export function canSeeCost(user: SessionUser): boolean {
  return user.role.key === "admin" || user.role.perms.see_cost;
}

export function canSeeSalary(user: SessionUser): boolean {
  return user.role.key === "admin" || user.role.perms.see_salary;
}

export function canSeeLedger(user: SessionUser): boolean {
  return user.role.key === "admin" || user.role.perms.see_ledger;
}

/** True when the user is a salesman-restricted Sales User. */
export function isSalesmanRestricted(user: SessionUser): boolean {
  return user.role.key === "sales" && user.salesman_id !== null;
}
