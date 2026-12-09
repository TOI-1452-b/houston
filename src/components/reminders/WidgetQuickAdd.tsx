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
      <label className="border-line bg-ground flex items-center gap-2 rounded-full border py-1 pr-1 pl-3.5">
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
          className="bg-chip text-text hover:bg-inner cursor-pointer rounded-full px-3 py-1.5 text-xs disabled:opacity-50"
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
