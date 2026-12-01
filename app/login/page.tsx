import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";
import { isSupabaseConfigured } from "@/lib/store";
import LoginForm from "./LoginForm";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default async function LoginPage() {
  let session = null;
  try {
    session = await getSession();
  } catch {
    session = null;
  }
  if (session) redirect("/dashboard");
  const demo = !isSupabaseConfigured();
  return (
    <div className="login-wrap">
      <LoginForm demo={demo} />
    </div>
  );
}
