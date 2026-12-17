import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-xl px-4 py-24 text-center">
      <h1 className="text-2xl font-semibold">Seite nicht gefunden</h1>
      <p className="mt-2 text-muted">Diese Seite existiert nicht (mehr).</p>
      <Link href="/" className="btn-primary mt-6 inline-flex h-10 items-center rounded-lg px-4 text-sm font-semibold transition-transform">
        Zur Startseite
      </Link>
    </div>
  );
}
