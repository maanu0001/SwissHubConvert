import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentAdmin } from "@/lib/auth";
import { LoginForm } from "@/components/admin/LoginForm";
import { LogoMark } from "@/components/Logo";

export const metadata: Metadata = { title: "Admin-Anmeldung" };
export const dynamic = "force-dynamic";

export default async function LoginPage() {
  const u = await currentAdmin().catch(() => null);
  if (u) redirect(u.must_change_password ? "/admin/passwort" : "/admin");
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <div className="mb-6 flex items-center gap-3">
        <LogoMark className="h-9 w-9" />
        <h1 className="text-xl font-semibold">Admin-Bereich</h1>
      </div>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <LoginForm />
      </div>
    </div>
  );
}
