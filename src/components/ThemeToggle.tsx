"use client";
import { useEffect, useState } from "react";
import { Moon, Sun } from "lucide-react";

/** Hell/Dunkel-Umschaltung; Standard ist dunkel wie auf swisshub.gg. */
export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light">("dark");
  useEffect(() => {
    setTheme(document.documentElement.dataset.theme === "light" ? "light" : "dark");
  }, []);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    setTheme(next);
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("shc-theme", next);
    } catch {
      /* ignore */
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      className="flex h-9 w-9 items-center justify-center rounded-lg border border-line text-muted transition-colors hover:border-line-strong hover:bg-surface-2 hover:text-fg"
      aria-label={theme === "dark" ? "Helle Darstellung" : "Dunkle Darstellung"}
      title={theme === "dark" ? "Helle Darstellung" : "Dunkle Darstellung"}
    >
      {theme === "dark" ? <Sun className="h-4 w-4" aria-hidden /> : <Moon className="h-4 w-4" aria-hidden />}
    </button>
  );
}

/** Setzt die gespeicherte Darstellung vor dem ersten Zeichnen (kein Aufblitzen). */
export const THEME_SCRIPT = `try{var t=localStorage.getItem("shc-theme");if(t==="light")document.documentElement.dataset.theme="light"}catch(e){}`;
