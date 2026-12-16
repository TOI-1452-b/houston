// "Continue with Google / Microsoft" (VITA-153). A plain link to the start route (a full page
// navigation to the provider), so it works in server components such as the overview widgets.
// When the install's app registration is missing it links to the one-time setup instead.
import { cn } from "@/lib/cn";
import { settingsHref } from "@/lib/settings-sections";
import { ProviderLogo, PROVIDER_TITLE } from "./ProviderLogo";

export type ConnectReady = { google: boolean; microsoft: boolean };

export function connectHref(provider: "google" | "microsoft", opts: { returnTo?: string; connectionId?: number; modules?: string[] } = {}) {
  const q = new URLSearchParams();
  if (opts.connectionId) q.set("connection", String(opts.connectionId));
  if (opts.returnTo) q.set("returnTo", opts.returnTo);
  if (opts.modules?.length) q.set("modules", opts.modules.join(","));
  const qs = q.toString();
  return `/api/connect/${provider}/start${qs ? `?${qs}` : ""}`;
}

export function ContinueButton({
  provider,
  ready,
  returnTo,
  connectionId,
  modules,
  label,
  size = "md",
  variant = "outline",
  className,
  onSetup,
}: {
  /** Not set up yet: called instead of following the link (Settings › Connections opens the guide in place). */
  onSetup?: () => void;
  provider: "google" | "microsoft";
  ready: boolean;
  returnTo?: string;
  connectionId?: number;
  modules?: string[];
  label?: string;
  size?: "sm" | "md";
  variant?: "outline" | "primary";
  className?: string;
}) {
  const name = PROVIDER_TITLE[provider];
  const href = ready
    ? connectHref(provider, { returnTo, connectionId, modules })
    : settingsHref(`connections.setup-${provider}`);
  return (
    <a
      href={href}
      onClick={
        !ready && onSetup
          ? (e) => {
              e.preventDefault();
              onSetup();
            }
          : undefined
      }
      title={ready ? undefined : `${name} sign-in needs a one-time setup first`}
      className={cn(
        "inline-flex items-center justify-center gap-2.5 rounded-full border font-medium whitespace-nowrap no-underline transition-[background-color,border-color,color,transform] duration-150 ease-out active:translate-y-px",
        size === "md" ? "h-9 px-4 text-[13px]" : "h-8 px-3 text-[12px]",
        variant === "primary"
          ? "bg-accent border-accent text-accent-ink hover:bg-accent/90"
          : "bg-chip border-border text-text hover:bg-chip-hover",
        className,
      )}
    >
      <ProviderLogo provider={provider} size={size === "md" ? 16 : 14} />
      {label ?? (ready ? `Continue with ${name}` : `Set up ${name} sign-in`)}
    </a>
  );
}
