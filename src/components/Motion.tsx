"use client";
import { useEffect } from "react";

/**
 * Dezente Scroll-Einblendungen: Elemente mit `data-reveal` steigen beim ersten
 * Sichtbarwerden weich auf. Ohne JavaScript oder bei reduzierter Bewegung wird
 * `motion-ready` nie gesetzt – dann ist alles sofort sichtbar.
 */
export function Motion() {
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const root = document.documentElement;
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) {
            e.target.classList.add("is-revealed");
            io.unobserve(e.target);
          }
        }
      },
      { rootMargin: "0px 0px -8% 0px", threshold: 0.08 },
    );
    const scan = () =>
      document.querySelectorAll("[data-reveal]:not(.is-revealed)").forEach((el) => {
        const r = el.getBoundingClientRect();
        // Bereits sichtbare Elemente nicht erst verstecken.
        if (r.top < window.innerHeight * 0.92 && !root.classList.contains("motion-ready")) el.classList.add("is-revealed");
        io.observe(el);
      });
    scan();
    root.classList.add("motion-ready");
    const mo = new MutationObserver(scan);
    mo.observe(document.body, { childList: true, subtree: true });
    // Sicherheitsnetz: nach 2.5 s alles zeigen, falls ein Beobachter versagt.
    const t = setTimeout(() => document.querySelectorAll("[data-reveal]").forEach((el) => el.classList.add("is-revealed")), 2500);
    return () => {
      io.disconnect();
      mo.disconnect();
      clearTimeout(t);
    };
  }, []);
  return null;
}
