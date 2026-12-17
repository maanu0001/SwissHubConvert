/**
 * Clip arrangement on one track, like a simple Audacity/NLE track: every clip is a range
 * [start, end] of a source file placed at `at` seconds on the output timeline. Clips never
 * overlap; empty space between clips becomes silence (audio) or black (video).
 */
export interface TClip {
  key: string;
  /** Key of the source file. */
  src: string;
  start: number;
  end: number;
  at: number;
}

export const MIN_CLIP = 0.1;
let seq = 0;
export const clipKey = () => `c${++seq}`;
export const clipLen = (c: TClip) => c.end - c.start;
export const clipEnd = (c: TClip) => c.at + clipLen(c);
export const timelineLength = (clips: TClip[]) => clips.reduce((m, c) => Math.max(m, clipEnd(c)), 0);
export const r3 = (n: number) => Math.round(n * 1000) / 1000;

/**
 * Sorts by position and pushes clips to the right where they would overlap. The moved clip wins
 * a tie, so dropping a clip onto another inserts it there and shifts the rest.
 */
export function settle(clips: TClip[], moved?: string): TClip[] {
  const sorted = [...clips].sort((a, b) => a.at - b.at || (a.key === moved ? -1 : b.key === moved ? 1 : 0));
  let edge = 0;
  return sorted.map((c) => {
    const at = r3(Math.max(0, c.at, edge));
    edge = at + clipLen(c);
    return at === c.at ? c : { ...c, at };
  });
}

/** The clip at timeline time t (clips are settled, so at most one). */
export const clipAt = (clips: TClip[], t: number) => clips.find((c) => t >= c.at && t < clipEnd(c));

export function splitAt(clips: TClip[], t: number): { clips: TClip[]; right?: string } {
  const c = clipAt(clips, t);
  if (!c) return { clips };
  const s = c.start + (t - c.at);
  if (s - c.start < MIN_CLIP || c.end - s < MIN_CLIP) return { clips };
  const right: TClip = { key: clipKey(), src: c.src, start: r3(s), end: c.end, at: r3(t) };
  return { clips: clips.flatMap((x) => (x.key === c.key ? [{ ...x, end: r3(s) }, right] : [x])), right: right.key };
}

/** Copy placed right after the original; later clips move to make room. */
export function duplicate(clips: TClip[], key: string): { clips: TClip[]; copy?: string } {
  const c = clips.find((x) => x.key === key);
  if (!c) return { clips };
  const copy: TClip = { ...c, key: clipKey(), at: clipEnd(c) };
  const shifted = clips.map((x) => (x.at >= clipEnd(c) - 1e-6 && x.key !== key ? { ...x, at: x.at + clipLen(c) } : x));
  return { clips: settle([...shifted, copy], copy.key), copy: copy.key };
}

/** Removes empty space: clips follow each other without gaps, starting at 0. */
export function closeGaps(clips: TClip[]): TClip[] {
  let at = 0;
  return [...clips].sort((a, b) => a.at - b.at).map((c) => {
    const n = { ...c, at: r3(at) };
    at += clipLen(c);
    return n;
  });
}

export const hasGaps = (clips: TClip[]) => {
  const s = [...clips].sort((a, b) => a.at - b.at);
  let edge = 0;
  for (const c of s) {
    if (c.at - edge > 0.01) return true;
    edge = clipEnd(c);
  }
  return false;
};

/** Job options for the arrangement. `index` maps a source key to its input index. */
export function clipsOption(clips: TClip[], index: (src: string) => number, duration: (src: string) => number) {
  return [...clips]
    .sort((a, b) => a.at - b.at)
    .map((c) => ({
      input: index(c.src),
      start: c.start > 0.01 ? r3(c.start) : undefined,
      end: c.end < duration(c.src) - 0.01 ? r3(c.end) : undefined,
      at: r3(c.at),
    }));
}

/** Restores an arrangement from job options (old edits without `at` are laid out back to back). */
export function fromOption(list: { input?: number; start?: number; end?: number; at?: number }[], srcOf: (input: number) => string | undefined, duration: (src: string) => number): TClip[] {
  let edge = 0;
  const out: TClip[] = [];
  list.forEach((o, i) => {
    const src = srcOf(o.input ?? i);
    if (!src) return;
    const d = duration(src);
    const start = Math.min(o.start ?? 0, Math.max(0, d - MIN_CLIP));
    const end = Math.min(d, o.end ?? d);
    if (end - start < MIN_CLIP / 2) return;
    const at = o.at ?? edge;
    out.push({ key: clipKey(), src, start, end, at });
    edge = at + (end - start);
  });
  return settle(out);
}
