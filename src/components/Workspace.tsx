"use client";
/**
 * Workspace: the files you uploaded stay with you while you switch between tools. The list lives
 * in the root layout (client navigation keeps it), so every tool page works on the same uploads
 * without uploading again. Nothing is persisted in the browser beyond this tab.
 */
import { createContext, useContext, useMemo, useRef, useState } from "react";
import type { FormatId } from "@/lib/capabilities";
import type { JobOptions } from "@/lib/options";
import type { JobRef } from "./useJobs";

export interface Item {
  key: string;
  file: File;
  upload: { state: "queued" | "uploading" | "done" | "error" | "canceled"; loaded: number; total: number; error?: string };
  ref?: JobRef;
  format?: FormatId;
  note?: string | null;
  sheets?: string[];
  /** Slug of the tool the per-tool fields below belong to. */
  tool?: string;
  target?: FormatId | "";
  job?: JobRef;
  error?: string;
  /** The current tool cannot use this file (it stays in the workspace for other tools). */
  unsupported?: boolean;
  /** Per-file edits from the editor (crop, trim, cuts …); kept across tools. */
  edits?: JobOptions;
}

interface WorkspaceValue {
  items: Item[];
  setItems: React.Dispatch<React.SetStateAction<Item[]>>;
  aborts: React.RefObject<Map<string, () => void>>;
  /** Set right before switching tools, so the next tool page scrolls to the files. */
  switching: React.RefObject<boolean>;
}

const Ctx = createContext<WorkspaceValue | null>(null);

export function WorkspaceProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Item[]>([]);
  const aborts = useRef(new Map<string, () => void>());
  const switching = useRef(false);
  const value = useMemo(() => ({ items, setItems, aborts, switching }), [items]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useWorkspace(): WorkspaceValue {
  const v = useContext(Ctx);
  if (!v) throw new Error("WorkspaceProvider fehlt");
  return v;
}
