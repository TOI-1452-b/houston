"use client";
import { Plus } from "lucide-react";
import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { quickAdd } from "@/app/(app)/reminders/actions";

/** Small quick-add field on the M/L tile. Sits above the tile's full-size link. */
export function WidgetQuickAdd() {
  const [text, setText] = useState("");
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!text.trim()) return;
    start(async () => {
      const r = await quickAdd(text);
      if (r.ok) {
        setText("");
        setMsg("Added");
        router.refresh();
      } else setMsg(r.error);
    });
  };
  return (
    <form onSubmit={submit} className="relative z-10 flex flex-col gap-1">
      <label data-field="" className="border-border bg-inner hover:border-border-strong rounded-inner flex items-center gap-2 border py-0.5 pr-0.5 pl-3 transition-colors duration-150">
        <Plus size={14} className="text-muted shrink-0" aria-hidden />
        <input
          aria-label="Quick add reminder"
          value={text}
          onChange={(e) => {
            setText(e.target.value);
            setMsg(null);
          }}
          placeholder="tomorrow 9 call the bank"
          className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent py-1.5 text-[13px] outline-none"
        />
        <button
          type="submit"
          disabled={pending || !text.trim()}
          className="bg-chip text-text hover:bg-chip-hover rounded-inner h-8 cursor-pointer px-3 text-[12px] font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50"
        >
          Add
        </button>
      </label>
      {msg && (
        <span className="text-muted px-3 text-xs" role="status">
          {msg}
        </span>
      )}
    </form>
  );
}
