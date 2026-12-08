import Link from "next/link";
import { Settings } from "lucide-react";

export function GearLink() {
  return (
    <Link
      href="/settings"
      aria-label="Settings"
      title="Settings (⌘,)"
      className="group bg-card border-border hover:bg-inner hover:border-border-strong grid h-10 w-10 shrink-0 place-items-center rounded-full border transition-colors"
    >
      <Settings size={18} className="text-[#C9C6BE] transition-transform duration-200 ease-out group-hover:rotate-45" aria-hidden />
    </Link>
  );
}
