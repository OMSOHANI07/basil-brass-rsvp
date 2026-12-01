import type { Metadata, Viewport } from "next";
import { Cormorant_Garamond, Inter } from "next/font/google";
import { Nav } from "@/components/Nav";
import { mailMode } from "@/lib/runtime";
import "./globals.css";

const display = Cormorant_Garamond({
  subsets: ["latin"],
  weight: ["400", "500", "600"],
  style: ["normal", "italic"],
  variable: "--font-display",
  display: "swap",
});
const inter = Inter({ subsets: ["latin"], variable: "--font-inter", display: "swap" });

export const metadata: Metadata = {
  title: { default: "Basil & Brass — Every seat, accounted for", template: "%s · Basil & Brass" },
  description:
    "Upload one guest list. We run every RSVP by email and send you one exact headcount.",
  robots: { index: false, follow: false, nocache: true },
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3000"),
  openGraph: {
    title: "Basil & Brass RSVP",
    description: "Every seat, accounted for.",
    images: ["/opengraph-image"],
  },
};

export const viewport: Viewport = {
  themeColor: [
    { media: "(prefers-color-scheme: light)", color: "#FAF7F0" },
    { media: "(prefers-color-scheme: dark)", color: "#0E0E0F" },
  ],
};

const themeScript = `(function(){try{var t=localStorage.getItem('bb-theme');if(!t){t=window.matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}document.documentElement.dataset.theme=t}catch(e){document.documentElement.dataset.theme='light'}})()`;

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en-IN" suppressHydrationWarning className={`${display.variable} ${inter.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="grain min-h-dvh">
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[70] focus:rounded-full focus:bg-ink focus:px-4 focus:py-2 focus:text-[var(--base)]"
        >
          Skip to content
        </a>
        <Nav simulation={mailMode() === "simulation"} />
        <main id="main" className="relative">
          {children}
        </main>
        <footer className="mx-auto mt-24 max-w-6xl px-6 pb-12 text-sm text-ink-faint">
          <div className="brass-line mb-6" />
          <div className="flex flex-col justify-between gap-2 sm:flex-row">
            <span className="font-display text-base text-ink-soft">
              Basil &amp; Brass Events · Pune
            </span>
            <span>All times in IST. We talk to your guests and to you — never to anyone else.</span>
          </div>
        </footer>
      </body>
    </html>
  );
}
