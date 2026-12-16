"use client";
// MCP tool list (VITA-150, ux-rules 5.3): collapsed to a count per module; search or a module opens the names.
import { useId, useMemo, useState } from "react";
import { Search, X } from "lucide-react";
import { ScrollArea } from "@/components/ui/layout";
import { fieldClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { moduleById } from "@/lib/modules";

type Tool = { name: string; module: string; description: string };

// Tool groups without a page of their own get a plain name ("analytics" is labelled "Last 7 days" as a widget).
const GROUP_LABEL: Record<string, string> = { core: "General", analytics: "Analytics" };
const moduleLabel = (id: string) => GROUP_LABEL[id] ?? moduleById(id)?.label ?? id;

export function McpToolList({ tools }: { tools: Tool[] }) {
  const [query, setQuery] = useState("");
  const [module, setModule] = useState<string | null>(null);
  const listId = useId();

  const groups = useMemo(() => {
    const m = new Map<string, Tool[]>();
    for (const t of tools) m.set(t.module, [...(m.get(t.module) ?? []), t]);
    return [...m.entries()].map(([id, ts]) => ({ id, label: moduleLabel(id), tools: ts }));
  }, [tools]);

  const q = query.trim().toLowerCase();
  const open = q !== "" || module !== null;
  const shown = groups
    .filter((g) => module === null || g.id === module)
    .map((g) => ({
      ...g,
      tools: q
        ? g.tools.filter((t) => t.name.toLowerCase().includes(q) || t.description.toLowerCase().includes(q))
        : g.tools,
    }))
    .filter((g) => g.tools.length > 0);
  const matchCount = shown.reduce((n, g) => n + g.tools.length, 0);

  return (
    <section aria-label="Tools Claude can use" className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <span className="text-text text-[13px] font-medium">Tools Claude can use</span>
        <span className="text-muted text-xs">
          <span className="num font-mono">{tools.length}</span> tools in{" "}
          <span className="num font-mono">{groups.length}</span> modules
        </span>
      </div>

      <div className="relative">
        <Search
          size={14}
          aria-hidden
          className="text-faint pointer-events-none absolute top-1/2 left-3 -translate-y-1/2"
        />
        <input
          type="search"
          aria-label="Search tools"
          aria-controls={listId}
          placeholder="Search tools, e.g. calendar or delete…"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape" && query) {
              e.preventDefault();
              setQuery("");
            }
          }}
          className={cn(fieldClass, "w-full pl-8")}
        />
      </div>

      <div role="group" aria-label="Tools per module" className="flex flex-wrap gap-1.5">
        {groups.map((g) => {
          const selected = module === g.id;
          return (
            <button
              key={g.id}
              type="button"
              aria-pressed={selected}
              aria-label={`${g.label}, ${g.tools.length} ${g.tools.length === 1 ? "tool" : "tools"}`}
              aria-controls={listId}
              onClick={() => setModule(selected ? null : g.id)}
              className={cn(
                "rounded-chip inline-flex h-7 cursor-pointer items-center gap-1.5 border px-2.5 text-[12px] font-medium transition-[background-color,border-color,color] duration-150 ease-out",
                selected ? "bg-accent-soft border-accent/45 text-accent-text" : "bg-chip border-border text-muted hover:text-text hover:border-border-strong",
              )}
            >
              {g.label}
              <span className="num font-mono">{g.tools.length}</span>
            </button>
          );
        })}
      </div>

      <div id={listId}>
        {open && (
          <div className="bg-inner rounded-inner flex flex-col gap-2 p-3">
            <div className="flex items-center justify-between gap-3">
              <span className="text-muted text-xs" role="status">
                {matchCount === 0
                  ? "No tool matches. Try another word."
                  : `${matchCount} ${matchCount === 1 ? "tool" : "tools"}`}
              </span>
              <button
                type="button"
                onClick={() => {
                  setQuery("");
                  setModule(null);
                }}
                className="text-muted hover:text-text hover:bg-card-hover rounded-inner inline-flex h-7 cursor-pointer items-center gap-1 px-2 text-xs transition-colors duration-150"
              >
                <X size={12} aria-hidden />
                Collapse
              </button>
            </div>
            {matchCount > 0 && (
              <ScrollArea maxHeight={240} label="Matching tools">
                <div className="flex flex-col gap-3">
                  {shown.map((g) => (
                    <div key={g.id} className="flex flex-col gap-1">
                      {module === null && <span className="lbl">{g.label}</span>}
                      <ul className="m-0 flex list-none flex-col p-0">
                        {g.tools.map((t) => (
                          <li key={t.name} className="flex min-w-0 flex-col py-1">
                            <code className="text-text font-mono text-xs">{t.name}</code>
                            <span className="text-muted line-clamp-2 text-xs" title={t.description}>
                              {t.description}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ))}
                </div>
              </ScrollArea>
            )}
          </div>
        )}
      </div>
    </section>
  );
}
