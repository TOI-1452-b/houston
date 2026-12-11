// Owned by "cmdk-shortcuts". Settings › Keyboard shortcuts (docs/shortcuts.md): change, reset or turn
// off any shortcut; the same store as the ⌘K launcher.
import { getActiveModules } from "@/server/dashboard";
import { getOverridesSafe } from "@/server/shortcuts/service";
import { ShortcutSettings } from "@/components/shortcuts/ShortcutSettings";

export async function ShortcutsSection() {
  const [active, overrides] = await Promise.all([getActiveModules(), getOverridesSafe()]);
  return <ShortcutSettings active={[...active]} overrides={overrides} />;
}
