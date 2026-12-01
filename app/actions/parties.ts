'use server';

import { getStore } from "@/lib/store";
import type { PartyInput } from "@/lib/domain/documents";
import type { ActionResult, FollowUp, Party } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession, revalidateAll } from "./shared";

export async function savePartyAction(
  input: Omit<PartyInput, "type" | "price_level"> & {
    type: string;
    price_level?: string;
  },
): Promise<ActionResult<{ party: Party }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const types = ["customer", "dealer", "supplier", "both"] as const;
    const levels = ["retail", "wholesale", "dealer"] as const;
    const party = await getStore().saveParty(user, {
      ...input,
      type: (types as readonly string[]).includes(input.type)
        ? (input.type as PartyInput["type"])
        : "customer",
      price_level: (levels as readonly string[]).includes(input.price_level ?? "")
        ? (input.price_level as PartyInput["price_level"])
        : undefined,
    });
    revalidateAll();
    return { ok: true, party };
  } catch (err) {
    return actionError(err);
  }
}

export async function deactivatePartyAction(
  id: string,
): Promise<ActionResult<{ party: Party }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const party = await getStore().deactivateParty(user, id);
    revalidateAll();
    return { ok: true, party };
  } catch (err) {
    return actionError(err);
  }
}

export async function addFollowUpAction(input: {
  party_id: string;
  date: string;
  promise_date?: string | null;
  next_followup_date?: string | null;
  status: string;
  remarks: string;
}): Promise<ActionResult<{ followUp: FollowUp }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const allowed = ["pending", "promised", "partially_paid", "disputed", "paid"] as const;
    const followUp = await getStore().addFollowUp(user, {
      ...input,
      status: (allowed as readonly string[]).includes(input.status)
        ? (input.status as (typeof allowed)[number])
        : "pending",
    });
    revalidateAll();
    return { ok: true, followUp };
  } catch (err) {
    return actionError(err);
  }
}
