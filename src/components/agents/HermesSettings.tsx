"use client";
// Settings › Hermes agents (VITA-154): on/off, address, API_SERVER_KEY (masked, replace / remove),
// Test connection (health, auth, feature flags, profile roster), per-profile keys, and the
// snippet that registers Houston as an MCP server in Hermes (Link 2).
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy } from "lucide-react";
import { Toggle } from "@/components/ui/controls";
import { Chip, PillButton, fieldClass } from "@/components/ui/primitives";
import { ErrorNote, OkNote } from "@/components/connections/Dialog";
import { SettingRow, SettingsBlock } from "@/components/settings/rows";
import { useSectionSave } from "@/components/settings/save-context";
import { cn } from "@/lib/cn";
import {
  removeHermesKeyAction,
  removeProfileKeyAction,
  saveProfileDescriptionAction,
  saveHermesAction,
  saveProfileKeyAction,
  setHermesEnabledAction,
  testHermesAction,
} from "@/server/agents/actions";
import type { ConnectionTest, HermesPublic } from "@/server/agents/config";
import { AgentMcpTokens } from "./AgentMcpTokens";

const DEFAULT_URL = "http://127.0.0.1:8642";

export function HermesSettings({ initial, mcpUrl }: { initial: HermesPublic; mcpUrl: string }) {
  const router = useRouter();
  const [cfg, setCfg] = useState(initial);
  const [url, setUrl] = useState(initial.baseUrl);
  const [key, setKey] = useState("");
  const [replacing, setReplacing] = useState(!initial.keyMask);
  const [test, setTest] = useState<ConnectionTest | null>(initial.lastTest);
  const [busy, setBusy] = useState<null | "test" | "save" | "toggle" | "remove">(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const dirty = url.trim() !== cfg.baseUrl || !!key.trim();

  async function save(): Promise<string | void> {
    setBusy("save");
    setError(null);
    const r = await saveHermesAction({ baseUrl: url, apiKey: key });
    setBusy(null);
    if (!r.ok) {
      setError(r.error);
      return r.error;
    }
    setCfg(r.data);
    setUrl(r.data.baseUrl);
    setKey("");
    setReplacing(!r.data.keyMask);
    setSaved(true);
    router.refresh();
  }
  useSectionSave("hermes:connection", dirty, save);

  async function runTest() {
    setBusy("test");
    setError(null);
    const r = await testHermesAction({ baseUrl: url, apiKey: key });
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setTest(r.data);
  }

  async function toggle(on: boolean) {
    setBusy("toggle");
    const r = await setHermesEnabledAction(on);
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setCfg(r.data);
    router.refresh();
  }

  async function removeKey() {
    if (!confirm("Remove the stored Hermes API key? Dispatch stops working until you add one again.")) return;
    setBusy("remove");
    const r = await removeHermesKeyAction();
    setBusy(null);
    if (!r.ok) return setError(r.error);
    setCfg(r.data);
    setReplacing(true);
    setTest(null);
  }

  const canEnable = !!cfg.keyMask;

  return (
    <div className="flex flex-col gap-6">
      <SettingsBlock
        id="hermes-connection"
        title="Hermes connection"
        description="The Hermes API server (hermes gateway with API_SERVER_ENABLED=true). Houston calls it server to server."
      >
        <Toggle
          checked={cfg.enabled && canEnable}
          onChange={(v) => void toggle(v)}
          disabled={busy === "toggle" || !canEnable}
          label="Dispatch agents to Hermes"
          description={
            canEnable
              ? "When off, Houston and Claude can't start, stop or list agents. Existing runs stay on their projects."
              : "Add the API key below first."
          }
        />
        <div className="flex flex-col">
          <SettingRow title="Address" description="Base URL of the gateway." htmlFor="hermes-url">
            <input
              id="hermes-url"
              className={cn(fieldClass, "sm:w-72")}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              placeholder={DEFAULT_URL}
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                setSaved(false);
              }}
            />
          </SettingRow>
          <SettingRow
            title="API key"
            description="API_SERVER_KEY from ~/.hermes/.env. It gives full tool access on that machine, so keep it tight."
            htmlFor={replacing ? "hermes-key" : undefined}
          >
            {replacing ? (
              <>
                <input
                  id="hermes-key"
                  className={cn(fieldClass, "sm:w-72")}
                  type="password"
                  autoComplete="off"
                  spellCheck={false}
                  placeholder={cfg.keyMask ? "New key" : "Paste API_SERVER_KEY"}
                  value={key}
                  onChange={(e) => {
                    setKey(e.target.value);
                    setSaved(false);
                  }}
                />
                {cfg.keyMask && (
                  <PillButton
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setKey("");
                      setReplacing(false);
                    }}
                  >
                    Cancel
                  </PillButton>
                )}
              </>
            ) : (
              <>
                <span className="num text-muted font-mono text-[12px]" aria-label="Stored key, masked">
                  {cfg.keyMask}
                </span>
                <PillButton type="button" size="sm" onClick={() => setReplacing(true)}>
                  Replace
                </PillButton>
                <PillButton type="button" size="sm" variant="ghost" onClick={() => void removeKey()} disabled={busy === "remove"}>
                  Remove
                </PillButton>
              </>
            )}
          </SettingRow>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <PillButton type="button" onClick={() => void runTest()} disabled={busy === "test" || !url.trim()}>
            {busy === "test" ? "Testing…" : "Test connection"}
          </PillButton>
          {dirty && <span className="text-muted text-[13px]">Test uses the values above; Save keeps them.</span>}
          {saved && !dirty && <span className="text-muted text-[13px]">Saved.</span>}
        </div>
        {error && <ErrorNote>{error}</ErrorNote>}
        {test && <TestResult t={test} />}
      </SettingsBlock>

      <ProfileKeys cfg={cfg} onChange={setCfg} />
      <AgentMcpTokens agents={["default", ...cfg.profileKeys.map((p) => p.profile)]} />
      <Link2Help mcpUrl={mcpUrl} />
    </div>
  );
}

