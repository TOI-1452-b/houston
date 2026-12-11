"use client";
// Settings › Keyboard shortcuts: every action of an active module, grouped like the cheat sheet.
// Select a shortcut to record a new one in place; changes save at once (no Save bar).
import { useLayoutEffect, useMemo, useState, useTransition } from "react";
import { Search } from "lucide-react";
import { SettingsBlock } from "@/components/settings/rows";
import { Keys } from "@/components/ui/kbd";
import { rank } from "@/lib/shortcuts/fuzzy";
import type { ShortcutOverrides } from "@/lib/shortcuts/match";
import { activeActions, type ShortcutAction } from "@/lib/shortcuts/registry";
import { resetShortcutAction } from "@/server/shortcuts/actions";
import { cn } from "@/lib/cn";
import { ShortcutRecorder } from "./ShortcutRecorder";
import { seedOverrides, setOverrides, useKeysById, useOverrides } from "./store";

export function ShortcutSettings({ active, overrides }: { active: string[]; overrides: ShortcutOverrides }) {
  useLayoutEffect(() => seedOverrides(overrides), [overrides]);
  const keysById = useKeysById();
  const current = useOverrides();
  const [q, setQ] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [confirmAll, setConfirmAll] = useState(false);
  const [pending, start] = useTransition();
  const customCount = Object.keys(current).length;

  const groups = useMemo(() => {
    const map = new Map<string, ShortcutAction[]>();
    for (const a of activeActions(new Set(active))) {
      if (a.id === "core.search") continue;
      if (q.trim() && !rank(a.label, q, `${a.scope} ${a.keywords ?? ""}`)) continue;
      map.set(a.scope, [...(map.get(a.scope) ?? []), a]);
    }
    const general = map.get("General");
    map.delete("General");
    return [...map.entries(), ...(general ? ([["General", general]] as const) : [])];
  }, [active, q]);

  const resetAll = () => {
    if (!confirmAll) return setConfirmAll(true);
    start(async () => {
      const r = await resetShortcutAction();
      setConfirmAll(false);
      if (!r.ok) return setNote(r.error);
      setOverrides(r.data);
      setEditing(null);
      setNote("All shortcuts are back to their defaults.");
    });
  };

  return (
    <>
      <SettingsBlock
        id="shortcuts-list"
        title="All shortcuts"
        description="Module shortcuts start with Shift and the module's letter, then one key: ⇧M then N writes a new mail. Select a shortcut to change it. In the ⌘K launcher, ⌘K on any row does the same."
      >
        <label className="bg-inner border-border focus-within:border-accent flex h-9 max-w-[320px] items-center gap-2 rounded-full border px-3">
          <Search size={14} className="text-faint shrink-0" aria-hidden />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Filter shortcuts…"
            aria-label="Filter shortcuts"
            autoComplete="off"
            spellCheck={false}
            style={{ outline: "none" }}
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-[13px]"
          />
        </label>
        <p aria-live="polite" className={cn("text-text-soft m-0 text-[13px]", !note && "sr-only")}>
          {note}
        </p>
        {groups.length === 0 && <p className="text-muted m-0 text-[13px]">No shortcut matches “{q}”.</p>}
        <div className="flex flex-col gap-5">
          {groups.map(([scope, actions]) => (
            <section key={scope} aria-label={scope} className="flex flex-col">
              <h5 className="text-faint m-0 pb-1 text-[12px] font-normal">{scope}</h5>
              {actions.map((a) => {
                const keys = keysById.get(a.id);
                const custom = a.id in current;
                const open = editing === a.id;
                return (
                  <div key={a.id} className="border-line flex flex-col border-t">
                    <div className="flex min-h-11 items-center justify-between gap-4 py-1.5">
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[14px]">{a.label}</span>
                        {custom && <span className="text-faint text-[12px]">{keys ? "Changed" : "Turned off"}</span>}
                      </span>
                      {a.locked ? (
                        <span className="flex items-center gap-2" title="Fixed shortcut">
                          <span className="text-faint text-[12px]">Fixed</span>
                          {keys && <Keys keys={keys} />}
                        </span>
                      ) : (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`Change shortcut for ${a.label}`}
                          onClick={() => {
                            setNote(null);
                            setEditing(open ? null : a.id);
                          }}
                          className={cn(
                            "hover:bg-chip flex h-8 min-w-[64px] cursor-pointer items-center justify-end rounded-[10px] px-2 transition-colors",
                            open && "bg-chip",
                          )}
                        >
                          {keys ? <Keys keys={keys} tone={open ? "bright" : "muted"} /> : <span className="text-faint text-[13px]">Add</span>}
                        </button>
                      )}
                    </div>
                    {open && (
                      <div className="pb-4 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none starting:-translate-y-1 starting:opacity-0">
                        <ShortcutRecorder
                          variant="inline"
                          actionId={a.id}
                          onDone={(msg) => {
                            setEditing(null);
                            if (msg) setNote(`${msg}: ${a.label}.`);
                          }}
                        />
                      </div>
                    )}
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </SettingsBlock>
      <SettingsBlock
        id="shortcuts-reset"
        title="Reset all shortcuts"
        description={customCount ? `${customCount} ${customCount === 1 ? "shortcut is" : "shortcuts are"} changed or turned off.` : "Every shortcut uses its default."}
        action={
          <button
            type="button"
            disabled={!customCount || pending}
            onClick={resetAll}
            onBlur={() => setConfirmAll(false)}
            className={cn(
              "h-9 cursor-pointer rounded-full px-4 text-[13px] disabled:cursor-default disabled:opacity-40",
              confirmAll ? "bg-accent text-ground" : "bg-chip text-text-soft hover:text-text",
            )}
          >
            {confirmAll ? "Reset all, sure?" : "Reset all"}
          </button>
        }
      />
    </>
  );
}
