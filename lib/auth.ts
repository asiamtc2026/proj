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
import { connection } from "next/server";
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

// Short-lived in-process session cache (Supabase mode). Once a token
// resolves to a user, consecutive requests within the TTL get the same
// answer without touching the database. This keeps /login and /dashboard
// from bounce-looping when a database call fails transiently under load:
// their redirects depend on this answer, so it must be stable, not flappy.
// Trade-off: profile deactivation or a role change takes up to the TTL to
// apply on a warm instance (sign-out clears the entry immediately).
const SESSION_CACHE_TTL_MS = 15_000;
const sessionCache = new Map<string, { user: SessionUser; exp: number }>();
// Concurrent requests for the same token share one resolution, so a
// burst of renders cannot interleave retries against each other.
const sessionInFlight = new Map<string, Promise<SessionUser | null>>();

// Resolve the session against a 5s deadline: retryable auth/database
// failures (network, 5xx, pooler timeouts) are retried; only a confirmed
// invalid token or missing/inactive profile is signed out. Profile + role
// come in ONE embedded query with the user's OWN token (RLS allows
// authenticated reads), so sign-in never depends on the service key.
async function resolveSupabaseSession(token: string): Promise<SessionUser | null> {
  const sb = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      auth: { persistSession: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    },
  );
  type ProfileRow = {
    id: string; email: string; display_name: string; role_id: string;
    salesman_id: string | null; active: boolean; roles: Role | null;
  };
  let profile: ProfileRow | null = null;
  let resolved = false;
  const deadline = Date.now() + 5_000;
  for (let attempt = 0; ; attempt++) {
    const { data, error } = await sb.auth.getUser(token);
    if (!error && data.user) {
      const { data: row, error: qError } = await sb
        .from("profiles")
        .select("*, roles(*)")
        .eq("id", data.user.id)
        .maybeSingle();
      if (!qError) {
        profile = row as ProfileRow | null;
        resolved = true;
        break;
      }
    } else if (error) {
      const status = (error as { status?: number }).status;
      const retryable =
        error.name === "AuthRetryableFetchError" ||
        status === undefined ||
        status >= 500;
      if (!retryable) return null; // invalid/expired token
    }
    if (Date.now() >= deadline) break;
    await new Promise((res) =>
      setTimeout(res, Math.min(800, 100 * (attempt + 1)) + Math.random() * 200),
    );
  }
  if (!resolved || !profile || !profile.active || !profile.roles) {
    console.warn(
      "[auth] session unresolved:",
      !resolved ? "database unreachable after retries" : "profile missing/inactive",
    );
    return null;
  }
  const user: SessionUser = {
    id: profile.id,
    email: profile.email,
    display_name: profile.display_name,
    role: profile.roles,
    salesman_id: profile.salesman_id,
  };
  sessionCache.set(token, { user, exp: Date.now() + SESSION_CACHE_TTL_MS });
  return user;
}

export const getSession = cache(async function getSession(): Promise<SessionUser | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;

  if (isSupabaseConfigured()) {
    // Mark request-time rendering so the TTL clock below is legal under
    // cacheComponents prerendering.
    await connection();
    try {
    const cached = sessionCache.get(token);
    if (cached && cached.exp > Date.now()) return cached.user;
    const inFlight = sessionInFlight.get(token);
    if (inFlight) return inFlight;
    const resolution = resolveSupabaseSession(token).finally(() => {
      sessionInFlight.delete(token);
    });
    sessionInFlight.set(token, resolution);
    return resolution;
    } catch (err) {
      // Next control-flow errors (redirects, dynamic bailouts) must
      // propagate; only real auth/database failures read as signed out.
      const digest = (err as { digest?: unknown })?.digest;
      if (typeof digest === "string" && digest.startsWith("NEXT_")) throw err;
      return null;
    }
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
  if (!session) redirect("/api/session-expired");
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
  if (token) sessionCache.delete(token);
  if (token && !isSupabaseConfigured()) {
    const db = await readLocalDb();
    db.sessions = db.sessions.filter((s) => s.token !== token);
    await writeLocalDb(db);
  }
  (await cookies()).delete(SESSION_COOKIE);
}
