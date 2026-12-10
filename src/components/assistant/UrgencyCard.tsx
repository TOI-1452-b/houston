"use client";
import { useMemo, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { Toggle } from "@/components/ui/controls";
import { ScrollArea } from "@/components/ui/layout";
import { useLoadMore } from "@/components/ui/LoadMoreList";
import { Card, Chip, PillButton, fieldClass } from "@/components/ui/primitives";
import { TileTitle } from "@/components/ui/tile";
import { cn } from "@/lib/cn";
import { useSectionSave } from "@/components/settings/save-context";
import { saveUrgencyAction, testUrgencyAction } from "@/server/assistant/actions";
import { UI_LOCALE, formatWeight, parseWeight } from "./weight";

type Settings = { basePrompt: string; threshold: number; model: "haiku" | "sonnet"; notifyMode: string };
type Rule = {
  id?: number;
  key: string;
  name: string;
  matchTerms: string;
  weight: number;
  active: boolean;
  deleted?: boolean;
};
type TestResult = Awaited<ReturnType<typeof testUrgencyAction>>;

const countFmt = new Intl.NumberFormat(UI_LOCALE);
const RULE_GRID =
  "grid grid-cols-[minmax(0,1fr)_56px_40px_28px] gap-x-3 sm:grid-cols-[minmax(0,1fr)_70px_40px_28px] sm:gap-x-4";
const TIER_LABEL = { urgent: "Urgent", important: "Important", normal: "Normal" } as const;

function WeightInput({ value, onChange }: { value: number; onChange: (v: number) => void }) {
  const [draft, setDraft] = useState<string | null>(null);
  const commit = () => {
    if (draft == null) return;
    const n = parseWeight(draft);
    if (n != null) onChange(n);
    setDraft(null);
  };
  return (
    <span className="flex items-center font-mono text-[13px]">
      <span aria-hidden>×</span>
      <input
        aria-label="Weight, 0.1 to 5"
        type="text"
        inputMode="decimal"
        value={draft ?? formatWeight(value)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
          if (e.key === "Escape") setDraft(null);
          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
            e.preventDefault();
            const n = parseWeight(String(value + (e.key === "ArrowUp" ? 0.1 : -0.1)));
            if (n != null) onChange(n);
            setDraft(null);
          }
        }}
        className="num focus:bg-inner w-12 rounded-md bg-transparent px-1 outline-none"
      />
    </span>
  );
}

