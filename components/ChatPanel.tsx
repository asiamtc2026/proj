"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { askChatAction } from "@/app/actions/chat";
import type { ActionResult } from "./contract";

export interface ChatAnswer {
  text: string;
  table?: { headers: string[]; rows: (string | number)[][] };
  link?: { href: string; label: string };
}

export interface ChatMsg {
  role: "user" | "bot";
  text: string;
  table?: ChatAnswer["table"];
  link?: ChatAnswer["link"];
}

export const CHAT_SUGGESTIONS = [
  "Aaj ki total sale kitni hui?",
  "Which products are low in stock?",
  "Which customers have overdue payments?",
  "Supplier ko kitni payment deni hai?",
  "Cheques due this week",
  "Top selling products",
];

export function ChatMessages({ messages }: { messages: ChatMsg[] }) {
  return (
    <>
      {messages.map((m, i) => (
        <div key={i} className={m.role === "user" ? "msg user" : "msg bot"}>
          <div style={{ whiteSpace: "pre-wrap" }}>{m.text}</div>
          {m.table && (
            <div style={{ overflowX: "auto" }}>
              <table>
                <thead>
                  <tr>{m.table.headers.map((h, hi) => <th key={hi}>{h}</th>)}</tr>
                </thead>
                <tbody>
                  {m.table.rows.map((r, ri) => (
                    <tr key={ri}>{r.map((c, ci) => <td key={ci}>{String(c)}</td>)}</tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {m.link && (
            <div style={{ marginTop: 6 }}>
              <Link href={m.link.href}>{m.link.label} →</Link>
            </div>
          )}
        </div>
      ))}
    </>
  );
}

export function useChat(initial: ChatMsg[] = []) {
  const [messages, setMessages] = useState<ChatMsg[]>(initial);
  const [busy, setBusy] = useState(false);
  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    setMessages((m) => [...m, { role: "user", text: q }]);
    setBusy(true);
    try {
      const res = (await askChatAction(q)) as unknown as ActionResult & { answer?: ChatAnswer };
      if (res && res.ok === false) {
        setMessages((m) => [...m, { role: "bot", text: String(res.error ?? "Sorry, I could not answer that.") }]);
      } else {
        const ans = res?.answer;
        setMessages((m) => [
          ...m,
          {
            role: "bot",
            text: String(ans?.text ?? "I could not find that. Try asking about sales, stock, a party balance, cheques or overdue payments."),
            table: ans?.table,
            link: ans?.link,
          },
        ]);
      }
    } catch {
      setMessages((m) => [...m, { role: "bot", text: "Something went wrong. Please try again." }]);
    } finally {
      setBusy(false);
    }
  };
  return { messages, busy, ask };
}

export default function ChatPanel() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const { messages, busy, ask } = useChat([
    { role: "bot", text: "Assalam-o-Alaikum! Ask me about sales, stock, party balances, cheques or overdue payments — English or Roman Urdu." },
  ]);
  const inputRef = useRef<HTMLInputElement>(null);

  const send = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q) return;
    setInput("");
    await ask(q);
    inputRef.current?.focus();
  };

  return (
    <>
      <button type="button" className="chat-fab" onClick={() => setOpen((o) => !o)} aria-label="Open chat assistant" title="Chat assistant">
        💬
      </button>
      {open && (
        <div className="chat-panel" role="dialog" aria-label="Chat assistant">
          <div className="chat-head">
            Business Assistant
            <button type="button" className="btn btn-small" onClick={() => setOpen(false)}>Close</button>
          </div>
          <div className="chat-msgs">
            <ChatMessages messages={messages} />
            {busy && <div className="msg bot">Thinking…</div>}
          </div>
          <div className="suggestions">
            {CHAT_SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="suggestion" onClick={() => send(s)}>{s}</button>
            ))}
          </div>
          <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
            <input ref={inputRef} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask a question…" aria-label="Chat question" />
            <button type="submit" className="btn btn-primary" disabled={busy}>Send</button>
          </form>
        </div>
      )}
    </>
  );
}
