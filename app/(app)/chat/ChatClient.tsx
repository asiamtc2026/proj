"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { CHAT_SUGGESTIONS, type ChatAnswer, type ChatMsg } from "@/components/ChatPanel";
import { ConfirmDialog } from "@/components/Modal";
import { toast } from "@/components/Toast";
import { askChatAction } from "@/app/actions/chat";
import { deleteChatMessageAction, editChatMessageAction } from "@/app/actions/editdelete";
import { errText, type ActionResult } from "@/components/contract";

// Own (user) messages carry an id when the server provides one (history rows /
// ask response); Edit/Delete only render for those. Bot answers are not editable.
type Msg = ChatMsg & { id?: string };

export default function ChatClient({ initial }: { initial: Msg[] }) {
  const [messages, setMessages] = useState<Msg[]>(
    initial.length
      ? initial
      : [{ role: "bot", text: "Assalam-o-Alaikum! Ask me about sales, stock, party balances, cheques, overdue payments or profit — English or Roman Urdu. I only read data; I never change records." }],
  );
  const [busy, setBusy] = useState(false);
  const [mutating, setMutating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [editIdx, setEditIdx] = useState<number | null>(null);
  const [editText, setEditText] = useState("");
  const [delIdx, setDelIdx] = useState<number | null>(null);
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const ask = async (question: string) => {
    const q = question.trim();
    if (!q || busy || mutating) return;
    setError(null);
    setMessages((m) => [...m, { role: "user", text: q }]);
    setBusy(true);
    try {
      const res = (await askChatAction(q)) as unknown as ActionResult & {
        answer?: ChatAnswer;
        user_message_id?: string;
        message_id?: string;
        id?: string;
      };
      if (res && res.ok === false) {
        setMessages((m) => [...m, { role: "bot", text: String(res.error ?? "Sorry, I could not answer that.") }]);
      } else {
        const userMsgId = res?.user_message_id ?? res?.message_id ?? res?.id;
        if (userMsgId) {
          setMessages((m) => {
            const next = [...m];
            for (let i = next.length - 1; i >= 0; i--) {
              if (next[i].role === "user" && !next[i].id) { next[i] = { ...next[i], id: userMsgId }; break; }
            }
            return next;
          });
        }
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

  const send = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q) return;
    setInput("");
    await ask(q);
  };

  const saveEdit = async () => {
    if (editIdx === null || mutating) return;
    const msg = messages[editIdx];
    const text = editText.trim();
    if (!msg?.id || !text) return;
    setMutating(true); setError(null);
    const res = (await editChatMessageAction(msg.id, text)) as unknown as ActionResult;
    setMutating(false);
    if (res.ok) {
      setMessages((m) => m.map((x, i) => (i === editIdx ? { ...x, text } : x)));
      setEditIdx(null);
      toast("Message updated.");
    } else setError(errText(res, "Could not edit the message."));
  };

  const confirmDelete = async () => {
    if (delIdx === null || mutating) return;
    const msg = messages[delIdx];
    if (!msg?.id) { setDelIdx(null); return; }
    setMutating(true); setError(null);
    const res = (await deleteChatMessageAction(msg.id)) as unknown as ActionResult;
    setMutating(false);
    if (res.ok) {
      setMessages((m) => m.filter((_, i) => i !== delIdx));
      setDelIdx(null);
      toast("Message deleted.");
    } else {
      setDelIdx(null);
      setError(errText(res, "Could not delete the message."));
    }
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", minHeight: "60vh" }}>
      {error && <div className="error">{error}</div>}
      <div className="chat-msgs" style={{ flex: 1, maxHeight: "55vh" }}>
        {messages.map((m, i) => (
          <div key={m.id ?? i} className={m.role === "user" ? "msg user" : "msg bot"}>
            {editIdx === i ? (
              <div>
                <textarea
                  className="inp" rows={3} value={editText} autoFocus aria-label="Edit message"
                  onChange={(e) => setEditText(e.target.value)}
                />
                <div className="row-actions" style={{ marginTop: 6 }}>
                  <button type="button" className="btn btn-small btn-primary" disabled={mutating || !editText.trim()} onClick={saveEdit}>
                    {mutating ? "Saving…" : "Save"}
                  </button>
                  <button type="button" className="btn btn-small" disabled={mutating} onClick={() => setEditIdx(null)}>Cancel</button>
                </div>
              </div>
            ) : (
              <>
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
                {m.role === "user" && m.id && (
                  <div className="row-actions" style={{ marginTop: 6 }}>
                    <button
                      type="button" className="btn btn-small" disabled={busy || mutating}
                      onClick={() => { setEditIdx(i); setEditText(m.text); setError(null); }}
                    >
                      Edit
                    </button>
                    <button
                      type="button" className="btn btn-small btn-danger" disabled={busy || mutating}
                      onClick={() => setDelIdx(i)}
                    >
                      Delete
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        ))}
        {busy && <div className="msg bot">Thinking…</div>}
        <div ref={bottomRef} />
      </div>
      <div className="suggestions" style={{ paddingTop: 10 }}>
        {CHAT_SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="suggestion" disabled={busy || mutating} onClick={() => send(s)}>{s}</button>
        ))}
        <button type="button" className="suggestion" disabled={busy || mutating} onClick={() => send("Help — what can you answer?")}>Help</button>
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask a question… e.g. Dinner Set ka stock kitna hai?" aria-label="Chat question" />
        <button type="submit" className="btn btn-primary" disabled={busy || mutating}>Send</button>
      </form>
      <p className="note">Answers respect your role permissions — profit and salary answers are only given to authorized roles. Every question is logged for Admin review.</p>
      <ConfirmDialog
        open={delIdx !== null}
        title="Delete Message"
        message="Delete your message from the chat history?"
        confirmLabel="Delete"
        busy={mutating}
        onCancel={() => setDelIdx(null)}
        onConfirm={confirmDelete}
      />
    </div>
  );
}
