"use client";
import { useEffect, useState } from "react";
import {
  applyTestResultAction,
  createPromptBoxAction,
  createSmartBoxAction,
  deleteBoxAction,
  previewRulesAction,
  reorderBoxesAction,
  saveMailSettings,
  testPromptBoxAction,
  updatePromptBoxAction,
  updateSmartBoxAction,
} from "@/app/(app)/mail/actions";
import type { RuleCondition } from "@/db/schema/mail";
import { CMP_LABELS, FIELD_CMPS, FIELD_LABELS, MY_ADDRESSES, VIP_LIST } from "@/server/mail/rules";
import { cn } from "@/lib/cn";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { SoftButton } from "../bits";
import { toast } from "../events";
import { Check, fld, InfoTip, Inner, SettingsCard, Switch } from "./controls";

export type BoxRow = {
  id: number;
  key: string | null;
  kind: "smart" | "prompt";
  name: string;
  icon: string;
  enabled: boolean;
  alsoShow: boolean;
  rules: RuleCondition[];
  prompt: string | null;
  accountIds: number[];
  description: string;
  count30: number;
};

type Acc = { id: number; address: string; label: string };

const NO_VALUE = new Set<RuleCondition["cmp"]>(["is_true", "is_false"]);

/* ---------- Smart boxes ---------- */

