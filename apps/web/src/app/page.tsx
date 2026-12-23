import { headers, cookies } from "next/headers";
import { redirect } from "next/navigation";
import { checkAuth } from "@/lib/auth";
import { getSetting } from "kxta-core";
import HomePageClient from "./home-client";
import { ensureDbInitialized } from "@/lib/db-init";

export const dynamic = "force-dynamic";

export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ setup?: string }>;
}) {
  ensureDbInitialized();

  const sp = await searchParams;
  const loginUrl = sp?.setup === "profile" ? "/login?setup=profile" : "/login";

  // If no master password is configured yet, send to /login for setup.
  let passwordHash: string | null = null;
  try {
    passwordHash = getSetting("auth_password_hash");
  } catch {
    // Settings table not ready: redirect to login which will handle setup.
    redirect(loginUrl);
  }

  if (!passwordHash) {
    redirect(loginUrl);
  }

  // Password is configured: now enforce authentication.
  const reqHeaders = await headers();
  const reqCookies = await cookies();
  
  const req = {
    headers: reqHeaders,
    cookies: reqCookies
  };

  if (!checkAuth(req)) {
    redirect(loginUrl);
  }

  return <HomePageClient />;
}
