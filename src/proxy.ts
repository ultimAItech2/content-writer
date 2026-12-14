import { NextResponse, type NextRequest } from "next/server";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/session";

/** Paths reachable without logging in: the login page, the PWA shell, and Android app verification. */
const PUBLIC = [/^\/login$/, /^\/manifest\.webmanifest$/, /^\/sw\.js$/, /^\/offline\.html$/, /^\/icons\//, /^\/\.well-known\//];

export async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  if (PUBLIC.some((re) => re.test(pathname))) return NextResponse.next();

  if (!process.env.ADMIN_USER || !process.env.ADMIN_PASSWORD) {
    if (process.env.NODE_ENV === "production") {
      return new NextResponse("Set ADMIN_USER and ADMIN_PASSWORD to use the dashboard.", { status: 500 });
    }
    return NextResponse.next(); // local development without a password
  }

  if (await verifySessionToken(req.cookies.get(SESSION_COOKIE)?.value)) return NextResponse.next();

  const login = new URL("/login", req.url);
  login.searchParams.set("next", pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
