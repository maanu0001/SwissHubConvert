"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { fetchJobs, type PublicJob } from "@/lib/client";

export interface JobRef {
  id: string;
  token: string;
}

const TERMINAL = new Set(["succeeded", "failed", "canceled", "missing"]);

/**
 * Tracks job states by polling the batch status endpoint (real states from the queue).
 * Link downloads hand over to a child conversion job; `resolve()` follows that chain.
 */
export function useJobs() {
  const [states, setStates] = useState<Record<string, PublicJob>>({});
  const refs = useRef<Map<string, JobRef>>(new Map());
  const [, force] = useState(0);

  const track = useCallback((ref: JobRef) => {
    refs.current.set(ref.id, ref);
    force((n) => n + 1);
  }, []);

  useEffect(() => {
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      const active = [...refs.current.values()].filter((r) => !states[r.id] || !TERMINAL.has(states[r.id].status));
      if (active.length) {
        try {
          const { jobs } = await fetchJobs(active.slice(0, 100));
          if (stopped) return;
          setStates((prev) => {
            const next = { ...prev };
            for (const j of jobs) next[j.id] = j;
            return next;
          });
          for (const j of jobs) {
            const child = j.resultInfo?.childJobId as string | undefined;
            const parent = refs.current.get(j.id);
            if (child && parent && !refs.current.has(child)) refs.current.set(child, { id: child, token: parent.token });
          }
        } catch {
          /* transient network error: try again */
        }
      }
      if (!stopped) timer = setTimeout(tick, active.length ? 1000 : 2500);
    };
    timer = setTimeout(tick, 300);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [states]);

  /** Follows link-download → conversion hand-over and returns the job whose state matters. */
  const resolve = useCallback(
    (id: string | undefined): { ref: JobRef; state: PublicJob | null } | null => {
      let cur = id;
      for (let i = 0; cur && i < 3; i++) {
        const st = states[cur];
        const child = st?.resultInfo?.childJobId as string | undefined;
        if (st?.status === "succeeded" && child) {
          cur = child;
          continue;
        }
        const ref = refs.current.get(cur);
        return ref ? { ref, state: st ?? null } : null;
      }
      return null;
    },
    [states],
  );

  /** Fetches these jobs once more (e.g. after a ZIP download marked them as downloaded). */
  const refresh = useCallback(async (list: JobRef[]) => {
    if (!list.length) return;
    try {
      const { jobs } = await fetchJobs(list.slice(0, 100));
      setStates((prev) => {
        const next = { ...prev };
        for (const j of jobs) next[j.id] = j;
        return next;
      });
    } catch {
      /* ignore */
    }
  }, []);

  return { states, track, resolve, refresh };
}
