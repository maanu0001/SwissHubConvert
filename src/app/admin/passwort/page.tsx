import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentAdmin } from "@/lib/auth";
import { PasswordForm } from "@/components/admin/PasswordForm";

export const metadata: Metadata = { title: "Passwort ändern" };
export const dynamic = "force-dynamic";

export default async function PasswordPage() {
  const u = await currentAdmin();
  if (!u) redirect("/admin/login");
  return (
    <div className="mx-auto max-w-sm px-4 py-16">
      <h1 className="mb-6 text-xl font-semibold">Passwort ändern</h1>
      <div className="rounded-2xl border border-line bg-surface p-6">
        <PasswordForm forced={u.must_change_password} />
      </div>
    </div>
  );
}
