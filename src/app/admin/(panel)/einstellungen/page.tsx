import type { Metadata } from "next";
import { getSettings, SETTINGS_BOUNDS } from "@/lib/settings";
import { SettingsForm } from "@/components/admin/SettingsForm";

export const metadata: Metadata = { title: "Admin – Einstellungen" };
export const dynamic = "force-dynamic";

export default async function SettingsPage() {
  const s = await getSettings(true);
  return (
    <div className="space-y-5">
      <h1 className="text-xl font-semibold">Einstellungen</h1>
      <SettingsForm initial={s} bounds={SETTINGS_BOUNDS} />
    </div>
  );
}
