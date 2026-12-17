"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { clipAt, type TClip } from "./timeline";

/**
 * Plays a clip arrangement: a clock runs over the output timeline; inside a clip the media
 * element of its source plays the matching source position, in gaps everything is silent.
 * Volume and fades (over the whole result) are previewed through WebAudio.
 */
export function useTimelinePlayer(opts: { clips: TClip[]; total: number; media: (src: string) => HTMLMediaElement | null | undefined; gainDb?: number; fadeIn?: number; fadeOut?: number; loop?: boolean }) {
  const o = useRef(opts);
  o.current = opts;
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [activeSrc, setActiveSrc] = useState<string | null>(null);
  const clock = useRef({ startedAt: 0 });
  const timeRef = useRef(0);
  const current = useRef<HTMLMediaElement | null>(null);
  const raf = useRef(0);
  const graph = useRef<{ ctx: AudioContext; gain: GainNode; nodes: WeakSet<HTMLMediaElement> } | null>(null);

  const connect = useCallback((el: HTMLMediaElement) => {
    try {
      if (!graph.current) {
        const Ctx = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
        const ctx = new Ctx();
        const gain = ctx.createGain();
        gain.connect(ctx.destination);
        graph.current = { ctx, gain, nodes: new WeakSet() };
      }
      const g = graph.current;
      if (!g.nodes.has(el)) {
        g.ctx.createMediaElementSource(el).connect(g.gain);
        g.nodes.add(el);
      }
    } catch {
      /* no WebAudio: element volume only */
    }
  }, []);

  const gainAt = (t: number) => {
    const { gainDb = 0, fadeIn = 0, fadeOut = 0, total } = o.current;
    let g = Math.pow(10, gainDb / 20);
    if (fadeIn > 0 && t < fadeIn) g *= Math.max(0, t / fadeIn);
    if (fadeOut > 0 && total - t < fadeOut) g *= Math.max(0, (total - t) / fadeOut);
    return g;
  };

  const show = useCallback((t: number) => {
    // paused: show the frame / position under the playhead
    const c = clipAt(o.current.clips, t);
    setActiveSrc(c?.src ?? null);
    if (!c) return;
    const el = o.current.media(c.src);
    if (el && !Number.isNaN(el.duration || 0)) el.currentTime = c.start + (t - c.at);
  }, []);

  const stopAll = () => {
    current.current?.pause();
    current.current = null;
  };

  const tick = useCallback(() => {
    const { clips, total, media, loop } = o.current;
    const now = performance.now();
    let t = (now - clock.current.startedAt) / 1000;
    const c = clipAt(clips, t);
    const el = c ? media(c.src) : null;
    if (c && el) {
      const want = c.start + (t - c.at);
      if (current.current !== el) {
        current.current?.pause();
        current.current = el;
        connect(el);
        el.currentTime = want;
        el.play().catch(() => {});
      } else if (el.paused) {
        el.currentTime = want;
        el.play().catch(() => {});
      } else if (!el.seeking) {
        // follow the media clock (smooth audio); jump only when far off
        const pos = c.at + (el.currentTime - c.start);
        if (Math.abs(pos - t) > 0.25) el.currentTime = want;
        else {
          t = pos;
          clock.current.startedAt = now - t * 1000;
        }
      }
      const g = gainAt(t);
      if (graph.current) graph.current.gain.gain.value = g;
      else el.volume = Math.min(1, Math.max(0, g));
    } else stopAll();
    setActiveSrc(c?.src ?? null);
    if (t >= total) {
      if (loop && total > 0) {
        clock.current.startedAt = now;
        stopAll();
      } else {
        stopAll();
        timeRef.current = total;
        setTime(total);
        setPlaying(false);
        return;
      }
    }
    timeRef.current = t;
    setTime(t);
    raf.current = requestAnimationFrame(tick);
  }, [connect]);

  const play = useCallback(
    async (from?: number) => {
      const { total } = o.current;
      if (total <= 0) return;
      let t = from ?? timeRef.current;
      if (t >= total - 0.05) t = 0;
      // set up WebAudio inside the click (browsers only allow starting audio from a gesture)
      for (const c of o.current.clips) {
        const el = o.current.media(c.src);
        if (el) connect(el);
      }
      await graph.current?.ctx.resume().catch(() => {});
      clock.current.startedAt = performance.now() - t * 1000;
      stopAll();
      setPlaying(true);
      cancelAnimationFrame(raf.current);
      raf.current = requestAnimationFrame(tick);
    },
    [tick, connect],
  );

  const pause = useCallback(() => {
    cancelAnimationFrame(raf.current);
    stopAll();
    setPlaying(false);
  }, []);

  const seek = useCallback(
    (t: number) => {
      const v = Math.max(0, t);
      timeRef.current = v;
      setTime(v);
      if (raf.current && playing) {
        clock.current.startedAt = performance.now() - v * 1000;
        stopAll();
      } else show(v);
    },
    [playing, show],
  );

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      current.current?.pause();
      graph.current?.ctx.close().catch(() => {});
    },
    [],
  );

  return { playing, time, activeSrc, play, pause, seek, show, toggle: () => (playing ? pause() : play()) };
}
