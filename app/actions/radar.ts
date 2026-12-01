'use server';

import { getStore } from "@/lib/store";
import type { ActionResult, Alert } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function runRadarChecksAction(): Promise<
  ActionResult<{ created: number; resolved: number }>
> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const result = await getStore().runRadarChecks(user);
    revalidateAll();
    return { ok: true, ...result };
  } catch (err) {
    return actionError(err);
  }
}

export async function markAlertReadAction(
  alertId: string,
): Promise<ActionResult<{ alert: Alert }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const alert = await getStore().markAlertRead(user, alertId);
    revalidateAll();
    return { ok: true, alert };
  } catch (err) {
    return actionError(err);
  }
}

export async function snoozeAlertAction(
  alertId: string,
  until: string,
): Promise<ActionResult<{ alert: Alert }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const alert = await getStore().snoozeAlert(user, alertId, until);
    revalidateAll();
    return { ok: true, alert };
  } catch (err) {
    return actionError(err);
  }
}
