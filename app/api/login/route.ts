import { NextResponse, type NextRequest } from "next/server";
import { signIn } from "@/lib/auth";

// Login API: POST { email, password } -> { ok: true } with the session
// cookie set, or { ok: false, error } with 401. A plain route handler
// (not a server action) so sign-in never depends on deployment-specific
// action IDs.
export async function POST(request: NextRequest) {
  let email = "";
  let password = "";
  try {
    const body = (await request.json()) as { email?: unknown; password?: unknown };
    email = typeof body.email === "string" ? body.email : "";
    password = typeof body.password === "string" ? body.password : "";
  } catch {
    return NextResponse.json(
      { ok: false, error: "Email and password are required." },
      { status: 400 },
    );
  }

  const result = await signIn(email, password);
  if (!result.ok) {
    return NextResponse.json(
      { ok: false, error: result.error ?? "Wrong email or password." },
      { status: 401 },
    );
  }
  return NextResponse.json({ ok: true });
}
