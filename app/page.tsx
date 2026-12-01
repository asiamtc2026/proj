import { redirect } from "next/navigation";

// Data pages block on session + store reads by design; opt out of instant-nav validation.
export const instant = false;

export default function HomePage() {
  redirect("/dashboard");
}
