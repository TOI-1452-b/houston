"use client";
// Owned by milestone "6 · Assistant & MCP" (VITA-139 voice briefing). Placeholder button.
import { Mic } from "lucide-react";
import { IconButton } from "@/components/ui/primitives";

export function VoiceButton() {
  return (
    <IconButton aria-label="Voice briefing (coming soon)" title="Voice briefing" disabled>
      <Mic size={17} className="text-[#C9C6BE]" aria-hidden />
    </IconButton>
  );
}
