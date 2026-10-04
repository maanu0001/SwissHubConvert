"use client";
import { useState } from "react";
import { Button, Field, Notice, inputClass } from "../ui";

export function LoginForm() {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ username, password }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body?.error?.message ?? "Anmeldung fehlgeschlagen.");
      window.location.href = body.mustChangePassword ? "/admin/passwort" : "/admin";
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label="Benutzername" htmlFor="u">
        <input id="u" autoComplete="username" className={inputClass} value={username} onChange={(e) => setUsername(e.target.value)} required />
      </Field>
      <Field label="Passwort" htmlFor="p">
        <input id="p" type="password" autoComplete="current-password" className={inputClass} value={password} onChange={(e) => setPassword(e.target.value)} required />
      </Field>
      {error && <Notice tone="error">{error}</Notice>}
      <Button type="submit" variant="primary" disabled={busy} className="w-full">
        Anmelden
      </Button>
    </form>
  );
}
