"use client";
// MCP card (VITA-104 Assistant page, VITA-113 Settings › Claude & MCP).
import { useState, useTransition } from "react";
import { Card, Chip, PillButton, Segmented, fieldClass } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { rotateTokenAction } from "@/server/assistant/actions";

export type McpCardProps = {
  endpoint: string;
  tokenSet: boolean;
  tokenCreatedAt: string | null;
  connected: boolean;
  clientLabel: string | null;
  tools?: { name: string; module: string; description: string }[];
  desktopTemplate: string;
  claudeCodeTemplate: string;
  title?: string;
  className?: string;
  id?: string;
};

export function McpCard(p: McpCardProps) {
  const [fresh, setFresh] = useState<{ token: string; desktop: string; claudeCode: string } | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [target, setTarget] = useState<"desktop" | "code">("desktop");
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const config = target === "desktop" ? (fresh?.desktop ?? p.desktopTemplate) : (fresh?.claudeCode ?? p.claudeCodeTemplate);

  const copy = async (what: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      setTimeout(() => setCopied(null), 1600);
    } catch {
      setCopied("Copy failed");
    }
  };

  const rotate = () =>
    start(async () => {
      const res = await rotateTokenAction();
      setConfirming(false);
      if (res.ok && res.data) setFresh(res.data);
    });

  return (
    <Card id={p.id} aria-label="MCP server" className={cn("scroll-mt-6 gap-4", p.className)}>
      <div className="flex items-center justify-between gap-3">
        <span className="lbl text-text">{p.title ?? "MCP server"}</span>
        {p.connected ? (
          <Chip tone="ok" dot>
            Connected · {p.clientLabel ?? "Claude"}
          </Chip>
        ) : (
          <Chip tone="muted" dot>
            {p.tokenSet ? "Not connected today" : "No token yet"}
          </Chip>
        )}
      </div>

      <label className="flex flex-col gap-1">
        <span className="lbl">Endpoint</span>
        <span className="flex items-center gap-2">
          <input readOnly value={p.endpoint} className={cn(fieldClass, "min-w-0 flex-1")} onFocus={(e) => e.currentTarget.select()} />
          <PillButton size="sm" type="button" onClick={() => copy("Endpoint", p.endpoint)}>
            Copy
          </PillButton>
        </span>
      </label>

      <div className="flex flex-col gap-1">
        <span className="lbl" id="mcp-token-label">
          Access token
        </span>
        <span className="flex items-center gap-2">
          <input
            readOnly
            aria-labelledby="mcp-token-label"
            value={fresh ? fresh.token : p.tokenSet ? "••••••••••••••••" : "not set"}
            className={cn(fieldClass, "min-w-0 flex-1", fresh && "text-ok")}
            onFocus={(e) => e.currentTarget.select()}
          />
          {fresh ? (
            <PillButton size="sm" type="button" onClick={() => copy("Token", fresh.token)}>
              Copy
            </PillButton>
          ) : confirming ? (
            <>
              <PillButton size="sm" variant="danger" type="button" onClick={rotate} disabled={pending}>
                {pending ? "…" : "Confirm"}
              </PillButton>
              <PillButton size="sm" variant="ghost" type="button" onClick={() => setConfirming(false)}>
                Cancel
              </PillButton>
            </>
          ) : (
            <PillButton size="sm" type="button" onClick={() => setConfirming(true)}>
              {p.tokenSet ? "Rotate" : "Create"}
            </PillButton>
          )}
        </span>
        <span className="text-muted text-xs">
          {fresh
            ? "New token. It is shown only now: copy it or the config below. The old token no longer works."
            : confirming
              ? "The old token stops working at once. Claude Desktop needs the new config."
              : p.tokenCreatedAt
                ? `Created ${new Date(p.tokenCreatedAt).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric" })}. Stored as a hash; rotate to see a new one.`
                : "Create a token to connect Claude Desktop."}
        </span>
      </div>

      {p.tools && (
        <>
          <span className="lbl mt-2">Tools Claude can use · {p.tools.length}</span>
          <div className="flex flex-wrap gap-2">
            {p.tools.map((t) => (
              <span key={t.name} title={t.description} className="bg-chip rounded-full px-2.5 py-1 font-mono text-xs">
                {t.name}
              </span>
            ))}
          </div>
        </>
      )}

      <div className="flex flex-col gap-2">
        <Segmented
          value={target}
          onChange={setTarget}
          options={[
            { value: "desktop", label: "Claude Desktop" },
            { value: "code", label: "Claude Code" },
          ]}
        />
        <pre className="bg-ground text-muted m-0 overflow-x-auto rounded-[14px] p-4 font-mono text-xs leading-relaxed whitespace-pre">{config}</pre>
        <span className="text-faint text-xs">
          {target === "desktop"
            ? "Paste into claude_desktop_config.json (Settings › Developer › Edit config), then restart Claude Desktop. Needs Node.js for npx."
            : "Run once in a terminal."}
        </span>
      </div>
      <div className="flex items-center gap-3">
        <PillButton type="button" onClick={() => copy("Config", config)}>
          Copy config
        </PillButton>
        {copied && (
          <span className="text-ok text-sm" role="status">
            {copied === "Copy failed" ? copied : `${copied} copied`}
          </span>
        )}
      </div>
    </Card>
  );
}
