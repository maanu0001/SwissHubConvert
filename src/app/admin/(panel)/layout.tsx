import Link from "next/link";
import { redirect } from "next/navigation";
import { currentAdmin } from "@/lib/auth";
import { LogoutButton } from "@/components/admin/LogoutButton";

export const dynamic = "force-dynamic";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const u = await currentAdmin();
  if (!u) redirect("/admin/login");
  if (u.must_change_password) redirect("/admin/passwort");
  return (
    <div className="mx-auto max-w-7xl px-4 pb-16 pt-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center gap-2 border-b border-line pb-3">
        <span className="mr-3 text-sm font-semibold">Admin</span>
        <nav aria-label="Admin" className="flex flex-wrap gap-1 text-sm">
          <Link href="/admin" className="rounded-md px-3 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">Übersicht</Link>
          <Link href="/admin/verlauf" className="rounded-md px-3 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">Verlauf</Link>
          <Link href="/admin/einstellungen" className="rounded-md px-3 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">Einstellungen</Link>
          <Link href="/admin/passwort" className="rounded-md px-3 py-1.5 text-muted hover:bg-surface-2 hover:text-fg">Passwort</Link>
        </nav>
        <span className="ml-auto text-sm text-muted">{u.username}</span>
        <LogoutButton />
      </div>
      {children}
    </div>
  );
}