export function SmartBoxesSection({ boxes, accounts }: { boxes: BoxRow[]; accounts: Acc[] }) {
  const [order, setOrder] = useState(boxes.filter((b) => b.kind === "smart"));
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [drag, setDrag] = useState<number | null>(null);

  // New server data (after save / refresh) resets the local order.
  const [src, setSrc] = useState(boxes);
  if (src !== boxes) {
    setSrc(boxes);
    setOrder(boxes.filter((b) => b.kind === "smart"));
  }

  const persist = async (next: BoxRow[]) => {
    setOrder(next);
    const all = [...next, ...boxes.filter((b) => b.kind === "prompt")];
    const r = await reorderBoxesAction(all.map((b) => b.id));
    if (!r.ok) toast({ text: r.error, error: true });
  };
  const move = (from: number, to: number) => {
    if (to < 0 || to >= order.length || from === to) return;
    const next = [...order];
    const [x] = next.splice(from, 1);
    next.splice(to, 0, x);
    void persist(next);
  };

  return (
    <SettingsCard id="smart" label="Smart boxes">
      <div className="flex items-center justify-between gap-3">
        <span className="flex items-center gap-2">
          <span className="tile-title">Smart boxes and rules</span>
          <InfoTip label="How smart boxes work">
            A mail lands in the <b>first</b> box whose rules match (drag to reorder). Boxes with &quot;also show&quot;
            collect matching mail in addition. AND binds tighter than OR. Wildcards: <code>*</code>, several patterns
            separated by commas.
          </InfoTip>
        </span>
        <SoftButton onClick={() => setEditing("new")}>+ New smart box</SoftButton>
      </div>
      <ul className="m-0 flex list-none flex-col p-0" aria-label="Smart boxes in order">
        {order.map((b, i) => (
          <li
            key={b.id}
            draggable
            onDragStart={() => setDrag(i)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={() => drag != null && move(drag, i)}
            onDragEnd={() => setDrag(null)}
            className={cn("border-line flex flex-col border-t", drag === i && "opacity-50")}
          >
            <div className="flex items-center gap-3 py-2.5">
              <span className="text-faint cursor-grab select-none" aria-hidden="true">
                ⋮⋮
              </span>
              <span className="flex flex-col">
                <button
                  type="button"
                  aria-label={`Move ${b.name} up`}
                  disabled={i === 0}
                  onClick={() => move(i, i - 1)}
                  className="text-muted hover:text-text hover:bg-card-hover rounded-chip grid h-4 w-5 cursor-pointer place-items-center text-[10px] leading-none transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ▲
                </button>
                <button
                  type="button"
                  aria-label={`Move ${b.name} down`}
                  disabled={i === order.length - 1}
                  onClick={() => move(i, i + 1)}
                  className="text-muted hover:text-text hover:bg-card-hover rounded-chip grid h-4 w-5 cursor-pointer place-items-center text-[10px] leading-none transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-30"
                >
                  ▼
                </button>
              </span>
              <span className="w-[150px] shrink-0 truncate">{b.name}</span>
              <span className="text-muted min-w-0 flex-1 truncate text-[13px]" title={b.description}>
                {b.description}
                {b.alsoShow && <span className="text-faint"> (also shown elsewhere)</span>}
              </span>
              <span className="num text-text-soft w-8 shrink-0 text-right font-mono text-[12px]" title="Mails in the last 30 days">
                {b.count30}
              </span>
              <Switch
                checked={b.enabled}
                label={`${b.name} enabled`}
                onChange={async (v) => {
                  const r = await updateSmartBoxAction(b.id, { enabled: v });
                  if (!r.ok) toast({ text: r.error, error: true });
                }}
              />
              <SoftButton
                className="h-8 px-3"
                onClick={() => setEditing(editing === b.id ? null : b.id)}
                aria-expanded={editing === b.id}
              >
                Edit
              </SoftButton>
            </div>
            {editing === b.id && <SmartBoxEditor box={b} accounts={accounts} onDone={() => setEditing(null)} />}
          </li>
        ))}
      </ul>
      {editing === "new" && <SmartBoxEditor box={null} accounts={accounts} onDone={() => setEditing(null)} />}
    </SettingsCard>
  );
}

function SmartBoxEditor({ box, accounts, onDone }: { box: BoxRow | null; accounts: Acc[]; onDone: () => void }) {
  const [name, setName] = useState(box?.name ?? "");
  const [rules, setRules] = useState<RuleCondition[]>(
    box?.rules.length ? box.rules : [{ op: "IF", field: "sender", cmp: "contains", value: "" }],
  );
  const [alsoShow, setAlsoShow] = useState(box?.alsoShow ?? false);
  const [preview, setPreview] = useState<{
    count: number;
    sample: { id: number; from: string; subject: string }[];
  } | null>(null);
  const [busy, setBusy] = useState(false);

  // Live preview while editing (debounced).
  useEffect(() => {
    const t = setTimeout(async () => {
      const r = await previewRulesAction(rules);
      if (r.ok && r.data) setPreview(r.data);
    }, 400);
    return () => clearTimeout(t);
  }, [rules]);

  const set = (i: number, patch: Partial<RuleCondition>) =>
    setRules((rs) =>
      rs.map((r, j) => {
        if (j !== i) return r;
        const next = { ...r, ...patch };
        if (patch.field && !FIELD_CMPS[patch.field].includes(next.cmp)) next.cmp = FIELD_CMPS[patch.field][0];
        if (NO_VALUE.has(next.cmp)) delete next.value;
        return next;
      }),
    );

  const save = async () => {
    if (!name.trim()) return toast({ text: "Give the box a name.", error: true });
    setBusy(true);
    const r = box
      ? await updateSmartBoxAction(box.id, { name: name.trim(), rules, alsoShow })
      : await createSmartBoxAction({ name: name.trim(), rules, alsoShow });
    setBusy(false);
    if (!r.ok) return toast({ text: r.error, error: true });
    toast({ text: box ? "Box saved. Recent mail is being re-sorted." : "Box created" });
    onDone();
  };

  return (
    <Inner className="mb-3 gap-3">
      <span className="lbl">{box ? `Editing ${box.name}` : "New smart box"}</span>
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        placeholder="Box name"
        aria-label="Box name"
        className={cn(fld, "max-w-[280px]")}
      />
      {rules.map((c, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2">
          {i === 0 ? (
            <span className="text-muted w-[68px] text-[12px]">If</span>
          ) : (
            <select
              aria-label="Join"
              value={c.op}
              onChange={(e) => set(i, { op: e.target.value as RuleCondition["op"] })}
              className={cn(fld, "w-[68px] px-2 text-[12px]")}
            >
              <option value="AND">AND</option>
              <option value="OR">OR</option>
            </select>
          )}
          <select
            aria-label="Field"
            value={c.field}
            onChange={(e) => set(i, { field: e.target.value as RuleCondition["field"] })}
            className={fld}
          >
            {Object.entries(FIELD_LABELS).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <select
            aria-label="Operator"
            value={c.cmp}
            onChange={(e) => set(i, { cmp: e.target.value as RuleCondition["cmp"] })}
            className={fld}
          >
            {FIELD_CMPS[c.field].map((k) => (
              <option key={k} value={k}>
                {CMP_LABELS[k]}
              </option>
            ))}
          </select>
          {!NO_VALUE.has(c.cmp) &&
            (c.field === "account" ? (
              <select
                aria-label="Account"
                value={c.value ?? ""}
                onChange={(e) => set(i, { value: e.target.value })}
                className={cn(fld, "flex-[1_1_160px]")}
              >
                <option value="">Pick an account</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.address}>
                    {a.address}
                  </option>
                ))}
              </select>
            ) : (
              <input
                aria-label="Value"
                value={c.value ?? ""}
                onChange={(e) => set(i, { value: e.target.value })}
                list={
                  c.field === "recipient" || c.field === "recipient_any" || c.field === "sender"
                    ? "mail-rule-values"
                    : undefined
                }
                placeholder={placeholderFor(c)}
                className={cn(fld, "flex-[1_1_160px]")}
              />
            ))}
          {rules.length > 1 && (
            <button
              type="button"
              aria-label="Remove condition"
              onClick={() =>
                setRules((rs) => rs.filter((_, j) => j !== i).map((r, j) => (j === 0 ? { ...r, op: "IF" } : r)))
              }
              className="text-muted hover:text-text hover:bg-card-hover rounded-inner grid h-8 w-8 cursor-pointer place-items-center transition-colors duration-150"
            >
              ×
            </button>
          )}
        </div>
      ))}
      <datalist id="mail-rule-values">
        <option value={MY_ADDRESSES} />
        <option value={VIP_LIST} />
      </datalist>
      <div className="flex flex-wrap items-center gap-3">
        <SoftButton
          className="h-8 px-3"
          onClick={() => setRules((rs) => [...rs, { op: "AND", field: "subject", cmp: "contains", value: "" }])}
        >
          + Condition
        </SoftButton>
        <Check checked={alsoShow} onChange={setAlsoShow}>
          Also show (mail can be in this box and another one)
        </Check>
      </div>
      <p className="text-muted m-0 text-[12px]" role="status">
        {preview ? `Matches ${preview.count} mails in the last 30 days` : "Counting…"}
        {preview?.sample.length
          ? `, for example ${preview.sample
              .slice(0, 3)
              .map((s) => `${s.from} (${s.subject})`)
              .join("; ")}`
          : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <SoftButton primary disabled={busy} onClick={() => void save()}>
          {box ? "Save box" : "Create box"}
        </SoftButton>
        <SoftButton onClick={onDone}>Cancel</SoftButton>
        {box && box.key !== "focus" && (
          <SoftButton
            className="bg-bad-soft border-bad/40 text-bad hover:bg-bad/15 ml-auto"
            onClick={async () => {
              if (!window.confirm(`Delete the box "${box.name}"? Mail stays where it is.`)) return;
              const r = await deleteBoxAction(box.id);
              if (!r.ok) toast({ text: r.error, error: true });
              else onDone();
            }}
          >
            Delete box
          </SoftButton>
        )}
      </div>
    </Inner>
  );
}

