import { NextResponse, type NextRequest } from "next/server";

// Exposes the current pathname to server components as the x-pathname
// request header (active nav highlighting on full page loads), and sends
// visitors who already hold a session cookie straight from /login to the
// dashboard. Cookie validity is verified server-side by the app layout;
// an invalid cookie is cleared via /api/session-expired, so this bounce
// cannot loop.
export function proxy(request: NextRequest) {
  if (
    request.nextUrl.pathname === "/login" &&
    request.cookies.get("ym_session")?.value
  ) {
    return NextResponse.redirect(new URL("/dashboard", request.url));
  }

  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-pathname", request.nextUrl.pathname);

  return NextResponse.next({
    request: {
      headers: requestHeaders,
    },
  });
}
