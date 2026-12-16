import type { Metadata } from "next";
import { Host_Grotesk, Atkinson_Hyperlegible_Mono } from "next/font/google";
import { MODE_SCRIPT } from "@/components/ui/mode-script";
import "./globals.css";

// Mission theme (docs/design/hallmark-theme.md): Host Grotesk for reading, Atkinson Hyperlegible Mono for what was measured.
const host = Host_Grotesk({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-host" });
const atkinsonMono = Atkinson_Hyperlegible_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-atkinson-mono" });

export const metadata: Metadata = {
  title: "Command Center",
  description: "Personal dashboard: projects, news, reading, calendar, mail and more.",
};

export default function RootLayout({
  children,
  settings,
}: {
  children: React.ReactNode;
  /** Settings modal (`?settings=…`), see ./@settings. */
  settings: React.ReactNode;
}) {
  return (
    // data-mode is set before paint by MODE_SCRIPT (light / dark from localStorage), so React must not fight it.
    <html lang="en" data-mode="dark" suppressHydrationWarning className={`${host.variable} ${atkinsonMono.variable}`}>
      <head>
        <script dangerouslySetInnerHTML={{ __html: MODE_SCRIPT }} />
      </head>
      <body>
        {children}
        {settings}
      </body>
    </html>
  );
}
