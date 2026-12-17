"use client";
import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Plays a range [start, end] of an <audio>/<video> element with optional preview of volume
 * (gain in dB, also above 0 dB via WebAudio) and fades. Stops (or loops) at the end of the range.
 */
export function useMediaPlayer(opts: { start: number; end: number; gainDb?: number; fadeIn?: number; fadeOut?: number; loop?: boolean }) {
  const el = useRef<HTMLMediaElement | null>(null);
  const graph = useRef<{ ctx: AudioContext; gain: GainNode } | null>(null);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState<number | null>(null);
  const o = useRef(opts);
  o.current = opts;
  const raf = useRef(0);

  const ensureGraph = useCallback(() => {
    if (graph.current || !el.current) return;
    try {
      const Ctx = (window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext) as typeof AudioContext;
      const ctx = new Ctx();
      const src = ctx.createMediaElementSource(el.current);
      const gain = ctx.createGain();
      src.connect(gain).connect(ctx.destination);
      graph.current = { ctx, gain };
    } catch {
      /* no WebAudio: element volume only */
    }
  }, []);

  const tick = useCallback(() => {
    const m = el.current;
    if (!m) return;
    const { start, end, gainDb = 0, fadeIn = 0, fadeOut = 0, loop } = o.current;
    const t = m.currentTime;
    setTime(t);
    let g = Math.pow(10, gainDb / 20);
    if (fadeIn > 0 && t - start < fadeIn) g *= Math.max(0, (t - start) / fadeIn);
    if (fadeOut > 0 && end - t < fadeOut) g *= Math.max(0, (end - t) / fadeOut);
    if (graph.current) graph.current.gain.gain.value = g;
    else m.volume = Math.min(1, Math.max(0, g));
    if (t >= end - 0.01) {
      if (loop) m.currentTime = start;
      else {
        m.pause();
        m.currentTime = end;
        setPlaying(false);
        return;
      }
    }
    if (!m.paused) raf.current = requestAnimationFrame(tick);
  }, []);

  const play = useCallback(
    async (from?: number) => {
      const m = el.current;
      if (!m) return;
      ensureGraph();
      await graph.current?.ctx.resume().catch(() => {});
      const { start, end } = o.current;
      const t = from ?? m.currentTime;
      m.currentTime = t < start || t >= end - 0.05 ? start : t;
      try {
        await m.play();
        setPlaying(true);
        cancelAnimationFrame(raf.current);
        raf.current = requestAnimationFrame(tick);
      } catch {
        setPlaying(false);
      }
    },
    [ensureGraph, tick],
  );

  const pause = useCallback(() => {
    el.current?.pause();
    setPlaying(false);
    cancelAnimationFrame(raf.current);
  }, []);

  const seek = useCallback((t: number) => {
    if (!el.current) return;
    el.current.currentTime = t;
    setTime(t);
  }, []);

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current);
      el.current?.pause();
      graph.current?.ctx.close().catch(() => {});
    },
    [],
  );

  return { ref: el, playing, time, play, pause, seek, toggle: () => (playing ? pause() : play()) };
}
