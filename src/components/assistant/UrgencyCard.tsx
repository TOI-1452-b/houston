"use client";
import { useMemo, useState, useTransition } from "react";
import { Trash2 } from "lucide-react";
import { ScrollArea } from "@/components/ui/layout";
import { useLoadMore } from "@/components/ui/LoadMoreList";
import { Card, Chip, PillButton, fieldClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { saveUrgencyAction, testUrgencyAction } from "@/server/assistant/actions";

type Settings = { basePrompt: string; threshold: number; model: "haiku" | "sonnet"; notifyMode: string };
type Rule = { id?: number; key: string; name: string; matchTerms: string; weight: number; active: boolean; deleted?: boolean };
type TestResult = Awaited<ReturnType<typeof testUrgencyAction>>;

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
  const [pending, start] = useTransition();
  const [testing, startTest] = useTransition();

  const dirty = useMemo(
    () => JSON.stringify({ s, rules }) !== JSON.stringify({ s: base.settings, rules: base.rules }),
    [s, rules, base],
  );
  const visible = rules.filter((r) => !r.deleted);
  const page = useLoadMore(visible, 20);
  const patchRule = (key: string, p: Partial<Rule>) => setRules((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));

  const addRule = () => {
    page.showAll(); // the new row is at the end
    setRules((rs) => [...rs, { key: `n${Date.now()}`, name: "", matchTerms: "", weight: 1, active: true }]);
  };

  const save = () =>
    start(async () => {
      const res = await saveUrgencyAction({
        settings: s,
        rules: rules.filter((r) => r.id || !r.deleted).map(({ id, name, matchTerms, weight, active, deleted }) => ({ id, name, matchTerms, weight, active, deleted })),
      });
      if (!res.ok) return setMsg({ tone: "accent", text: res.error });
      setMsg({ tone: "ok", text: "Saved" });
      const kept = rules.filter((r) => !r.deleted);
      setBase({ settings: s, rules: kept });
      setRules(kept);
    });

  const runTest = () =>
    startTest(async () => {
      setTest(await testUrgencyAction({ threshold: s.threshold, rules: visible.map(({ name, matchTerms, weight, active }) => ({ name, matchTerms, weight, active })) }));
    });

  return (
    <Card id="rules" aria-label="Urgency engine" className="flex-[3_1_540px] scroll-mt-6 gap-7">
      <div className="flex flex-col gap-1.5">
        <div className="flex items-center justify-between gap-3">
          <span className="lbl text-text">Urgency engine</span>
          {msg && !dirty && <Chip tone={msg.tone}>{msg.text}</Chip>}
          {dirty && <Chip tone="muted">Unsaved changes</Chip>}
        </div>
        <p className="text-muted m-0 max-w-[60ch]">
          Every new item gets a score from 0 to 100 based on this prompt and your rules. Items above the threshold appear at the top of the overview.
        </p>
      </div>

      <label className="flex flex-col gap-2">
        <span className="lbl">Base prompt</span>
        <textarea
          rows={5}
          value={s.basePrompt}
          onChange={(e) => setS({ ...s, basePrompt: e.target.value })}
          className="bg-ground border-line text-text focus:border-border-strong resize-y rounded-2xl border p-4 text-sm leading-[1.7] outline-none"
        />
      </label>

      <div className="flex flex-col">
        <div className="grid grid-cols-[minmax(0,1fr)_70px_40px_28px] gap-4 pb-2.5">
          <span className="lbl">Rule</span>
          <span className="lbl">Weight</span>
          <span className="lbl">On</span>
          <span />
        </div>
        <ScrollArea maxHeight={230} label="Urgency rules" className="pb-5">
          {visible.length === 0 && <p className="text-muted border-line border-t py-4 text-sm">No rules yet. Add one to weight topics you care about.</p>}
          {page.visible.map((r) => (
            <div key={r.key} className="border-line grid grid-cols-[minmax(0,1fr)_70px_40px_28px] items-center gap-4 border-t py-3">
              <span className="flex min-w-0 flex-col gap-0.5">
                <input
                  aria-label="Rule name"
                  placeholder="Rule name"
                  value={r.name}
                  onChange={(e) => patchRule(r.key, { name: e.target.value })}
                  className="text-text placeholder:text-faint focus:bg-inner rounded-md bg-transparent px-1 -mx-1 outline-none"
                />
                <input
                  aria-label="Match terms (comma separated)"
                  placeholder="match terms, comma separated"
                  value={r.matchTerms}
                  onChange={(e) => patchRule(r.key, { matchTerms: e.target.value })}
                  className="text-muted placeholder:text-faint focus:bg-inner rounded-md bg-transparent px-1 -mx-1 font-mono text-[11px] outline-none"
                />
              </span>
              <span className="flex items-center font-mono text-[13px]">
                ×
                <input
                  aria-label="Weight"
                  type="number"
                  step={0.1}
                  min={0.1}
                  max={5}
                  value={r.weight}
                  onChange={(e) => patchRule(r.key, { weight: Number(e.target.value) })}
                  className="focus:bg-inner w-12 rounded-md bg-transparent px-1 outline-none"
                />
              </span>
              <input
                type="checkbox"
                aria-label="Rule active"
                checked={r.active}
                onChange={(e) => patchRule(r.key, { active: e.target.checked })}
                className="accent-text h-4 w-4"
              />
              <button
                type="button"
                aria-label={`Delete rule ${r.name}`}
                onClick={() => patchRule(r.key, { deleted: true })}
                className="text-faint hover:text-accent grid h-7 w-7 cursor-pointer place-items-center rounded-full"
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
          <span className="lbl">Threshold · {s.threshold}</span>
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
          <select value={s.model} onChange={(e) => setS({ ...s, model: e.target.value as Settings["model"] })} className={fieldClass}>
            <option value="haiku">Claude Haiku · fast</option>
            <option value="sonnet">Claude Sonnet · better reasons</option>
          </select>
        </label>
        <label className="flex flex-[1_1_180px] flex-col gap-1.5">
          <span className="lbl">Notify</span>
          <select value={s.notifyMode} onChange={(e) => setS({ ...s, notifyMode: e.target.value })} className={fieldClass}>
            <option value="push_90">Push at 90+</option>
            <option value="digest">Daily digest</option>
            <option value="off">Off</option>
          </select>
        </label>
      </div>

      {test && (
        <div className="bg-inner flex flex-col gap-3 rounded-2xl p-4" role="status">
          <span className="lbl">Last 24 h · {test.total} items{test.unscored ? ` · ${test.unscored} not scored yet` : ""}</span>
          <div className="flex flex-wrap gap-6">
            {(["urgent", "important", "normal"] as const).map((t) => (
              <span key={t} className="flex flex-col">
                <span className={cn("big text-[32px]", t === "urgent" && "text-accent")}>{test.draft[t]}</span>
                <span className="lbl">
                  {t}
                  {test.draft[t] !== test.current[t] && <span className="text-faint normal-case"> · now {test.current[t]}</span>}
                </span>
              </span>
            ))}
          </div>
          {test.rules.length > 0 && (
            <span className="text-muted text-xs">
              Rule matches: {test.rules.map((r) => `${r.name || "new rule"} ${r.matches}`).join(" · ")}
            </span>
          )}
        </div>
      )}

      <div className="mt-auto flex flex-wrap items-center gap-2">
        <PillButton type="button" onClick={runTest} disabled={testing}>
          {testing ? "Testing…" : "Test on last 24 h"}
        </PillButton>
        <PillButton type="button" variant="primary" onClick={save} disabled={!dirty || pending}>
          {pending ? "Saving…" : "Save changes"}
        </PillButton>
        {msg?.tone === "accent" && <span className="text-accent text-sm">{msg.text}</span>}
      </div>
    </Card>
  );
}
