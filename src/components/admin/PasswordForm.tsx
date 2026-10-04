"use client";
import { useState } from "react";
import { Button, Field, Notice, inputClass } from "../ui";

export function PasswordForm({ forced }: { forced: boolean }) {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [repeat, setRepeat] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next !== repeat) return setError("Die neuen Passwörter stimmen nicht überein.");
    setBusy(true);
    try {
      const res = await fetch("/api/admin/password", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ current, next }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? "Änderung fehlgeschlagen.");
      window.location.href = "/admin";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      {forced && <Notice tone="warn">Bitte ändern Sie das initiale Passwort, bevor Sie fortfahren.</Notice>}
      <Field label="Aktuelles Passwort" htmlFor="c">
        <input id="c" type="password" autoComplete="current-password" className={inputClass} value={current} onChange={(e) => setCurrent(e.target.value)} required />
      </Field>
      <Field label="Neues Passwort" htmlFor="n" hint="Mindestens 12 Zeichen. Ein Passwortmanager wird empfohlen.">
        <input id="n" type="password" autoComplete="new-password" minLength={12} className={inputClass} value={next} onChange={(e) => setNext(e.target.value)} required />
      </Field>
      <Field label="Neues Passwort wiederholen" htmlFor="r">
        <input id="r" type="password" autoComplete="new-password" minLength={12} className={inputClass} value={repeat} onChange={(e) => setRepeat(e.target.value)} required />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="primary" disabled={busy} className="w-full">
        Passwort ändern
      </Button>
    </form>
  );
}
