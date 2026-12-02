"use client";

import { useEffect, useRef, useState } from "react";
import { CHAT_SUGGESTIONS, ChatMessages, useChat, type ChatMsg } from "@/components/ChatPanel";

export default function ChatClient({ initial }: { initial: ChatMsg[] }) {
  const { messages, busy, ask } = useChat(
    initial.length
      ? initial
      : [{ role: "bot", text: "Assalam-o-Alaikum! Ask me about sales, stock, party balances, cheques, overdue payments or profit — English or Roman Urdu. I only read data; I never change records." }],
  );
  const [input, setInput] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages, busy]);

  const send = async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q) return;
    setInput("");
    await ask(q);
  };

  return (
    <div className="card" style={{ display: "flex", flexDirection: "column", minHeight: "60vh" }}>
      <div className="chat-msgs" style={{ flex: 1, maxHeight: "55vh" }}>
        <ChatMessages messages={messages} />
        {busy && <div className="msg bot">Thinking…</div>}
        <div ref={bottomRef} />
      </div>
      <div className="suggestions" style={{ paddingTop: 10 }}>
        {CHAT_SUGGESTIONS.map((s) => (
          <button key={s} type="button" className="suggestion" onClick={() => send(s)}>{s}</button>
        ))}
        <button type="button" className="suggestion" onClick={() => send("Help — what can you answer?")}>Help</button>
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); send(); }}>
        <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask a question… e.g. Dinner Set ka stock kitna hai?" aria-label="Chat question" />
        <button type="submit" className="btn btn-primary" disabled={busy}>Send</button>
      </form>
      <p className="note">Answers respect your role permissions — profit and salary answers are only given to authorized roles. Every question is logged for Admin review.</p>
    </div>
  );
}
