'use server';

import { getStore } from "@/lib/store";
import type { ActionResult, ChatAnswer } from "@/lib/types";
import { SIGNED_OUT, actionError, requireSession } from "./shared";

export async function askChatAction(
  question: string,
): Promise<ActionResult<{ answer: ChatAnswer }>> {
  const user = await requireSession();
  if (!user) return SIGNED_OUT;
  try {
    const answer = await getStore().askChat(user, question);
    return { ok: true, answer };
  } catch (err) {
    return actionError(err);
  }
}
