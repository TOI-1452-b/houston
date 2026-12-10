// Channel shown as an icon with its name as tooltip and accessible label (ux-rules 3.6: no "WA"/"TG" codes).
import { Mail, MessageCircle, Send } from "lucide-react";
import { cn } from "@/lib/cn";

export const CHANNEL_NAME: Record<string, string> = { whatsapp: "WhatsApp", telegram: "Telegram", mail: "Email" };
const ICON = { whatsapp: MessageCircle, telegram: Send, mail: Mail } as const;

export function ChannelIcon({
  channel,
  size = 14,
  className,
  muted,
}: {
  channel: string;
  size?: number;
  className?: string;
  muted?: boolean;
}) {
  const Icon = ICON[channel as keyof typeof ICON];
  const name = CHANNEL_NAME[channel] ?? channel;
  if (!Icon) return <span className={className}>{name}</span>;
  return (
    <span
      role="img"
      aria-label={name}
      title={name}
      className={cn("inline-flex shrink-0", muted && "opacity-50", className)}
    >
      <Icon size={size} strokeWidth={1.75} aria-hidden />
    </span>
  );
}

/** Icons for a reminder's channels, e.g. on list rows. Nothing when there is no channel. */
export function ChannelIcons({ channels, className, size }: { channels: string[]; className?: string; size?: number }) {
  if (!channels.length) return null;
  return (
    <span className={cn("inline-flex items-center gap-1.5", className)}>
      {channels.map((c) => (
        <ChannelIcon key={c} channel={c} size={size} />
      ))}
    </span>
  );
}

/** Decorative channel icon next to a visible channel name (buttons, chips). */
export function ChannelGlyph({ channel, size = 14 }: { channel: string; size?: number }) {
  const Icon = ICON[channel as keyof typeof ICON];
  return Icon ? <Icon size={size} strokeWidth={1.75} aria-hidden className="shrink-0" /> : null;
}
