"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";
import { SESSION_COOKIE, createSessionToken, safeNext, timingSafeEqual } from "@/lib/session";

export async function loginAction(fd: FormData) {
  const user = String(fd.get("user") ?? "");
  const pass = String(fd.get("password") ?? "");
  const next = safeNext(String(fd.get("next") ?? "/"));

  const ok =
    !!process.env.ADMIN_USER &&
    !!process.env.ADMIN_PASSWORD &&
    timingSafeEqual(user, process.env.ADMIN_USER) &&
    timingSafeEqual(pass, process.env.ADMIN_PASSWORD);
  if (!ok) {
    await new Promise((r) => setTimeout(r, 1000)); // slow down guessing
    redirect(`/login?error=1&next=${encodeURIComponent(next)}`);
  }

  const { token, expires } = await createSessionToken();
  const proto = (await headers()).get("x-forwarded-proto");
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    secure: proto === "https",
    path: "/",
    expires,
  });
  redirect(next);
}

export async function logoutAction() {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}
