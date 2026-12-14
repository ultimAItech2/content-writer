import type { Metadata, Viewport } from "next";
import Link from "next/link";
import { cookies } from "next/headers";
import { RegisterServiceWorker } from "@/components/RegisterServiceWorker";
import { SESSION_COOKIE } from "@/lib/session";
import { logoutAction } from "./login/actions";
import "./globals.css";

export const metadata: Metadata = {
  title: "Content Hub",
  icons: { icon: "/icons/icon-192.png", apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#1c2230",
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const signedIn = (await cookies()).has(SESSION_COOKIE);
  return (
    <html lang="en">
      <body>
        <header className="topbar">
          <Link href="/" className="brand">
            Content Hub
          </Link>
          {signedIn && (
            <nav>
              <Link href="/review">Review</Link>
              <Link href="/">Sites</Link>
              <Link href="/sites/new">Add site</Link>
              <form action={logoutAction}>
                <button type="submit" className="link light">
                  Sign out
                </button>
              </form>
            </nav>
          )}
        </header>
        <main>{children}</main>
        <RegisterServiceWorker />
      </body>
    </html>
  );
}
