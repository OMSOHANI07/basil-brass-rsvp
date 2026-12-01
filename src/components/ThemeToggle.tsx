"use client";
import { Moon, Sun } from "lucide-react";
import { useSyncExternalStore } from "react";

function subscribe(cb: () => void) {
  const mo = new MutationObserver(cb);
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  return () => mo.disconnect();
}
const read = () => (document.documentElement.dataset.theme === "dark" ? "dark" : "light");

export function ThemeToggle() {
  const theme = useSyncExternalStore(subscribe, read, () => null);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try {
      localStorage.setItem("bb-theme", next);
    } catch {
      /* private mode */
    }
  };
  return (
    <button
      type="button"
      onClick={toggle}
      className="grid size-9 shrink-0 place-items-center rounded-full text-ink-soft transition hover:bg-[var(--hairline)] hover:text-ink"
      aria-label={
        theme === "dark" ? "Switch to light mode" : "Switch to evening service (dark mode)"
      }
    >
      {theme === "dark" ? (
        <Sun size={17} strokeWidth={1.6} />
      ) : (
        <Moon size={17} strokeWidth={1.6} />
      )}
    </button>
  );
}
