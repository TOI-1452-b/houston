"use client";
// Settings › News: Rules (boost / mute keywords), AI scoring and a preview on the last 24 h.
// One draft for all three cards, saved by the settings modal's "Save changes" (⌘S).
import { useMemo, useState, useTransition } from "react";
import { Plus, Trash2 } from "lucide-react";
import { Segmented, Toggle } from "@/components/ui/controls";
import { ScrollArea } from "@/components/ui/layout";
import { Card, Chip, Field, PillButton, ScoreBadge, fieldClass } from "@/components/ui/primitives";
import { TileTitle } from "@/components/ui/tile";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { useSectionSave } from "@/components/settings/save-context";
import { cn } from "@/lib/cn";
import { previewNewsRulesAction, saveNewsRulesAction } from "@/server/news/settings-actions";
import type { TestResult } from "@/server/news/scoring";
import { STRENGTHS, strengthFor, type Strength } from "@/server/news/scoring-core";

type Category = "tech" | "yc" | "world" | "research";
type Kind = "boost" | "mute";
type Settings = { basePrompt: string; threshold: number; model: "haiku" | "sonnet"; notifyMode: string; dailyLimit: number };
export type RuleRow = {
  id: number;
  name: string;
  matchTerms: string;
  kind: string;
  weight: number;
  active: boolean;
  scopeCategory: string | null;
  scopeSourceId: number | null;
};
type Draft = Omit<RuleRow, "id" | "kind" | "scopeCategory"> & {
  id?: number;
  key: string;
  kind: Kind;
  scopeCategory: Category | null;
  deleted?: boolean;
};
type Status = { enabled: boolean; usedToday: number; dailyLimit: number; queued: number };

const CAT_LABEL: Record<Category, string> = { tech: "Tech", yc: "Y Combinator", world: "World", research: "Research" };
const STRENGTH_LABEL: Record<Strength, string> = { low: "Low boost", normal: "Normal boost", high: "High boost" };
const TIER_LABEL = { urgent: "Urgent", important: "Important", normal: "Normal" } as const;
const num = new Intl.NumberFormat("en");
const inlineInput =
  "placeholder:text-faint hover:bg-inner focus:bg-inner rounded-chip -mx-1 min-w-0 bg-transparent px-1 transition-colors duration-150";
const smallSelect = "bg-inner border-border text-text hover:border-border-strong rounded-inner h-8 border px-2.5 text-[12px] transition-colors duration-150";

const toDraft = (r: RuleRow): Draft => ({
  ...r,
  key: `r${r.id}`,
  kind: r.kind === "mute" ? "mute" : "boost",
  scopeCategory: (r.scopeCategory as Category | null) ?? null,
});

const scopeValue = (r: Pick<Draft, "scopeCategory" | "scopeSourceId">) =>
  r.scopeSourceId != null ? `s:${r.scopeSourceId}` : r.scopeCategory ? `c:${r.scopeCategory}` : "all";

