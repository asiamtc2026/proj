import { redirect } from "next/navigation";
import { getSession } from "@/lib/auth";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

// Send visitors straight to the right place in one hop: signed-in users to
// the dashboard, everyone else to login (avoids a slow double redirect
// through /dashboard on first load).
export default async function HomePage() {
  let session = null;
  try {
    session = await getSession();
  } catch {
    session = null;
  }
  redirect(session ? "/dashboard" : "/login");
}