function TestResult({ t }: { t: ConnectionTest }) {
  const when = new Date(t.at).toLocaleString();
  return (
    <div className="border-border bg-inner rounded-inner flex flex-col gap-3 border p-3.5" aria-label="Connection test result">
      <div className="flex flex-wrap items-center gap-2">
        <Chip tone={t.reachable ? "ok" : "accent"} dot>
          {t.reachable ? "Reachable" : "Not reachable"}
        </Chip>
        {t.reachable && (
          <Chip tone={t.auth === "ok" ? "ok" : t.auth === "rejected" ? "accent" : "muted"} dot>
            {t.auth === "ok"
              ? "Key accepted"
              : t.auth === "rejected"
                ? "Key rejected"
                : t.auth === "no_key"
                  ? "No key to check"
                  : "Key not checked"}
          </Chip>
        )}
        {t.health && t.health !== "ok" && <Chip tone="muted">health: {t.health}</Chip>}
        <span className="text-muted ml-auto text-[12px]">Tested <span className="num text-blue font-mono">{when}</span></span>
      </div>
      {(t.platform || t.model || t.version) && (
        <p className="text-muted m-0 text-[13px]">
          {[t.platform && `Platform ${t.platform}`, t.version && `version ${t.version}`, t.model && `model ${t.model}`]
            .filter(Boolean)
            .join(", ")}
        </p>
      )}
      {t.error && <p className="text-bad m-0 text-[13px]">{t.error}</p>}
      {t.capabilitiesAvailable && (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted text-[13px] font-medium">Feature flags reported by the gateway</span>
          {t.features.length === 0 ? (
            <span className="text-muted text-[13px]">The gateway reported no feature flags.</span>
          ) : (
            <ul className="m-0 flex list-none flex-wrap gap-1.5 p-0">
              {t.features.map((f) => (
                <li key={f.name}>
                  <Chip tone={f.on ? "ok" : "muted"} className="font-mono">
                    {f.name}
                    {f.value !== "on" && f.value !== "off" ? `: ${f.value}` : f.on ? "" : " (off)"}
                  </Chip>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {(t.roster || t.rosterNote || t.profileChecks) && (
        <div className="flex flex-col gap-1.5">
          <span className="text-muted text-[13px] font-medium">Profiles (agents)</span>
          {t.rosterNote && <span className="text-muted text-[13px]">{t.rosterNote}</span>}
          {t.profileChecks && t.profileChecks.length > 0 && (
            <ul className="m-0 flex max-h-[240px] list-none flex-col overflow-y-auto overscroll-contain p-0" aria-label="Profiles checked directly">
              {t.profileChecks.map((p) => (
                <li key={p.name} className="border-line flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t py-2 first:border-t-0">
                  <span translate="no" className="text-blue font-mono text-[13px]">
                    {p.name}
                  </span>
                  <Chip tone={p.status === "ok" ? "ok" : p.status === "not_served" ? "muted" : "accent"} dot>
                    {p.status === "ok" ? "Answers with its key" : p.reason}
                  </Chip>
                  {p.description && <span className="text-muted basis-full text-[12px]">{p.description}</span>}
                </li>
              ))}
            </ul>
          )}
          {t.roster && t.roster.length > 0 && (
            <ul className="m-0 flex max-h-[240px] list-none flex-col overflow-y-auto p-0">
              {t.roster.map((p) => (
                <li key={p.name} className="border-line flex flex-wrap items-baseline gap-x-3 gap-y-1 border-t py-2 first:border-t-0">
                  <span className="text-blue font-mono text-[13px]">{p.name}</span>
                  <Chip tone={p.served === true ? "ok" : p.served === false ? "accent" : "muted"} dot>
                    {p.served === true ? "Served" : p.served === false ? "Parked / not served" : "Unverified"}
                  </Chip>
                  {!p.hasKey && <Chip tone="muted">No key in Houston</Chip>}
                  {p.description && <span className="text-muted basis-full text-[12px]">{p.description}</span>}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

function ProfileKeys({ cfg, onChange }: { cfg: HermesPublic; onChange: (c: HermesPublic) => void }) {
  const [name, setName] = useState("");
  const [key, setKey] = useState("");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  async function add() {
    setBusy(true);
    const r = await saveProfileKeyAction(name, key, desc);
    setBusy(false);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    onChange(r.data);
    setMsg({ ok: true, text: `Key for ${name.trim()} saved.` });
    setName("");
    setKey("");
    setDesc("");
  }
  async function saveDesc(profile: string, value: string) {
    const r = await saveProfileDescriptionAction(profile, value);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    onChange(r.data);
    setMsg({ ok: true, text: value.trim() ? `Description for ${profile} saved.` : `Description for ${profile} cleared.` });
  }
  async function remove(profile: string) {
    if (!confirm(`Remove the key for ${profile}? Houston can no longer dispatch to it.`)) return;
    const r = await removeProfileKeyAction(profile);
    if (!r.ok) return setMsg({ ok: false, text: r.error });
    onChange(r.data);
    setMsg(null);
  }

  return (
    <SettingsBlock
      id="hermes-profiles"
      title="Profile keys"
      description="With multi-agent routing on, a named agent (/p/<profile>/…) only accepts its own API_SERVER_KEY; the default key is rejected there. Add one key per profile Houston should dispatch to. Hermes doesn't report profiles yet, so these keyed profiles are the agents Houston offers (each is checked live), and the description is what pickers show for it."
    >
      {cfg.profileKeys.length > 0 && (
        <ul className="m-0 flex list-none flex-col p-0">
          {cfg.profileKeys.map((p) => (
            <li key={p.profile} className="border-line flex flex-col gap-1.5 border-t py-2.5 first:border-t-0">
              <div className="flex items-center gap-3">
                <span translate="no" className="text-blue min-w-0 flex-1 truncate font-mono text-[13px]">
                  {p.profile}
                </span>
                <span className="num text-muted font-mono text-[12px]">{p.mask}</span>
                {p.source === "env" ? (
                  <span className="text-muted text-[12px]">from HERMES_KEY_*</span>
                ) : (
                  <PillButton type="button" size="sm" variant="ghost" onClick={() => void remove(p.profile)}>
                    Remove
                  </PillButton>
                )}
              </div>
              <label htmlFor={`hermes-desc-${p.profile}`} className="sr-only">
                Description of {p.profile}
              </label>
              <input
                id={`hermes-desc-${p.profile}`}
                key={`${p.profile}-${p.description}`}
                name={`description-${p.profile}`}
                className={cn(fieldClass, "h-9 text-[13px]")}
                defaultValue={p.description}
                maxLength={300}
                autoComplete="off"
                placeholder="What it does, e.g. finds leads on LinkedIn…"
                onBlur={(e) => e.target.value.trim() !== p.description && void saveDesc(p.profile, e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && e.currentTarget.blur()}
              />
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <label htmlFor="hermes-profile-name" className="sr-only">
          Profile name
        </label>
        <input
          id="hermes-profile-name"
          className={cn(fieldClass, "sm:w-48")}
          placeholder="Profile, e.g. linkedin-sourcer"
          autoComplete="off"
          spellCheck={false}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <label htmlFor="hermes-profile-key" className="sr-only">
          Profile API key
        </label>
        <input
          id="hermes-profile-key"
          className={fieldClass}
          type="password"
          autoComplete="off"
          placeholder="That profile's API_SERVER_KEY"
          value={key}
          onChange={(e) => setKey(e.target.value)}
        />
        <PillButton type="button" onClick={() => void add()} disabled={busy || !name.trim() || !key.trim()}>
          {cfg.profileKeys.some((p) => p.profile === name.trim()) ? "Replace" : "Add"}
        </PillButton>
      </div>
      <label htmlFor="hermes-profile-desc" className="sr-only">
        Profile description (optional)
      </label>
      <input
        id="hermes-profile-desc"
        name="profile-description"
        className={fieldClass}
        maxLength={300}
        autoComplete="off"
        placeholder="Description (optional), e.g. finds leads on LinkedIn…"
        value={desc}
        onChange={(e) => setDesc(e.target.value)}
      />
      {msg && (msg.ok ? <OkNote>{msg.text}</OkNote> : <ErrorNote>{msg.text}</ErrorNote>)}
    </SettingsBlock>
  );
}

const TOOLS = ["get_project", "get_task", "list_tasks", "add_task", "update_task", "complete_task", "add_checklist_item", "search_contacts", "assign_contact_to_project"];

function Link2Help({ mcpUrl }: { mcpUrl: string }) {
  const yaml = [
    "# ~/.hermes/config.yaml (on the Hermes machine)",
    "mcp_servers:",
    "  houston:",
    `    url: "${mcpUrl}"`,
    "    headers:",
    '      Authorization: "Bearer ${HOUSTON_MCP_TOKEN}"',
    "    tools:",
    "      include:",
    ...TOOLS.map((t) => `        - ${t}`),
    "        # - send_mail   # only if agents may send mail on your behalf",
  ].join("\n");
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(yaml);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {}
  };
  return (
    <SettingsBlock
      id="hermes-link2"
      title="Houston in Hermes"
      description="So dispatched agents can read project context and write their results back as real tasks. Set this up on the Hermes machine."
      action={
        <PillButton type="button" size="sm" onClick={() => void copy()}>
          {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
          {copied ? "Copied" : "Copy config"}
        </PillButton>
      }
    >
      <ol className="text-muted m-0 flex list-decimal flex-col gap-1.5 pl-5 text-[13px]">
        <li>
          Copy the MCP access token from Settings › Claude and MCP and add{" "}
          <code className="text-text font-mono text-[12px]">HOUSTON_MCP_TOKEN=…</code> to{" "}
          <code className="text-text font-mono text-[12px]">~/.hermes/.env</code>.
        </li>
        <li>
          Add the block below to <code className="text-text font-mono text-[12px]">~/.hermes/config.yaml</code> of the
          base profile, then clone fleet agents from it (<code className="text-text font-mono text-[12px]">hermes profile create &lt;name&gt; --clone-from base</code>
          ) so they inherit it. Each existing profile has its own config.yaml.
        </li>
        <li>
          Check it with <code className="text-text font-mono text-[12px]">hermes mcp test houston</code>: it should list
          exactly the tools in <code className="text-text font-mono text-[12px]">include</code>.
        </li>
        <li>
          If Hermes runs on another machine, the address must be reachable from there (not localhost).
        </li>
      </ol>
      <pre className="bg-inner border-border text-text-soft rounded-inner m-0 max-h-[320px] overflow-auto border p-3 font-mono text-[12px] leading-relaxed">
        {yaml}
      </pre>
    </SettingsBlock>
  );
}
