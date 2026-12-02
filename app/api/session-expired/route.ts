import { NextResponse, type NextRequest } from "next/server";

// Clears a session cookie that no longer resolves to a signed-in user,
// then sends the visitor to the login form. Routing the app layout's
// signed-out redirect through here keeps /login <-> /dashboard from
// bouncing forever on a stale cookie.
export function GET(request: NextRequest) {
  const res = NextResponse.redirect(new URL("/login", request.url));
  res.cookies.delete("ym_session");
  return res;
}