function placeholderFor(c: RuleCondition): string {
  switch (c.field) {
    case "header":
      return c.cmp === "is_missing" || c.cmp === "is_present" ? "List-Unsubscribe" : "X-Mailer: *Mailchimp*";
    case "domain":
      return "example.com, *.example.org";
    case "age_days":
      return "2";
    case "recipient":
    case "recipient_any":
      return MY_ADDRESSES;
    default:
      return c.cmp.includes("matches") ? "*invoice*, *receipt*" : "text";
  }
}

/* ---------- Prompt boxes ---------- */

type TestResult = {
  tested: number;
  matches: { id: number; subject: string; from: string; reason: string }[];
  ms: number;
};

export function PromptBoxesSection({
  boxes,
  accounts,
  enabled,
  ai,
}: {
  boxes: BoxRow[];
  accounts: Acc[];
  enabled: boolean;
  ai: boolean;
}) {
  const prompts = boxes.filter((b) => b.kind === "prompt");
  const [adding, setAdding] = useState(false);
  return (
    <SettingsCard id="ai" label="Prompt boxes">
      <div className="flex items-center gap-3.5">
        <span className="flex flex-1 flex-col">
          <span className="text-[15px] font-medium">✦ Group mail by prompts</span>
          <span className="text-muted text-[13px]">
            Describe a box in your own words. Claude sorts new mail into it. Off by default.
          </span>
        </span>
        <Switch
          checked={enabled}
          label="Enable prompt boxes"
          onChange={async (v) => {
            const r = await saveMailSettings({ promptBoxesEnabled: v });
            if (!r.ok) toast({ text: r.error, error: true });
          }}
        />
      </div>
      {!ai && (
        <p className="text-accent-text m-0 text-[13px]">
          Needs your Anthropic API key:{" "}
          <SettingsLink to="email.anthropic" className="underline underline-offset-2">
            add it in Email and API keys
          </SettingsLink>
          .
        </p>
      )}
      {prompts.map((b) => (
        <PromptBoxEditor key={b.id} box={b} accounts={accounts} />
      ))}
      {adding ? (
        <PromptBoxEditor box={null} accounts={accounts} onDone={() => setAdding(false)} />
      ) : (
        <SoftButton className="self-start" onClick={() => setAdding(true)}>
          + New prompt box
        </SoftButton>
      )}
      <span className="text-faint text-[12px]">
        Only sender, subject and the first 500 characters are sent to Claude. Excluded accounts are never sent. Daily
        cost limit is shared with the urgency engine.
      </span>
    </SettingsCard>
  );
}

