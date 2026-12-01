"use client";

import { useState } from "react";
import { fmtDate, fmtMoney } from "./format";

type Rec = Record<string, unknown>;
const s = (v: unknown) => String(v ?? "");
const n = (v: unknown) => Number(v ?? 0);

/** WhatsApp/SMS reminder text generator with copy button (Module 11). */
export default function ReminderBox({
  partyName,
  balance,
  invoices,
}: {
  partyName: string;
  balance: number;
  invoices: Rec[];
}) {
  const [copied, setCopied] = useState(false);
  const lines = invoices
    .filter((i) => n(i.pending ?? i.pending_amount) > 0)
    .map((i) => `• ${s(i.number)} (${fmtDate(s(i.date))}): Rs ${fmtMoney(n(i.pending ?? i.pending_amount))}`)
    .join("\n");
  const text =
    `Assalam-o-Alaikum ${partyName},\n` +
    `Aap ka Younis Melamine ke sath pending balance Rs ${fmtMoney(balance)} hai.` +
    (lines ? `\nDue invoices:\n${lines}` : "") +
    `\nMeherbani kar ke payment jald ada kar dein. Shukriya!\n— Younis Melamine`;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div>
      <div className="field">
        <label>Reminder message (WhatsApp / SMS)</label>
        <textarea rows={6} readOnly value={text} />
      </div>
      <button type="button" className="btn btn-small btn-primary" onClick={copy}>
        {copied ? "Copied ✓" : "Copy Message"}
      </button>
    </div>
  );
}
