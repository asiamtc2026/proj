import { isSupabaseConfigured } from "@/lib/store";
import LoginForm from "./LoginForm";

// Static page: no session read, no dynamic hole — the form paints
// instantly on every load. Signed-in visitors are bounced to /dashboard
// by the proxy (cookie presence), so no server redirect is needed here.
export default function LoginPage() {
  const demo = !isSupabaseConfigured();
  return (
    <div className="login-wrap">
      <LoginForm demo={demo} />
    </div>
  );
}
