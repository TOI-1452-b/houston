import type { Metadata } from "next";
import { Inter, Inter_Tight, JetBrains_Mono } from "next/font/google";
import "./globals.css";

const inter = Inter({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-inter" });
const interTight = Inter_Tight({ subsets: ["latin"], weight: ["300", "400"], variable: "--font-inter-tight" });
const jetbrains = JetBrains_Mono({ subsets: ["latin"], weight: ["400", "500"], variable: "--font-jetbrains" });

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
    <html lang="en" className={`${inter.variable} ${interTight.variable} ${jetbrains.variable}`}>
      <body>
        {children}
        {settings}
      </body>
    </html>
  );
}
