"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button, Notice } from "../ui";

/** Deletes all files on the server right now (after a confirmation). */
export function PurgeButton({ files }: { files: number }) {
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const router = useRouter();
  const run = async () => {
    if (!window.confirm(`Alle ${files} Dateien jetzt endgültig vom Server löschen? Laufende Aufträge werden abgebrochen.`)) return;
    setBusy(true);
    setMsg(null);
    try {
      const res = await fetch("/api/admin/purge", { method: "POST" });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? "Löschen fehlgeschlagen.");
      setMsg({ tone: "ok", text: `${body.deleted} Dateien gelöscht.` });
      router.refresh();
    } catch (e) {
      setMsg({ tone: "error", text: (e as Error).message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-2">
      <Button size="sm" variant="danger" disabled={busy || files === 0} onClick={run}>
        <Trash2 className="h-4 w-4" aria-hidden /> Alle Dateien jetzt löschen
      </Button>
      {msg && <Notice tone={msg.tone === "ok" ? "ok" : "error"}>{msg.text}</Notice>}
    </div>
  );
}
