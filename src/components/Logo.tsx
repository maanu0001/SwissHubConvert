/* eslint-disable @next/next/no-img-element */
/**
 * SwissHub-Bildmarke. Das Logo wird nie eingefärbt, beschnitten oder verzerrt –
 * die Höhe wird festgelegt, die Breite folgt dem Seitenverhältnis (688 × 386).
 */
export function LogoMark({ size = 28, className = "", decorative = true }: { size?: number; className?: string; decorative?: boolean }) {
  return (
    <img
      src={size > 48 ? "/brand/swisshub-logo-256.png" : "/brand/swisshub-logo-128.png"}
      width={Math.round((size * 688) / 386)}
      height={size}
      alt={decorative ? "" : "SwissHub"}
      aria-hidden={decorative || undefined}
      className={`shrink-0 object-contain ${className}`}
      style={{ height: size, width: "auto" }}
      draggable={false}
    />
  );
}

/** Logo mit Schriftzug, wie im Kopf von swisshub.gg. */
export function LogoLockup({ size = 26 }: { size?: number }) {
  return (
    <span className="flex items-center gap-2.5">
      <LogoMark size={size} className="transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.06] group-hover:-rotate-3" />
      <span className="flex flex-col leading-none">
        <span className="text-[15px] font-extrabold tracking-[-0.02em]">SwissHub</span>
        <span className="meta mt-1 !text-[9.5px] !tracking-[0.28em] text-accent-fg">Convert</span>
      </span>
    </span>
  );
}