export function NewsRulesForm({
  settings: initialSettings,
  rules: initialRules,
  sources,
  status,
}: {
  settings: Settings;
  rules: RuleRow[];
  sources: { id: number; name: string }[];
  status: Status;
}) {
  const [base, setBase] = useState({ s: initialSettings, rules: initialRules.map(toDraft) });
  const [s, setS] = useState(initialSettings);
  const [rules, setRules] = useState<Draft[]>(() => initialRules.map(toDraft));
  const [preview, setPreview] = useState<TestResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [previewing, startPreview] = useTransition();

  const dirty = useMemo(() => JSON.stringify({ s, rules }) !== JSON.stringify(base), [s, rules, base]);
  const visible = rules.filter((r) => !r.deleted);
  const patch = (key: string, p: Partial<Draft>) => {
    setRules((rs) => rs.map((r) => (r.key === key ? { ...r, ...p } : r)));
    setPreview(null);
  };
  const setSetting = (p: Partial<Settings>) => {
    setS((cur) => ({ ...cur, ...p }));
    setPreview(null);
  };
  const addRule = (kind: Kind) =>
    setRules((rs) => [
      ...rs,
      { key: `n${Date.now()}`, name: "", matchTerms: "", kind, weight: STRENGTHS.normal, active: true, scopeCategory: null, scopeSourceId: null },
    ]);

  const payload = () => ({
    settings: s,
    rules: rules
      .filter((r) => r.id || !r.deleted)
      .map(({ id, name, matchTerms, kind, weight, active, scopeCategory, scopeSourceId, deleted }) => ({
        id,
        name,
        matchTerms,
        kind,
        weight,
        active,
        scopeCategory,
        scopeSourceId,
        deleted,
      })),
  });

  const persist = async (): Promise<string | void> => {
    const res = await saveNewsRulesAction(payload());
    if (!res.ok) {
      setError(res.error);
      return res.error;
    }
    setError(null);
    // New rules get their DB id, so the next save updates them instead of adding them again.
    const ids = [...(res.data?.addedIds ?? [])];
    const kept = rules.filter((r) => !r.deleted).map((r) => (r.id ? r : { ...r, id: ids.shift() }));
    setBase({ s, rules: kept });
    setRules(kept);
  };
  useSectionSave("news:rules", dirty, persist);

  const runPreview = (allowModel: boolean) =>
    startPreview(async () => {
      const res = await previewNewsRulesAction(payload(), allowModel);
      if (res.ok) {
        setPreview(res.data ?? null);
        setError(null);
      } else setError(res.error);
    });

  const budgetLeft = Math.max(0, s.dailyLimit - status.usedToday);

  return (
    <>
      <Card id="news-rules" aria-label="Rules" className="scroll-mt-6 gap-5">
        <div className="flex flex-col gap-1.5">
          <div className="flex min-h-7 items-center justify-between gap-3">
            <TileTitle>Rules</TileTitle>
            {dirty && <Chip tone="muted">Unsaved changes</Chip>}
          </div>
          <p className="text-muted m-0 max-w-[62ch] text-[13px] leading-relaxed">
            Keywords are matched against each story&apos;s title and summary. A boost raises the AI score of matching
            stories. A mute keeps them in the feed but never marks them urgent, and they don&apos;t use AI budget.
          </p>
        </div>

        <ScrollArea maxHeight={360} label="Rules" className="flex flex-col">
          {visible.length === 0 && (
            <p className="text-muted border-line border-t py-4 text-sm">No rules yet. Add a boost for topics you care about.</p>
          )}
          {visible.map((r) => {
            const strength = strengthFor(r.weight);
            const label = r.name || "New rule";
            return (
              <div key={r.key} className={cn("border-line flex flex-col gap-2 border-t py-3", !r.active && "opacity-60")}>
                <div className="flex items-center gap-3">
                  <input
                    aria-label="Rule name"
                    placeholder="Rule name"
                    value={r.name}
                    onChange={(e) => patch(r.key, { name: e.target.value })}
                    className={cn(inlineInput, "text-text flex-1 text-[14px]")}
                  />
                  <Segmented
                    size="sm"
                    label={`${label}: boost or mute`}
                    value={r.kind}
                    onChange={(kind) => patch(r.key, { kind })}
                    options={[
                      { value: "boost", label: "Boost" },
                      { value: "mute", label: "Mute" },
                    ]}
                  />
                  <Toggle hideLabel label={`${label} on`} checked={r.active} onChange={(active) => patch(r.key, { active })} className="shrink-0" />
                  <button
                    type="button"
                    aria-label={`Delete rule ${label}`}
                    onClick={() => patch(r.key, { deleted: true })}
                    className="text-faint hover:text-bad hover:bg-card-hover rounded-inner grid h-8 w-8 shrink-0 cursor-pointer place-items-center transition-colors duration-150"
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    aria-label={`${label}: keywords, comma separated`}
                    placeholder="keywords, comma separated"
                    value={r.matchTerms}
                    onChange={(e) => patch(r.key, { matchTerms: e.target.value })}
                    className={cn(inlineInput, "text-muted basis-full text-[13px] sm:min-w-[200px] sm:flex-1 sm:basis-0")}
                  />
                  {r.kind === "boost" ? (
                    <select
                      aria-label={`${label}: strength`}
                      value={strength}
                      onChange={(e) => patch(r.key, { weight: STRENGTHS[e.target.value as Strength] })}
                      className={smallSelect}
                    >
                      {(Object.keys(STRENGTHS) as Strength[]).map((k) => (
                        <option key={k} value={k}>
                          {STRENGTH_LABEL[k]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className="text-muted px-1 text-[12px]">Never urgent</span>
                  )}
                  <select
                    aria-label={`${label}: applies to`}
                    value={scopeValue(r)}
                    onChange={(e) => {
                      const v = e.target.value;
                      patch(r.key, {
                        scopeCategory: v.startsWith("c:") ? (v.slice(2) as Category) : null,
                        scopeSourceId: v.startsWith("s:") ? Number(v.slice(2)) : null,
                      });
                    }}
                    className={cn(smallSelect, "max-w-[180px]")}
                  >
                    <option value="all">All sources</option>
                    <optgroup label="Category">
                      {(Object.keys(CAT_LABEL) as Category[]).map((c) => (
                        <option key={c} value={`c:${c}`}>
                          {CAT_LABEL[c]}
                        </option>
                      ))}
                    </optgroup>
                    {sources.length > 0 && (
                      <optgroup label="Source">
                        {sources.map((src) => (
                          <option key={src.id} value={`s:${src.id}`}>
                            {src.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
              </div>
            );
          })}
        </ScrollArea>
        <div className="flex flex-wrap gap-2">
          <PillButton size="sm" type="button" onClick={() => addRule("boost")}>
            <Plus size={14} aria-hidden /> Add boost
          </PillButton>
          <PillButton size="sm" type="button" variant="ghost" onClick={() => addRule("mute")}>
            <Plus size={14} aria-hidden /> Add mute
          </PillButton>
        </div>
      </Card>

      <Card id="news-ai" aria-label="AI scoring" className="scroll-mt-6 gap-6">
        <div className="flex flex-col gap-1.5">
          <div className="flex min-h-7 items-center justify-between gap-3">
            <TileTitle>AI scoring</TileTitle>
            {status.enabled ? (
              <Chip tone="ok" dot>
                On
              </Chip>
            ) : (
              <Chip tone="muted">Off</Chip>
            )}
          </div>
          <p className="text-muted m-0 max-w-[62ch] text-[13px] leading-relaxed">
            Claude gives every new story a score from 0 to 100, a one-line summary and a short reason.
            {status.enabled ? (
              <>
                {" "}
                <span className="num font-mono">{num.format(status.usedToday)}</span> of{" "}
                <span className="num font-mono">{num.format(s.dailyLimit)}</span> stories scored today
                {status.queued > 0 && (
                  <>
                    , <span className="num font-mono">{num.format(status.queued)}</span> waiting
                  </>
                )}
                .
              </>
            ) : (
              <>
                {" "}
                It needs an Anthropic API key.{" "}
                <SettingsLink to="email.anthropic" className="text-text-soft hover:text-text underline underline-offset-2">
                  Add API key
                </SettingsLink>
              </>
            )}
          </p>
        </div>

        <Field label="What matters to you" hint="Sent to Claude with every batch. Say who you are and what needs action from you.">
          <textarea
            rows={4}
            value={s.basePrompt}
            onChange={(e) => setSetting({ basePrompt: e.target.value })}
            className="bg-inner border-border text-text placeholder:text-faint hover:border-border-strong rounded-inner resize-y border p-3 text-[14px] leading-[1.6] transition-colors duration-150"
          />
        </Field>

        <div className="grid grid-cols-1 gap-x-6 gap-y-5 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="lbl">
              Urgent from score <span className="num font-mono">{s.threshold}</span>
            </span>
            <input
              type="range"
              min={50}
              max={100}
              value={s.threshold}
              onChange={(e) => setSetting({ threshold: Number(e.target.value) })}
              className="accent-accent mt-2"
            />
            <span className="text-muted text-xs">Stories from 60 up to this score count as important.</span>
          </label>
          <Field label="Model">
            <select value={s.model} onChange={(e) => setSetting({ model: e.target.value as Settings["model"] })} className={fieldClass}>
              <option value="haiku">Claude Haiku, fast and cheap</option>
              <option value="sonnet">Claude Sonnet, better reasons</option>
            </select>
          </Field>
          <Field label="Daily budget" hint={`Stories scored per day. ${num.format(budgetLeft)} left today.`}>
            <input
              type="number"
              inputMode="numeric"
              min={0}
              max={10000}
              step={50}
              value={s.dailyLimit}
              onChange={(e) => setSetting({ dailyLimit: Math.max(0, Math.round(Number(e.target.value) || 0)) })}
              className={fieldClass}
            />
          </Field>
          <Field label="Notify me">
            <select value={s.notifyMode} onChange={(e) => setSetting({ notifyMode: e.target.value })} className={fieldClass}>
              <option value="push_90">Push for scores of 90 and up</option>
              <option value="digest">Daily digest</option>
              <option value="off">Off</option>
            </select>
          </Field>
        </div>
      </Card>

      <Card id="news-preview" aria-label="Preview" className="scroll-mt-6 gap-4">
        <div className="flex min-h-7 flex-wrap items-center justify-between gap-3">
          <TileTitle>Preview on the last 24 hours</TileTitle>
          <PillButton size="sm" type="button" onClick={() => runPreview(false)} disabled={previewing}>
            {previewing ? "Checking…" : preview ? "Refresh preview" : "Preview changes"}
          </PillButton>
        </div>
        {!preview && !error && (
          <p className="text-muted m-0 text-[13px]">See what your unsaved rules and threshold would mark as urgent. Nothing is saved.</p>
        )}
        {error && (
          <p role="alert" className="text-bad m-0 text-[13px]">
            {error}
          </p>
        )}
        {preview && <PreviewResult r={preview} onModel={() => runPreview(true)} busy={previewing} budgetLeft={budgetLeft} />}
      </Card>
    </>
  );
}

function PreviewResult({ r, onModel, busy, budgetLeft }: { r: TestResult; onModel: () => void; busy: boolean; budgetLeft: number }) {
  const notes = [
    r.muted ? `${num.format(r.muted)} muted` : null,
    r.unscored ? `${num.format(r.unscored)} not scored yet` : null,
  ].filter(Boolean);
  return (
    <div className="flex flex-col gap-4" role="status">
      <div className="flex flex-wrap gap-8">
        {(["urgent", "important", "normal"] as const).map((t) => (
          <span key={t} className="flex flex-col">
            <span className={cn("big text-[32px]", t === "urgent" && "text-accent-text")}>{r.counts[t]}</span>
            <span className="lbl">
              {TIER_LABEL[t]}
              {r.counts[t] !== r.current[t] && <span className="text-faint"> (now <span className="num font-mono">{r.current[t]}</span>)</span>}
            </span>
          </span>
        ))}
      </div>
      <span className="text-muted text-xs">
        {num.format(r.items)} stories{notes.length ? `, ${notes.join(", ")}` : ""}.{" "}
        {r.method === "model" ? "Scored again by Claude." : "Uses the stored AI scores, no AI call."}
      </span>
      {r.needsModel && r.method !== "model" && (
        <div className="bg-inner border-line rounded-inner flex flex-wrap items-center justify-between gap-3 border p-3.5 text-[13px]">
          <span className="text-text-soft">
            Your prompt, model or boost keywords changed, so these counts are only an estimate.
          </span>
          <PillButton size="sm" type="button" onClick={onModel} disabled={busy}>
            Score again with AI ({num.format(Math.min(budgetLeft, r.items - r.muted))} of budget)
          </PillButton>
        </div>
      )}
      {r.top.length > 0 && (
        <ul className="m-0 flex list-none flex-col p-0">
          {r.top.map((t) => (
            <li key={t.id} className="border-line flex items-center gap-3 border-t py-2.5">
              <ScoreBadge score={t.score} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[13px]" title={t.title}>
                  {t.title}
                </span>
                <span className="text-muted truncate text-xs">
                  {t.source}
                  {t.matchedRule ? `, rule "${t.matchedRule}"` : ""}
                </span>
              </span>
              <span className={cn("text-xs", t.tier === "urgent" ? "text-accent-text" : "text-muted")}>{TIER_LABEL[t.tier]}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
