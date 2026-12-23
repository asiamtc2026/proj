import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { getStore } from "@/lib/store";
import ChatClient from "./ChatClient";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function ChatPage() {
  const session = await getSession();
  if (!session) redirect("/login");
  const history = await getStore().getChatHistory(session).catch(() => []);
  return (
    <div>
      <div className="page-head">
        <h1>Business Assistant</h1>
      </div>
      <ChatClient
        initial={history.map((m) => ({
          id: m.id,
          role: m.role === "user" ? ("user" as const) : ("bot" as const),
          text: m.text,
        }))}
      />
    </div>
  );
}