function PromptBoxEditor({ box, accounts, onDone }: { box: BoxRow | null; accounts: Acc[]; onDone?: () => void }) {
  const [name, setName] = useState(box?.name ?? "");
  const [prompt, setPrompt] = useState(box?.prompt ?? "");
  const [accIds, setAccIds] = useState<number[]>(box?.accountIds ?? []);
  const [test, setTest] = useState<TestResult | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const dirty = !box || name !== box.name || prompt !== (box.prompt ?? "") || accIds.join() !== box.accountIds.join();

  const runTest = async () => {
    if (!prompt.trim()) return toast({ text: "Describe the box first.", error: true });
    setBusy("test");
    const r = await testPromptBoxAction({ name: name || "Box", prompt, accountIds: accIds, boxId: box?.id });
    setBusy(null);
    if (!r.ok) return toast({ text: r.error, error: true });
    setTest(r.data as TestResult);
  };

  const save = async () => {
    if (!name.trim() || !prompt.trim()) return toast({ text: "Name and description are required.", error: true });
    setBusy("save");
    const r = box
      ? await updatePromptBoxAction(box.id, { name: name.trim(), prompt: prompt.trim(), accountIds: accIds })
      : await createPromptBoxAction({ name: name.trim(), prompt: prompt.trim(), accountIds: accIds });
    if (r.ok && test) {
      const id = box?.id ?? (r.data as { id: number } | undefined)?.id;
      if (id)
        await applyTestResultAction(
          id,
          test.matches.map((m) => ({ id: m.id, reason: m.reason })),
        );
    }
    setBusy(null);
    if (!r.ok) return toast({ text: r.error, error: true });
    toast({ text: test ? `Saved. ${test.matches.length} mails from the test were sorted in.` : "Saved" });
    onDone?.();
  };

  const toggleAcc = (id: number) => setAccIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  return (
    <Inner className="gap-2.5">
      <div className="flex items-center justify-between gap-3">
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          aria-label="Box name"
          placeholder="Box name"
          className={cn(fld, "w-[220px] max-w-full")}
        />
        <span className="flex items-center gap-2">
          {box && (
            <span className="text-muted text-[12px]">
              <span className="num font-mono">{box.count30}</span> in 30 days
            </span>
          )}
          {box && (
            <Switch
              checked={box.enabled}
              label={`${box.name} enabled`}
              onChange={async (v) => {
                const r = await updatePromptBoxAction(box.id, { enabled: v });
                if (!r.ok) toast({ text: r.error, error: true });
              }}
            />
          )}
        </span>
      </div>
      <textarea
        rows={2}
        aria-label="Prompt"
        value={prompt}
        onChange={(e) => setPrompt(e.target.value)}
        placeholder="Anything about M&A deals, due diligence, data rooms, advisors or NDAs"
        className={cn(fld, "resize-y leading-relaxed")}
      />
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted text-[12px]">Accounts</span>
        <button
          type="button"
          onClick={() => setAccIds([])}
          aria-pressed={accIds.length === 0}
          className={cn(
            "rounded-chip h-7 cursor-pointer border px-2 text-[12px] font-medium transition-colors duration-150",
            accIds.length === 0 ? "bg-accent-soft border-accent/50 text-text" : "bg-card border-border text-text-soft hover:border-border-strong",
          )}
        >
          All
        </button>
        {accounts.map((a) => (
          <button
            key={a.id}
            type="button"
            onClick={() => toggleAcc(a.id)}
            aria-pressed={accIds.includes(a.id)}
            className={cn(
              "rounded-chip h-7 cursor-pointer border px-2 text-[12px] font-medium transition-colors duration-150",
              accIds.includes(a.id) ? "bg-accent-soft border-accent/50 text-text" : "bg-card border-border text-text-soft hover:border-border-strong",
            )}
          >
            {a.address}
          </button>
        ))}
        <span className="ml-auto flex gap-1.5">
          <SoftButton className="h-8 px-3" disabled={!!busy} onClick={() => void runTest()}>
            {busy === "test" ? "Testing…" : "Test on last 30 days"}
          </SoftButton>
          {(dirty || test) && (
            <SoftButton primary className="h-8 px-3" disabled={!!busy} onClick={() => void save()}>
              {box ? "Save" : "Create"}
            </SoftButton>
          )}
          {box && (
            <SoftButton
              className="bg-bad-soft border-bad/40 text-bad hover:bg-bad/15 h-8 px-3"
              onClick={async () => {
                if (!window.confirm(`Delete the prompt box "${box.name}"?`)) return;
                const r = await deleteBoxAction(box.id);
                if (!r.ok) toast({ text: r.error, error: true });
              }}
            >
              Delete
            </SoftButton>
          )}
          {!box && onDone && <SoftButton onClick={onDone}>Cancel</SoftButton>}
        </span>
      </div>
      {test && (
        <div className="border-line flex flex-col gap-1 border-t pt-2">
          <span className="text-muted text-[12px]">
            <span className="num">{test.matches.length}</span> of <span className="num">{test.tested}</span> mails match (
            <span className="num font-mono">{(test.ms / 1000).toFixed(1)} s</span>). Not saved yet.
          </span>
          <ul className="m-0 flex max-h-[240px] list-none flex-col gap-1 overflow-y-auto overscroll-contain p-0 text-[13px]">
            {test.matches.slice(0, 50).map((m) => (
              <li key={m.id} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate">
                  <span className="text-text">{m.from}</span> {m.subject}
                </span>
                <span className="text-muted max-w-[45%] truncate text-[12px]" title={m.reason}>
                  {m.reason}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Inner>
  );
}
