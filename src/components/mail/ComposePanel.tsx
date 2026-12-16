"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { discardDraftMail, saveDraftMail, type ComposeInput } from "@/app/(app)/mail/actions";
import type { MailAddress } from "@/db/schema/mail";
import { cn } from "@/lib/cn";
import { selectClass, SoftButton } from "./bits";
import { toast, type ComposePrefill } from "./events";
import { fileSize } from "./format";
import { RecipientInput, type RecipientHandle } from "./RecipientInput";
import { sendWithUndo } from "./send-client";

export type ComposeAccount = { id: number; label: string; address: string; color: string; signature: string | null };

type Upload = { filename: string; contentType: string; size: number; key: string };

/** ISO time → the value a datetime-local input wants (local time, minutes). */
function toLocalInput(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/**
 * Compose side panel (not a modal, VITA-128): From, To/Cc/Bcc with autocomplete,
 * subject, rich text, attachments, signature, undo send, send later, drafts every 5 s.
 */
export function ComposePanel({
  accounts,
  defaultAccountId,
  undoSeconds,
  sendLater,
}: {
  accounts: ComposeAccount[];
  defaultAccountId?: number;
  undoSeconds: number;
  sendLater: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [accountId, setAccountId] = useState<number>(defaultAccountId ?? accounts[0]?.id ?? 0);
  const [to, setTo] = useState<MailAddress[]>([]);
  const [cc, setCc] = useState<MailAddress[]>([]);
  const [bcc, setBcc] = useState<MailAddress[]>([]);
  const [showCc, setShowCc] = useState(false);
  const [subject, setSubject] = useState("");
  const [replyTo, setReplyTo] = useState<number | null>(null);
  const [draftId, setDraftId] = useState<number | null>(null);
  const [uploads, setUploads] = useState<Upload[]>([]);
  const [later, setLater] = useState("");
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<Date | null>(null);
  // Each prefill is a new compose session: the editor remounts and its ref callback writes the
  // prefilled body, so the text never races React's commit (MAIL-4).
  const [session, setSession] = useState(0);
  const pendingBody = useRef<{ text: string; html: string | null } | null>(null);
  const dirty = useRef(false);
  const editor = useRef<HTMLDivElement | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const panel = useRef<HTMLElement>(null);
  const toRef = useRef<RecipientHandle>(null);
  const ccRef = useRef<RecipientHandle>(null);
  const bccRef = useRef<RecipientHandle>(null);

  const account = accounts.find((a) => a.id === accountId);

  const reset = useCallback(
    (p: ComposePrefill) => {
      setAccountId(p.accountId ?? defaultAccountId ?? accounts[0]?.id ?? 0);
      setTo(p.to ?? []);
      setCc(p.cc ?? []);
      setBcc(p.bcc ?? []);
      setShowCc(!!p.cc?.length || !!p.bcc?.length);
      setSubject(p.subject ?? "");
      setReplyTo(p.replyToMessageId ?? null);
      setDraftId(p.draftId ?? null);
      setUploads(p.attachments ?? []);
      setLater(p.sendAt ? toLocalInput(p.sendAt) : "");
      setSavedAt(null);
      dirty.current = false;
      pendingBody.current = { text: p.text ?? "", html: p.html ?? null };
      setSession((n) => n + 1);
    },
    [accounts, defaultAccountId],
  );

  const editorRef = useCallback((el: HTMLDivElement | null) => {
    editor.current = el;
    const body = pendingBody.current;
    if (!el || !body) return;
    pendingBody.current = null;
    if (body.html) el.innerHTML = body.html;
    else el.innerText = body.text;
  }, []);

  useEffect(() => {
    const on = (e: Event) => {
      reset((e as CustomEvent<ComposePrefill>).detail ?? {});
      setOpen(true);
    };
    window.addEventListener("mail:compose", on);
    return () => window.removeEventListener("mail:compose", on);
  }, [reset]);

  const input = useCallback(
    (over: Partial<Pick<ComposeInput, "to" | "cc" | "bcc">> = {}): ComposeInput => {
      const html = editor.current?.innerHTML ?? "";
      const text = editor.current?.innerText ?? "";
      return {
        accountId,
        to,
        cc,
        bcc,
        subject,
        text,
        html: /<(b|strong|a|ul|ol|li|i|em)\b/i.test(html) ? html : null,
        replyToMessageId: replyTo,
        attachments: uploads,
        draftId,
        sendAt: later ? new Date(later).toISOString() : null,
        ...over,
      };
    },
    [accountId, to, cc, bcc, subject, replyTo, uploads, draftId, later],
  );

  const hasContent = (i: ComposeInput) => !!(i.text.trim() || i.subject.trim() || i.to.length || i.cc?.length || i.attachments?.length);

  const saveNow = useCallback(
    async (i: ComposeInput) => {
      dirty.current = false;
      const r = await saveDraftMail(i);
      if (r.ok && r.data) {
        setDraftId(r.data.draftId);
        setSavedAt(new Date());
        return true;
      }
      if (!r.ok) dirty.current = true;
      return false;
    },
    [],
  );

  // Drafts saved every 5 s while something changed.
  useEffect(() => {
    if (!open) return;
    const t = setInterval(() => {
      if (!dirty.current || busy) return;
      const i = input();
      if (hasContent(i)) void saveNow(i);
    }, 5000);
    return () => clearInterval(t);
  }, [open, input, busy, saveNow]);

  // Closing (×, Esc) saves what changed since the last autosave first (MAIL-2).
  const close = useCallback(async () => {
    if (dirty.current && !busy) {
      // Typed but uncommitted recipients count too.
      const i = input({
        to: toRef.current?.commit().value ?? to,
        cc: ccRef.current?.commit().value ?? cc,
        bcc: bccRef.current?.commit().value ?? bcc,
      });
      if (hasContent(i)) {
        setOpen(false);
        if (await saveNow(i)) toast({ text: "Draft saved", ms: 2000 });
        else toast({ text: "Couldn't save the draft.", error: true });
        return;
      }
    }
    setOpen(false);
  }, [busy, input, saveNow, to, cc, bcc]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && panel.current?.contains(document.activeElement)) void close();
    };
    // Leaving the page with unsaved text asks first.
    const onUnload = (e: BeforeUnloadEvent) => {
      if (dirty.current) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("beforeunload", onUnload);
    };
  }, [open, close]);

  const markDirty = () => (dirty.current = true);

  const send = async () => {
    // Text still in a recipient field becomes a chip first (MAIL-1).
    const parts = [toRef, ccRef, bccRef].map((r) => r.current?.commit() ?? null);
    const bad = parts.find((p) => p?.invalid)?.invalid;
    if (bad) return toast({ text: `"${bad}" is not an email address.`, error: true });
    const i = input({
      to: parts[0]?.value ?? to,
      cc: parts[1]?.value ?? cc,
      bcc: parts[2]?.value ?? bcc,
    });
    if (!i.to.length && !i.cc?.length && !i.bcc?.length) return toast({ text: "Add a recipient first.", error: true });
    setBusy(true);
    const snapshot = { ...i };
    const ok = await sendWithUndo(i, {
      undoSeconds,
      onUndo: () => {
        // Everything comes back (Bcc, files, formatting, send-later time) and is saved as a
        // draft again right away: queueSend removed the old draft (MAIL-3).
        const restored = { ...snapshot, draftId: null };
        reset({
          accountId: restored.accountId,
          to: restored.to,
          cc: restored.cc,
          bcc: restored.bcc,
          subject: restored.subject,
          text: restored.text,
          html: restored.html,
          replyToMessageId: restored.replyToMessageId,
          attachments: restored.attachments,
          sendAt: restored.sendAt,
        });
        setOpen(true);
        void saveNow(restored);
      },
    });
    setBusy(false);
    if (ok) {
      dirty.current = false;
      setOpen(false);
    }
  };

  const upload = async (files: FileList | null) => {
    if (!files) return;
    for (const f of Array.from(files)) {
      const fd = new FormData();
      fd.append("file", f);
      const r = await fetch("/api/mail/upload", { method: "POST", body: fd });
      const d = (await r.json()) as Upload & { error?: string };
      if (!r.ok) toast({ text: d.error ?? "Upload failed", error: true });
      else setUploads((u) => [...u, d]);
    }
    markDirty();
  };

  const cmd = (c: string, v?: string) => {
    editor.current?.focus();
    document.execCommand(c, false, v);
    markDirty();
  };

  if (!open) return null;
  return (
    <aside
      ref={panel}
      aria-label="Compose"
      className="bg-card border-border-strong shadow-overlay fixed top-0 right-0 bottom-0 z-40 flex w-full max-w-[560px] flex-col border-l"
    >
      <div className="border-line flex items-center justify-between border-b px-4 py-3.5 sm:px-6">
        <span className="text-[17px] font-medium tracking-[-0.02em]">{replyTo ? "Reply" : "New message"}</span>
        <div className="flex items-center gap-2">
          {savedAt && <span className="text-faint text-[12px]">Draft saved</span>}
          {draftId && (
            <button
              type="button"
              className="text-muted hover:text-bad hover:bg-card-hover rounded-inner h-8 cursor-pointer px-2 text-[12px] font-medium transition-colors duration-150"
              onClick={async () => {
                await discardDraftMail(draftId);
                setOpen(false);
                toast({ text: "Draft discarded" });
              }}
            >
              Discard
            </button>
          )}
          <button
            type="button"
            aria-label="Close compose"
            className="text-muted hover:text-text hover:bg-card-hover rounded-inner grid h-9 w-9 cursor-pointer place-items-center text-[18px] transition-colors duration-150"
            onClick={() => void close()}
          >
            ×
          </button>
        </div>
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto px-4 py-2 sm:px-6" onInput={markDirty}>
        <label className="border-line flex items-center gap-2 border-b py-2">
          <span className="text-muted w-9 shrink-0 text-[12px]">From</span>
          <select
            className={selectClass}
            value={accountId}
            onChange={(e) => (setAccountId(Number(e.target.value)), markDirty())}
          >
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.address}
              </option>
            ))}
          </select>
          {!showCc && (
            <button
              type="button"
              className="text-muted hover:text-text ml-auto cursor-pointer text-[12px] hover:underline"
              onClick={() => setShowCc(true)}
            >
              Cc / Bcc
            </button>
          )}
        </label>
        <RecipientInput
          ref={toRef}
          label="To"
          value={to}
          onChange={(v) => (setTo(v), markDirty())}
          autoFocus={!to.length}
        />
        {showCc && (
          <>
            <RecipientInput ref={ccRef} label="Cc" value={cc} onChange={(v) => (setCc(v), markDirty())} />
            <RecipientInput ref={bccRef} label="Bcc" value={bcc} onChange={(v) => (setBcc(v), markDirty())} />
          </>
        )}
        <input
          value={subject}
          onChange={(e) => (setSubject(e.target.value), markDirty())}
          placeholder="Subject"
          aria-label="Subject"
          className="border-line text-text placeholder:text-faint focus:border-focus border-b bg-transparent py-3 text-[15px] font-medium outline-none transition-colors duration-150"
        />
        <div className="flex gap-1 py-2" role="toolbar" aria-label="Formatting">
          <ToolButton label="Bold" onClick={() => cmd("bold")}>
            <b>B</b>
          </ToolButton>
          <ToolButton label="Italic" onClick={() => cmd("italic")}>
            <i>I</i>
          </ToolButton>
          <ToolButton
            label="Link"
            onClick={() => {
              const url = window.prompt("Link URL");
              if (url) cmd("createLink", /^https?:|^mailto:/.test(url) ? url : `https://${url}`);
            }}
          >
            Link
          </ToolButton>
          <ToolButton label="Bulleted list" onClick={() => cmd("insertUnorderedList")}>
            • List
          </ToolButton>
          <ToolButton label="Numbered list" onClick={() => cmd("insertOrderedList")}>
            1. List
          </ToolButton>
        </div>
        <div
          key={session}
          ref={editorRef}
          contentEditable
          role="textbox"
          aria-multiline="true"
          aria-label="Message"
          suppressContentEditableWarning
          className="text-text rounded-inner focus-visible:outline-focus min-h-[220px] flex-1 py-2 text-[15px] leading-[1.6] outline-none focus-visible:outline-1 focus-visible:outline-offset-4 [&_a]:underline [&_ol]:list-decimal [&_ol]:pl-5 [&_ul]:list-disc [&_ul]:pl-5"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              void send();
            }
          }}
        />
        {account?.signature && (
          <div className="text-faint border-line mb-2 border-t pt-2 text-[12px] whitespace-pre-line">
            <span className="text-[11px]">Signature, added when you send</span>
            {"\n"}
            {account.signature}
          </div>
        )}
        {uploads.length > 0 && (
          <div className="flex flex-wrap gap-2 py-2">
            {uploads.map((u) => (
              <span
                key={u.key}
                className="bg-inner border-border text-text-soft rounded-inner inline-flex items-center gap-1.5 border py-1 pr-1 pl-2.5 text-[12px]"
              >
                {u.filename}
                <span className="text-muted num font-mono">{fileSize(u.size)}</span>
                <button
                  type="button"
                  aria-label={`Remove ${u.filename}`}
                  className="text-muted hover:text-text hover:bg-card-hover rounded-chip grid h-6 w-6 cursor-pointer place-items-center"
                  onClick={() => (setUploads((x) => x.filter((y) => y.key !== u.key)), markDirty())}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        )}
      </div>
      <div className="border-line flex flex-nowrap items-center gap-2 border-t px-4 py-3.5 sm:px-6">
        <input ref={fileInput} type="file" multiple hidden onChange={(e) => void upload(e.target.files)} />
        <SoftButton onClick={() => fileInput.current?.click()}>Attach</SoftButton>
        {sendLater && (
          <label className="text-muted flex min-w-0 items-center gap-2 text-[12px]">
            {/* Phones: the field alone (its label is for screen readers), so Send stays on the row. */}
            <span className="hidden sm:inline">Send later</span>
            <input
              type="datetime-local"
              aria-label="Send later"
              value={later}
              onChange={(e) => (setLater(e.target.value), markDirty())}
              className="bg-inner text-text border-border hover:border-border-strong rounded-inner h-8 min-w-0 border px-2 font-mono text-[12px] transition-colors duration-150"
            />
          </label>
        )}
        <span className="text-faint ml-auto hidden text-[12px] sm:inline">
          <kbd className="rounded-chip border-border-strong bg-inner text-muted mr-1 border px-1 font-mono text-[11px]">⌘↵</kbd>
          to send
        </span>
        <SoftButton primary disabled={busy} onClick={() => void send()} className={cn("ml-auto h-9 px-4 sm:ml-0")}>
          {later ? "Schedule" : "Send"}
        </SoftButton>
      </div>
    </aside>
  );
}

function ToolButton({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      onMouseDown={(e) => e.preventDefault()}
      onClick={onClick}
      className="text-muted hover:text-text hover:bg-card-hover rounded-inner h-8 min-w-8 cursor-pointer px-2.5 text-[12px] font-medium transition-colors duration-150"
    >
      {children}
    </button>
  );
}
