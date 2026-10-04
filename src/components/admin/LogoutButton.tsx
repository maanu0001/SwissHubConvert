"use client";
export function LogoutButton() {
  return (
    <button
      type="button"
      className="rounded-md px-3 py-1.5 text-sm text-muted hover:bg-surface-2 hover:text-fg"
      onClick={async () => {
        await fetch("/api/admin/logout", { method: "POST" });
        window.location.href = "/admin/login";
      }}
    >
      Abmelden
    </button>
  );
}
