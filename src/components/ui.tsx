"use client";
import { forwardRef } from "react";

type BtnProps = React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" };

export const Button = forwardRef<HTMLButtonElement, BtnProps>(function Button({ variant = "secondary", size = "md", className = "", ...rest }, ref) {
  const base = "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed select-none";
  const sizes = size === "sm" ? "h-8 px-3 text-sm" : "h-10 px-4 text-sm";
  const variants = {
    primary: "bg-accent text-white hover:bg-accent-hover shadow-sm",
    secondary: "border border-line bg-surface text-fg hover:bg-surface-2",
    ghost: "text-muted hover:bg-surface-2 hover:text-fg",
    danger: "border border-line bg-surface text-err hover:bg-err-soft",
  }[variant];
  return <button ref={ref} className={`${base} ${sizes} ${variants} ${className}`} {...rest} />;
});

export function ButtonLink({ href, children, variant = "secondary", className = "", download, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { variant?: "primary" | "secondary" }) {
  const v = variant === "primary" ? "bg-accent text-white hover:bg-accent-hover shadow-sm" : "border border-line bg-surface text-fg hover:bg-surface-2";
  return (
    <a href={href} download={download} className={`inline-flex h-10 items-center justify-center gap-2 rounded-lg px-4 text-sm font-medium transition-colors ${v} ${className}`} {...rest}>
      {children}
    </a>
  );
}

export function Field({ label, hint, children, htmlFor }: { label: string; hint?: string; children: React.ReactNode; htmlFor?: string }) {
  return (
    <div className="flex flex-col gap-1.5">
      <label htmlFor={htmlFor} className="text-sm font-medium">
        {label}
      </label>
      {children}
      {hint && <p className="text-xs text-muted">{hint}</p>}
    </div>
  );
}

export const inputClass = "h-10 w-full rounded-lg border border-line bg-surface px-3 text-sm text-fg placeholder:text-muted/70 focus:border-accent-fg focus:outline-none focus-visible:outline-2";

export function ProgressBar({ value, label }: { value: number | null; label: string }) {
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value === null ? undefined : Math.round(value * 100)}
      className="h-1.5 w-full overflow-hidden rounded-full bg-surface-2"
    >
      {value === null ? <div className="progress-indeterminate h-full w-full" /> : <div className="h-full rounded-full bg-accent transition-[width] duration-300" style={{ width: `${Math.max(2, Math.min(100, value * 100))}%` }} />}
    </div>
  );
}

export function Notice({ tone = "info", children, className = "" }: { tone?: "info" | "warn" | "error" | "ok"; children: React.ReactNode; className?: string }) {
  const tones = {
    info: "bg-surface-2 text-fg",
    warn: "bg-warn-soft text-warn",
    error: "bg-err-soft text-err",
    ok: "bg-ok-soft text-ok",
  }[tone];
  return <div className={`rounded-lg px-3 py-2 text-sm ${tones} ${className}`}>{children}</div>;
}

export function Badge({ children, tone = "neutral" }: { children: React.ReactNode; tone?: "neutral" | "accent" | "ok" | "warn" }) {
  const t = { neutral: "bg-surface-2 text-muted", accent: "bg-accent-soft text-accent-fg", ok: "bg-ok-soft text-ok", warn: "bg-warn-soft text-warn" }[tone];
  return <span className={`inline-flex items-center rounded-md px-1.5 py-0.5 text-xs font-medium ${t}`}>{children}</span>;
}
