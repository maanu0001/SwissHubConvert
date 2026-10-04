import { getSettings } from "@/lib/settings";
import { toolAvailability } from "@/lib/jobs";
import { storageStatus } from "@/lib/storage";
import { jsonError } from "@/lib/errors";
import { noStore } from "@/lib/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Public runtime configuration for the converter UI (limits, retention, available tools). */
export async function GET(): Promise<Response> {
  try {
    const s = await getSettings();
    const st = await storageStatus();
    return noStore({
      maxUploadMb: s.maxUploadMb,
      maxVideoMinutes: s.maxVideoMinutes,
      fileRetentionHours: s.fileRetentionHours,
      linkDownloadsEnabled: s.linkDownloadsEnabled,
      maintenanceMessage: s.maintenanceMessage || null,
      busy: st.full,
      tools: await toolAvailability(),
    });
  } catch (e) {
    return jsonError(e);
  }
}
