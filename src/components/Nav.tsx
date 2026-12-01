"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { motion } from "framer-motion";
import { ThemeToggle } from "./ThemeToggle";

export function Nav({ simulation }: { simulation: boolean }) {
  const path = usePathname();
  const links = [
    { href: "/", label: "Home" },
    { href: "/upload", label: "Upload" },
    { href: "/events", label: "Dashboard" },
    { href: "/history", label: "History" },
    ...(simulation ? [{ href: "/simulation", label: "Simulation" }] : []),
  ];
  const active = (href: string) => (href === "/" ? path === "/" : path.startsWith(href));
  return (
    <nav aria-label="Main" className="sticky top-0 z-50 px-3 pt-3 sm:px-6">
      <div className="glass mx-auto flex max-w-6xl items-center justify-between gap-2 rounded-full px-3 py-2 sm:px-5">
        <Link
          href="/"
          className="flex shrink-0 items-center gap-2 rounded-full pr-2"
          aria-label="Basil & Brass home"
        >
          <svg width="26" height="26" viewBox="0 0 32 32" aria-hidden="true">
            <circle cx="16" cy="16" r="15" fill="none" stroke="url(#nb)" strokeWidth="1.4" />
            <circle cx="16" cy="16" r="9.5" fill="none" stroke="url(#nb)" strokeWidth="0.9" />
            <path d="M16 9.5c2.6 2.2 2.6 10.8 0 13-2.6-2.2-2.6-10.8 0-13z" fill="#3F5D4B" />
            <defs>
              <linearGradient id="nb" x1="0" x2="1">
                <stop offset="0" stopColor="#B08D57" />
                <stop offset="1" stopColor="#D4B483" />
              </linearGradient>
            </defs>
          </svg>
          <span className="font-display hidden text-lg sm:inline">Basil &amp; Brass</span>
        </Link>
        <ul className="flex items-center gap-0.5 overflow-x-auto text-[13px] sm:gap-1 sm:text-sm">
          {links.map((l) => (
            <li key={l.href} className="relative">
              <Link
                href={l.href}
                aria-current={active(l.href) ? "page" : undefined}
                className={`relative block rounded-full px-2.5 py-1.5 transition-colors sm:px-3.5 ${active(l.href) ? "text-ink" : "text-ink-soft hover:text-ink"}`}
              >
                {active(l.href) && (
                  <motion.span
                    layoutId="nav-pill"
                    className="absolute inset-0 -z-10 rounded-full bg-[var(--hairline-strong)]"
                    transition={{ type: "spring", stiffness: 380, damping: 32 }}
                  />
                )}
                {l.label}
              </Link>
            </li>
          ))}
        </ul>
        <ThemeToggle />
      </div>
    </nav>
  );
}
