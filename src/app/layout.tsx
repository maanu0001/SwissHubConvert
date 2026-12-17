import type { Metadata, Viewport } from "next";
import "./globals.css";
import { Header } from "@/components/Header";
import { Footer } from "@/components/Footer";
import { Motion } from "@/components/Motion";
import { WorkspaceProvider } from "@/components/Workspace";
import { THEME_SCRIPT } from "@/components/ThemeToggle";

export const metadata: Metadata = {
  title: { default: "SwissHub Convert", template: "%s · SwissHub Convert" },
  description: "Dateien umwandeln und komprimieren – Bilder, Audio, Video, Dokumente und PDF. Ohne Konto, ohne Werbung.",
  robots: { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false } },
  icons: { icon: [{ url: "/brand/icon-32.png", sizes: "32x32" }, { url: "/brand/icon-192.png", sizes: "192x192" }], apple: "/brand/apple-touch-icon.png" },
  referrer: "no-referrer",
};

export const viewport: Viewport = {
  themeColor: [
    { color: "#0a0b10" },
  ],
  width: "device-width",
  initialScale: 1,
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="de-CH" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_SCRIPT }} />
      </head>
      <body className="min-h-dvh flex flex-col">
        <a href="#inhalt" className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:bg-accent focus:text-white focus:px-3 focus:py-2 focus:shadow">
          Zum Inhalt springen
        </a>
        <WorkspaceProvider>
          <Header />
          <main id="inhalt" className="flex-1">
            {children}
          </main>
          <Footer />
        </WorkspaceProvider>
        <Motion />
      </body>
    </html>
  );
}
