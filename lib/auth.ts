// Session handling (ARCHITECTURE.md §1).
//
// Supabase mode: the cookie holds the Supabase access token; it is verified
// with Supabase Auth per request and the profile row gives role + salesman.
// Demo mode: the cookie holds a random token stored in data/db.json, issued
// after checking a seeded demo user (scrypt hash). Demo users:
// admin@ / accountant@ / sales@ / store@ / recovery@ / viewer@demo.local,
// password demo1234 (local demo only, clearly fake).

import { cookies } from "next/headers";
import { cache } from "react";
import { createClient } from "@supabase/supabase-js";
import { randomUUID, scryptSync, timingSafeEqual } from "crypto";
import { redirect } from "next/navigation";
import type { Role, SessionUser } from "./types";
import { isSupabaseConfigured, readLocalDb, writeLocalDb } from "./store";

export const SESSION_COOKIE = "ym_session";

export function hashPassword(password: string, salt: string): string {
  return scryptSync(password, salt, 64).toString("hex");
}

function passwordsEqual(a: string, b: string): boolean {
  const ba = Buffer.from(a, "hex");
  const bb = Buffer.from(b, "hex");
  if (ba.length !== bb.length) return false;
  return timingSafeEqual(ba, bb);
}

async function setSessionCookie(token: string): Promise<void> {
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    path: "/",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 7,
    secure: process.env.NODE_ENV === "production",
  });
}

function toSessionUser(
  profile: { id: string; email: string; display_name: string; role_id: string; salesman_id: string | null },
  roles: Role[],
): SessionUser | null {
  const role = roles.find((r) => r.id === profile.role_id);
  if (!role) return null;
  return {
    id: profile.id,
    email: profile.email,
    display_name: profile.display_name,
    role,
    salesman_id: profile.salesman_id,
  };
}

/** Current session user, memoized per request. Null when signed out. */
export const getSession = cache(async function getSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;

  if (isSupabaseConfigured()) {
    const sb = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    const { data, error } = await sb.auth.getUser(token);
    if (error || !data.user) return null;
    const admin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } },
    );
    const { data: profile } = await admin
      .from("profiles")
      .select("*")
      .eq("id", data.user.id)
      .maybeSingle();
    if (!profile || !(profile as { active: boolean }).active) return null;
    const { data: roles } = await admin.from("roles").select("*");
    return toSessionUser(
      profile as { id: string; email: string; display_name: string; role_id: string; salesman_id: string | null },
      (roles ?? []) as Role[],
    );
  }

  const db = await readLocalDb();
  const session = db.sessions.find((s) => s.token === token);
  if (!session) return null;
  const demoUser = db.demo_users.find((u) => u.id === session.user_id && u.active);
  if (!demoUser) return null;
  return toSessionUser(demoUser, db.roles);
});

/** Redirect to /login when there is no session. Use at the top of pages. */
export async function requireUser(): Promise<SessionUser> {
  const session = await getSession();
  if (!session) redirect("/login");
  return session;
}

export async function signIn(
  email: string,
  password: string,
): Promise<{ ok: boolean; error?: string }> {
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !password)
    return { ok: false, error: "Email and password are required." };

  if (isSupabaseConfigured()) {
    const sb = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      { auth: { persistSession: false } },
    );
    const { data, error } = await sb.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error || !data.session)
      return { ok: false, error: "Wrong email or password." };
    await setSessionCookie(data.session.access_token);
    return { ok: true };
  }

  const db = await readLocalDb();
  const demoUser = db.demo_users.find((u) => u.email === cleanEmail && u.active);
  if (!demoUser) return { ok: false, error: "Wrong email or password." };
  const hash = hashPassword(password, demoUser.salt);
  if (!passwordsEqual(hash, demoUser.password_hash))
    return { ok: false, error: "Wrong email or password." };
  const token = randomUUID();
  db.sessions.push({ token, user_id: demoUser.id, created_at: new Date().toISOString() });
  await writeLocalDb(db);
  await setSessionCookie(token);
  return { ok: true };
}

export async function signOut(): Promise<void> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (token && !isSupabaseConfigured()) {
    const db = await readLocalDb();
    db.sessions = db.sessions.filter((s) => s.token !== token);
    await writeLocalDb(db);
  }
  (await cookies()).delete(SESSION_COOKIE);
}
