// Provider marks for connection cards and "Continue with" buttons (VITA-153). Flat, no gradients.
// Google and Microsoft keep their brand colours (identity, like data colours); iCloud and Proton are line marks in ink.
import { cn } from "@/lib/cn";

export type LogoProvider = "google" | "microsoft" | "icloud" | "proton";

export function ProviderLogo({ provider, size = 20, className }: { provider: LogoProvider; size?: number; className?: string }) {
  const common = { width: size, height: size, "aria-hidden": true, className: cn("shrink-0", className) } as const;
  if (provider === "google")
    return (
      <svg viewBox="0 0 48 48" {...common}>
        <path fill="#EA4335" d="M24 9.5c3.5 0 6.6 1.2 9.1 3.6l6.8-6.8C35.8 2.4 30.2 0 24 0 14.6 0 6.6 5.4 2.6 13.3l7.9 6.1C12.4 13.6 17.7 9.5 24 9.5z" />
        <path fill="#4285F4" d="M46.1 24.5c0-1.6-.1-3.1-.4-4.5H24v9h12.4c-.5 2.9-2.2 5.3-4.6 6.9l7.4 5.8c4.3-4 6.9-9.9 6.9-17.2z" />
        <path fill="#FBBC05" d="M10.5 28.6A14.5 14.5 0 0 1 9.5 24c0-1.6.3-3.1.8-4.6l-7.9-6.1A24 24 0 0 0 0 24c0 3.9.9 7.5 2.6 10.7l7.9-6.1z" />
        <path fill="#34A853" d="M24 48c6.5 0 11.9-2.1 15.9-5.8l-7.4-5.8c-2.1 1.4-4.8 2.3-8.5 2.3-6.3 0-11.6-4.1-13.5-9.8l-7.9 6.1C6.6 42.6 14.6 48 24 48z" />
      </svg>
    );
  if (provider === "microsoft")
    return (
      <svg viewBox="0 0 22 22" {...common}>
        <path fill="#F25022" d="M0 0h10.5v10.5H0z" />
        <path fill="#7FBA00" d="M11.5 0H22v10.5H11.5z" />
        <path fill="#00A4EF" d="M0 11.5h10.5V22H0z" />
        <path fill="#FFB900" d="M11.5 11.5H22V22H11.5z" />
      </svg>
    );
  if (provider === "icloud")
    return (
      <svg viewBox="0 0 24 24" {...common} fill="none" style={{ stroke: "var(--color-text-soft)" }} strokeWidth="1.8" strokeLinejoin="round">
        <path d="M7 18.5h10.5a4 4 0 0 0 .6-7.96A5.5 5.5 0 0 0 7.5 9.1 4.75 4.75 0 0 0 7 18.5z" />
      </svg>
    );
  return (
    <svg viewBox="0 0 24 24" {...common} fill="none" style={{ stroke: "var(--color-text-soft)" }} strokeWidth="1.8" strokeLinejoin="round">
      <path d="M6 20V4h7.5a4.5 4.5 0 0 1 0 9H9" />
      <path d="M6 13h3v7" />
    </svg>
  );
}

export const PROVIDER_TITLE: Record<LogoProvider, string> = { google: "Google", microsoft: "Microsoft", icloud: "iCloud", proton: "Proton" };