export function UrgencyCard({
  settings: initialSettings,
  rules: initialRules,
}: {
  settings: Settings;
  rules: { id: number; name: string; matchTerms: string; weight: number; active: boolean }[];
}) {
  const toRules = (rs: typeof initialRules): Rule[] => rs.map((r) => ({ ...r, key: `r${r.id}` }));
  const [base, setBase] = useState({ settings: initialSettings, rules: toRules(initialRules) });
  const [s, setS] = useState(initialSettings);
  const [rules, setRules] = useState<Rule[]>(() => toRules(initialRules));
  const [test, setTest] = useState<TestResult | null>(null);
  const [msg, setMsg] = useState<{ tone: "ok" | "accent"; text: string } | null>(null);
  const [testing, startTest] = useTransition();

  const dirty = useMemo(
    () => JSON.stringify({ s, rules }) !== JSON.stringify({ s: base.settings, rules: base.rules }),
    [s, rules, base],
  );
  const visible = rules.filter((r) => !r.deleted);
  const page = useLoadMore(visible, 20);
  const patchRule = (key: string, p: Partial<Rule>) =>
    setRules((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const addRule = () => {
    page.showAll(); // the new row is at the end
    setRules((rs) => [...rs, { key: `n${Date.now()}`, name: "", matchTerms: "", weight: 1, active: true }]);
  };

  // Saved by the settings modal's "Save changes" (and ⌘S); closing with unsaved rules asks first.
  const persist = async (): Promise<string | void> => {
    const res = await saveUrgencyAction({
      settings: s,
      rules: rules
        .filter((r) => r.id || !r.deleted)
        .map(({ id, name, matchTerms, weight, active, deleted }) => ({
          id,
          name,
          matchTerms,
          weight,
          active,
          deleted,
        })),
    });
    if (!res.ok) {
      setMsg({ tone: "accent", text: res.error });
      return res.error;
    }
    setMsg({ tone: "ok", text: "Saved" });
    const kept = rules.filter((r) => !r.deleted);
    setBase({ settings: s, rules: kept });
    setRules(kept);
  };
  useSectionSave("news:rules", dirty, persist);

  const runTest = () =>
    startTest(async () => {
      setTest(
        await testUrgencyAction({
          threshold: s.threshold,
          rules: visible.map(({ name, matchTerms, weight, active }) => ({ name, matchTerms, weight, active })),
        }),
      );
    });

  return (
    <Card id="news-rules" aria-label="Urgency engine" className="flex-[3_1_540px] scroll-mt-6 gap-7">
      <div className="flex flex-col gap-1.5">
        <div className="flex min-h-7 items-center justify-between gap-3">
          <TileTitle>Urgency engine</TileTitle>
          {msg && !dirty && <Chip tone={msg.tone}>{msg.text}</Chip>}
          {dirty && <Chip tone="muted">Unsaved changes</Chip>}
        </div>
        <p className="text-muted m-0 max-w-[60ch]">
          Every new item gets a score from 0 to 100 based on this prompt and your rules. Items above the threshold
          appear at the top of the overview.
        </p>
      </div>

      <div className="flex flex-col gap-2">
        <label htmlFor="urgency-base-prompt" className="lbl">
          Base prompt
        </label>
        <textarea
          id="urgency-base-prompt"
          rows={5}
          value={s.basePrompt}
          aria-describedby="urgency-base-prompt-meta"
          onChange={(e) => setS({ ...s, basePrompt: e.target.value })}
          className="bg-ground border-line text-text focus:border-border-strong resize-y rounded-2xl border p-4 text-sm leading-[1.7] outline-none"
        />
        <span id="urgency-base-prompt-meta" className="text-muted flex justify-between gap-3 text-xs">
          <span>{s.basePrompt !== base.settings.basePrompt ? "Edited, not saved yet" : "Saved"}</span>
          <span>
            <span className="num font-mono">{countFmt.format(s.basePrompt.length)}</span> characters
          </span>
        </span>
      </div>

      <div className="flex flex-col">
        <div className={cn(RULE_GRID, "pb-2.5")}>
          <span className="lbl">Rule</span>
          <span className="lbl">Weight</span>
          <span className="lbl">Active</span>
          <span />
        </div>
        <ScrollArea maxHeight={230} label="Urgency rules" className="pb-5">
          {visible.length === 0 && (
            <p className="text-muted border-line border-t py-4 text-sm">
              No rules yet. Add one to weight topics you care about.
            </p>
          )}
          {page.visible.map((r) => (
            // Phones: name on its own line, terms + controls below. From sm: one row, name and terms stacked.
            <div key={r.key} className={cn(RULE_GRID, "border-line items-center gap-y-1 border-t py-3")}>
              <input
                aria-label="Rule name"
                placeholder="Rule name"
                title={r.name || undefined}
                value={r.name}
                onChange={(e) => patchRule(r.key, { name: e.target.value })}
                className="text-text placeholder:text-faint focus:bg-inner col-span-4 -mx-1 min-w-0 rounded-md bg-transparent px-1 outline-none sm:col-span-1"
              />
              <input
                aria-label="Match terms (comma separated)"
                placeholder="match terms, comma separated"
                title={r.matchTerms || undefined}
                value={r.matchTerms}
                onChange={(e) => patchRule(r.key, { matchTerms: e.target.value })}
                className="text-muted placeholder:text-faint focus:bg-inner col-start-1 -mx-1 min-w-0 rounded-md bg-transparent px-1 font-mono text-[11px] outline-none sm:row-start-2"
              />
              <span className="sm:col-start-2 sm:row-span-2 sm:row-start-1">
                <WeightInput value={r.weight} onChange={(weight) => patchRule(r.key, { weight })} />
              </span>
              <Toggle
                hideLabel
                label={`${r.name || "New rule"} active`}
                checked={r.active}
                onChange={(active) => patchRule(r.key, { active })}
                className="sm:col-start-3 sm:row-span-2 sm:row-start-1"
              />
              <button
                type="button"
                aria-label={`Delete rule ${r.name}`}
                onClick={() => patchRule(r.key, { deleted: true })}
                className="text-faint hover:text-accent grid h-7 w-7 cursor-pointer place-items-center rounded-full sm:col-start-4 sm:row-span-2 sm:row-start-1"
              >
                <Trash2 size={14} aria-hidden />
              </button>
            </div>
          ))}
          {page.more}
        </ScrollArea>
        <PillButton size="sm" type="button" onClick={addRule} className="mt-3.5 self-start">
          + Add rule
        </PillButton>
      </div>

      <div className="flex flex-wrap gap-8">
        <label className="flex flex-[1_1_180px] flex-col gap-1.5">
          <span className="lbl">
            Threshold <span className="num font-mono">{s.threshold}</span>
          </span>
          <input
            type="range"
            min={50}
            max={100}
            value={s.threshold}
            onChange={(e) => setS({ ...s, threshold: Number(e.target.value) })}
            className="accent-accent mt-2"
          />
        </label>
        <label className="flex flex-[1_1_180px] flex-col gap-1.5">
          <span className="lbl">Model</span>
          <select
            value={s.model}
            onChange={(e) => setS({ ...s, model: e.target.value as Settings["model"] })}
            className={fieldClass}
          >
            <option value="haiku">Claude Haiku · fast</option>
            <option value="sonnet">Claude Sonnet · better reasons</option>
          </select>
        </label>
        <label className="flex flex-[1_1_180px] flex-col gap-1.5">
          <span className="lbl">Notify</span>
          <select
            value={s.notifyMode}
            onChange={(e) => setS({ ...s, notifyMode: e.target.value })}
            className={fieldClass}
          >
            <option value="push_90">Push at 90+</option>
            <option value="digest">Daily digest</option>
            <option value="off">Off</option>
          </select>
        </label>
      </div>

      {test && (
        <div className="bg-inner flex flex-col gap-3 rounded-2xl p-4" role="status">
          <span className="lbl">
            Last 24 h: {test.total} {test.total === 1 ? "item" : "items"}
          </span>
          {test.unscored > 0 && (
            <span className="text-muted -mt-2 text-xs">
              {test.unscored} not scored yet and left out of these counts.
            </span>
          )}
          <div className="flex flex-wrap gap-6">
            {(["urgent", "important", "normal"] as const).map((t) => (
              <span key={t} className="flex flex-col">
                <span className={cn("big text-[32px]", t === "urgent" && "text-accent")}>{test.draft[t]}</span>
                <span className="lbl">
                  {TIER_LABEL[t]}
                  {test.draft[t] !== test.current[t] && <span className="text-faint"> (now {test.current[t]})</span>}
                </span>
              </span>
            ))}
          </div>
          {test.rules.length > 0 && (
            <span className="text-muted text-xs">
              Rule matches: {test.rules.map((r) => `${r.name || "new rule"} ${r.matches}`).join(", ")}
            </span>
          )}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        <PillButton type="button" onClick={runTest} disabled={testing}>
          {testing ? "Testing…" : "Test on last 24 h"}
        </PillButton>
        {msg?.tone === "accent" && <span className="text-accent text-sm">{msg.text}</span>}
      </div>
    </Card>
  );
}
