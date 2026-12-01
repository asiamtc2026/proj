'use server';

import { getStore } from "@/lib/store";
import type {
  ActionResult,
  OpeningBalancesInput,
  Role,
  Settings,
  UserProfile,
  Voucher,
} from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function updateSettingsAction(
  patch: Omit<Partial<Settings>, "credit_limit_mode"> & { credit_limit_mode?: string },
): Promise<ActionResult<{ settings: Settings }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const settings = await getStore().updateSettings(user, {
      ...patch,
      credit_limit_mode: patch.credit_limit_mode === "warn" ? "warn" : patch.credit_limit_mode === "block" ? "block" : undefined,
    });
    revalidateAll();
    return { ok: true, settings };
  } catch (err) {
    return actionError(err);
  }
}

export async function upsertRoleAction(input: {
  id: string;
  key?: string;
  name: string;
  perms: {
    modules: Record<string, string[]>;
    see_profit: boolean;
    see_cost: boolean;
    see_salary: boolean;
    see_ledger: boolean;
    rate_edit: boolean;
    max_discount_pct: number;
  };
}): Promise<ActionResult<{ role: Role }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const { MODULE_KEYS, ACTION_KEYS } = await import("@/lib/types");
    const modules = {} as Role["perms"]["modules"];
    for (const m of MODULE_KEYS) {
      const actions = input.perms.modules[m] ?? [];
      modules[m] = actions.filter((a) =>
        (ACTION_KEYS as string[]).includes(a),
      ) as Role["perms"]["modules"][typeof m];
    }
    const role = await getStore().upsertRole(user, {
      id: input.id,
      name: input.name,
      perms: { ...input.perms, modules },
    });
    revalidateAll();
    return { ok: true, role };
  } catch (err) {
    return actionError(err);
  }
}

export async function setUserRoleAction(
  userId: string,
  roleId: string,
  salesmanId?: string | null,
): Promise<ActionResult> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    await getStore().setUserRole(user, userId, roleId, salesmanId);
    revalidateAll();
    return { ok: true };
  } catch (err) {
    return actionError(err);
  }
}

export async function createUserAction(input: {
  email: string;
  display_name: string;
  role_id: string;
  salesman_id?: string | null;
  password?: string;
}): Promise<ActionResult<{ user: UserProfile }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const created = await getStore().createUser(user, input);
    revalidateAll();
    return { ok: true, user: created };
  } catch (err) {
    return actionError(err);
  }
}

export async function togglePeriodLockAction(
  yearOrInput: number | { year: number; month: number; locked: boolean },
  month?: number,
  locked?: boolean,
): Promise<ActionResult> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const args =
      typeof yearOrInput === "object"
        ? yearOrInput
        : { year: yearOrInput, month: month ?? 1, locked: locked ?? true };
    await getStore().togglePeriodLock(user, args.year, args.month, args.locked);
    revalidateAll();
    return { ok: true };
  } catch (err) {
    return actionError(err);
  }
}

export async function yearEndClosingAction(
  fyInput: string | number | { fy: string | number },
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const raw = typeof fyInput === "object" ? fyInput.fy : fyInput;
    const fy =
      typeof raw === "number" ? `${raw}-${String(raw + 1).slice(2)}` : raw;
    const voucher = await getStore().yearEndClosing(user, fy);
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}

export async function backupExportAction(): Promise<ActionResult<{ json: string }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const json = await getStore().backupExport(user);
    return { ok: true, json };
  } catch (err) {
    return actionError(err);
  }
}

export async function backupRestoreAction(json: string): Promise<ActionResult> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    await getStore().backupRestore(user, json);
    revalidateAll();
    return { ok: true };
  } catch (err) {
    return actionError(err);
  }
}

export async function openingBalancesAction(
  input: OpeningBalancesInput,
): Promise<ActionResult<{ voucher: Voucher }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const voucher = await getStore().openingBalances(user, input);
    revalidateAll();
    return { ok: true, voucher };
  } catch (err) {
    return actionError(err);
  }
}
