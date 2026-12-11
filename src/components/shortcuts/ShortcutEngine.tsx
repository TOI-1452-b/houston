"use client";
// App-wide shortcut engine (docs/shortcuts.md). Listens in the capture phase so a sequence it
// recognises never reaches page handlers (mail and calendar ignore Shift and would also act on
// ⇧C / N). Keys it doesn't recognise pass through untouched. While a sequence is open, a small
// panel lists the keys that can follow.
import { useEffect, useMemo, useRef, useState } from "react";
import { eventToStep, type Step } from "@/lib/shortcuts/keys";
import { resolve, type Binding } from "@/lib/shortcuts/match";
import { actionById, MODULE_LEADERS } from "@/lib/shortcuts/registry";
import { Keys } from "@/components/ui/kbd";
import { foreignModalOpen, useBindings } from "./store";
import { cn } from "@/lib/cn";

/** Fixed keys handled elsewhere: "/" and "?" by the launcher (bubble phase, pages may claim "/"), ⌘, by SettingsController. */
const HANDLED_ELSEWHERE = new Set(["core.search", "core.help", "core.settings"]);
const SEQUENCE_MS = 1500;

export function isTypingTarget(t: EventTarget | null): boolean {
  const el = t instanceof Element ? t : null;
  if (!el) return false;
  return !!el.closest('input,textarea,select,[contenteditable=""],[contenteditable="true"],[role="textbox"]');
}

type Pending = { pressed: Step[]; next: { id: string; rest: Step[] }[] };

export function ShortcutEngine({
  active,
  paused,
  onRun,
}: {
  /** Modules that are on; actions of other modules don't fire. */
  active: Set<string>;
  /** Our own overlays are open (launcher, cheat sheet): only ⌘K counts. */
  paused: boolean;
  onRun: (id: string) => void;
}) {
  const all = useBindings();
  const bindings: Binding[] = useMemo(
    () =>
      all.filter((b) => {
        const a = actionById(b.id);
        return a && !HANDLED_ELSEWHERE.has(a.id) && (!a.module || active.has(a.module));
      }),
    [all, active],
  );
  const [pending, setPending] = useState<Pending | null>(null);
  const buf = useRef<Step[]>([]);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const latest = useRef({ bindings, paused, onRun });
  useEffect(() => {
    latest.current = { bindings, paused, onRun };
  });

  useEffect(() => {
    const clear = () => {
      buf.current = [];
      clearTimeout(timer.current);
      setPending(null);
    };
    const onKey = (e: KeyboardEvent) => {
      const { bindings, paused, onRun } = latest.current;
      const t = e.target instanceof Element ? e.target : null;
      if (t?.closest("[data-shortcut-recorder]")) return; // recording a new shortcut
      const step = eventToStep(e);
      if (!step) return;
      const launcher = bindings.find((b) => b.id === "core.launcher");
      const isLauncher = !!launcher && launcher.keys.length === 1 && launcher.keys[0] === step;
      // ⌘K works in inputs and over our own overlays, but not over another dialog (it would open behind it).
      if (isLauncher) {
        if (paused || foreignModalOpen()) return;
        e.preventDefault();
        e.stopPropagation();
        clear();
        onRun("core.launcher");
        return;
      }
      if (paused || isTypingTarget(t) || foreignModalOpen() || document.querySelector('[aria-modal="true"]')) {
        if (buf.current.length) clear();
        return;
      }
      const fresh = !buf.current.length;
      if (e.repeat && fresh) return;
      let pressed = [...buf.current, step];
      let r = resolve(bindings, pressed);
      if (r.kind === "none" && !fresh) {
        // Esc cancels an open sequence; any other key may start a new one.
        if (step === "esc") {
          e.preventDefault();
          e.stopPropagation();
          clear();
          return;
        }
        pressed = [step];
        r = resolve(bindings, pressed);
      }
      if (r.kind === "none") {
        if (!fresh) clear();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (r.kind === "match") {
        clear();
        onRun(r.id);
        return;
      }
      buf.current = pressed;
      setPending({ pressed, next: r.next });
      clearTimeout(timer.current);
      timer.current = setTimeout(clear, SEQUENCE_MS);
    };
    const onBlur = () => clear();
    window.addEventListener("keydown", onKey, true);
    window.addEventListener("blur", onBlur);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      window.removeEventListener("blur", onBlur);
      clearTimeout(timer.current);
    };
  }, []);

  return <SequencePanel pending={pending} />;
}

const order = (rest: Step[]) => (rest[0] === "g" ? 0 : rest[0] === "n" ? 1 : 2);

/** Bottom-center hint while a sequence is open: what was pressed, and what can follow. */
function SequencePanel({ pending }: { pending: Pending | null }) {
  // Keep the last content while fading out, so the panel doesn't empty before it disappears.
  const [shown, setShown] = useState<Pending | null>(null);
  if (pending && pending !== shown) setShown(pending);
  const data = pending ?? shown;
  const scope = data && Object.values(MODULE_LEADERS).find((l) => data.pressed[0] === `shift+${l.letter}`)?.scope;
  const rows = (data?.next ?? [])
    .map((n) => ({ ...n, label: actionById(n.id)?.label ?? n.id }))
    // "Go" and "New" first (the same keys in every module), then by key.
    .sort((a, b) => order(a.rest) - order(b.rest) || a.rest.join().localeCompare(b.rest.join()));
  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        "pointer-events-none fixed inset-x-0 bottom-6 z-[60] flex justify-center px-4 transition-[opacity,transform] duration-150 ease-out motion-reduce:transition-none",
        pending ? "translate-y-0 opacity-100" : "translate-y-1.5 opacity-0",
      )}
    >
      {data && (
        <div className="flex max-w-[560px] min-w-[260px] flex-col gap-2 rounded-[18px] border border-[#2E2E2B] bg-[#161615] px-4 py-3 shadow-[0_16px_40px_rgba(0,0,0,.5)]">
          <div className="flex items-center gap-2.5">
            <Keys keys={data.pressed} tone="bright" />
            <span className="text-text text-[13px]">{scope ?? "Then press"}</span>
          </div>
          <ul className="m-0 grid list-none grid-cols-1 gap-x-6 gap-y-1.5 p-0 sm:grid-cols-2">
            {rows.map((r) => (
              <li key={r.id} className="flex min-w-0 items-center gap-2.5 text-[13px]">
                <Keys keys={r.rest} />
                <span className="text-text-soft truncate">{r.label}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
