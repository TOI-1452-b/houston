"use client";
// Colour mode switch (Mission theme, docs/design/hallmark-theme.md § 1). A per-device preference kept in localStorage,
// applied to <html data-mode>. Dark is the default.
import { useEffect, useSyncExternalStore } from "react";
import { Segmented } from "./controls";
import { MODE_KEY } from "./mode-script";

export type ColourMode = "dark" | "light" | "system";

function apply(mode: ColourMode) {
  const light = mode === "light" || (mode === "system" && matchMedia("(prefers-color-scheme: light)").matches);
  document.documentElement.dataset.mode = light ? "light" : "dark";
}

function read(): ColourMode {
  try {
    const m = localStorage.getItem(MODE_KEY);
    return m === "light" || m === "system" ? m : "dark";
  } catch {
    return "dark";
  }
}

const EVENT = "houston:mode";
function subscribe(cb: () => void) {
  window.addEventListener(EVENT, cb);
  window.addEventListener("storage", cb);
  return () => {
    window.removeEventListener(EVENT, cb);
    window.removeEventListener("storage", cb);
  };
}

export function useColourMode(): [ColourMode, (m: ColourMode) => void] {
  const mode = useSyncExternalStore(subscribe, read, () => "dark" as ColourMode);
  useEffect(() => {
    if (mode !== "system") return;
    const mq = matchMedia("(prefers-color-scheme: light)");
    const on = () => apply("system");
    mq.addEventListener("change", on);
    return () => mq.removeEventListener("change", on);
  }, [mode]);
  const set = (m: ColourMode) => {
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
    apply(m);
    window.dispatchEvent(new Event(EVENT));
  };
  return [mode, set];
}

/** Dark / Light / System. Place it in Settings › Preferences. */
export function ModeSwitch({ className }: { className?: string }) {
  const [mode, setMode] = useColourMode();
  return (
    <Segmented<ColourMode>
      label="Colour mode"
      className={className}
      value={mode}
      onChange={setMode}
      options={[
        { value: "dark", label: "Dark" },
        { value: "light", label: "Light" },
        { value: "system", label: "System" },
      ]}
    />
  );
}
