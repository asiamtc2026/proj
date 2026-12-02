"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

// Demo accounts (seeded by lib/seed.ts; password demo1234).
const DEMO_USERS = [
  { role: "Admin / Owner", email: "admin@demo.local" },
  { role: "Accountant", email: "accountant@demo.local" },
  { role: "Sales User", email: "sales@demo.local" },
  { role: "Store Keeper", email: "store@demo.local" },
  { role: "Recovery Officer", email: "recovery@demo.local" },
  { role: "Viewer", email: "viewer@demo.local" },
];

export default function LoginForm({ demo }: { demo: boolean }) {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ email: email.trim(), password }),
      });
      const data = (await res.json().catch(() => null)) as
        | { ok?: boolean; error?: string }
        | null;
      if (!res.ok || !data?.ok) {
        setError(data?.error ?? "Login failed. Check email and password.");
        setBusy(false);
        return;
      }
      router.push("/dashboard");
      router.refresh();
    } catch {
      setError("Login failed. Please check your connection and try again.");
      setBusy(false);
    }
  }

  return (
    <div className="login-card">
      <div className="login-brand">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img className="login-logo" src="/logo-full.png" alt="Younis Melamine Trading Company" />
        <div className="note">Trading Management Software — sign in to continue</div>
      </div>
      {demo && <div className="warning-box">Demo mode — local data. Use a demo account below (password: demo1234).</div>}
      {error && <div className="error">{error}</div>}
      <form onSubmit={submit}>
        <div className="field">
          <label htmlFor="email">Email</label>
          <input id="email" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" placeholder="you@company.com" />
        </div>
        <div className="field">
          <label htmlFor="password">Password</label>
          <input id="password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="Password" />
        </div>
        <button type="submit" className="btn btn-primary" style={{ width: "100%", justifyContent: "center" }} disabled={busy}>
          {busy ? "Signing in…" : "Sign In"}
        </button>
      </form>
      {demo && (
        <div className="demo-users">
          <h3>Demo accounts (tap to fill)</h3>
          <table>
            <tbody>
              {DEMO_USERS.map((u) => (
                <tr key={u.email}>
                  <td>{u.role}</td>
                  <td>
                    <button
                      type="button"
                      className="btn btn-small btn-ghost"
                      onClick={() => { setEmail(u.email); setPassword("demo1234"); }}
                    >
                      {u.email}
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
