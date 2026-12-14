"use client";
// Project inbox (the project as the inbound channel): mail from the project's contacts shows up
// here as a reference. Clicking an item marks it read and opens the mail thread; the mail itself
// stays in the inbox, unchanged.
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import { Mail, X } from "lucide-react";
import {
  assignContactAction,
  markInboundReadAction,
  searchContactsAction,
  unassignContactAction,
} from "@/app/(app)/mail/contacts/actions";
import { cn } from "@/lib/cn";
import { PanelShell } from "./DetailPanel";
import { useToast } from "./Toast";

export type InboxItem = {
  id: number;
  title: string;
  snippet: string | null;
  actorName: string | null;
  actorAddress: string | null;
  link: string | null;
  occurredAt: string;
  readAt: string | null;
};
export type InboxContact = { id: number; name: string | null; primaryAddress: string; addresses: string[] };
export type InboxData = { items: InboxItem[]; total: number; unread: number; contacts: InboxContact[] };

const btn =
  "text-muted hover:text-text hover:bg-chip focus-visible:outline-accent cursor-pointer rounded-lg px-2 text-[12px] focus-visible:outline-2";

export function InboxPanel({
  projectId,
  data,
  onClose,
  fmtWhen,
}: {
  projectId: number;
  data: InboxData;
  onClose: () => void;
  fmtWhen: (iso: string) => string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [pending, start] = useTransition();
  const run = (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) =>
    start(async () => {
      const r = await fn();
      if (!r.ok) toast({ text: r.error ?? "Failed", tone: "error" });
      else after?.();
    });

  const open = (it: InboxItem) => {
    if (!it.readAt) void markInboundReadAction({ ids: [it.id], read: true });
    router.push(it.link ?? "/mail");
  };

  return (
    <PanelShell kind="Inbox" code={String(data.total)} onClose={onClose}>
      <section className="flex flex-col gap-2">
        <div className="flex items-center justify-between">
          <h3 className="text-muted m-0 text-[12px] font-medium">From outside</h3>
          {data.unread > 0 && (
            <button type="button" disabled={pending} className={cn(btn, "h-7")} onClick={() => run(() => markInboundReadAction({ projectId, read: true }))}>
              Mark all read
            </button>
          )}
        </div>
        {data.items.length === 0 ? (
          <p className="text-muted m-0 text-[13px]">
            Nothing yet. Assign contacts below: their mail also shows up here, and stays in your inbox.
          </p>
        ) : (
          <ol className="m-0 flex max-h-[420px] list-none flex-col overflow-y-auto overscroll-contain p-0">
            {data.items.map((it) => {
              const unread = !it.readAt;
              return (
                <li key={it.id} className="border-line group flex items-start gap-2 border-t py-2.5 first:border-t-0">
                  <span aria-hidden className={cn("mt-[7px] size-2 shrink-0 rounded-full", unread ? "bg-accent" : "bg-transparent")} />
                  <button type="button" onClick={() => open(it)} className="flex min-w-0 flex-1 cursor-pointer flex-col gap-0.5 text-left">
                    <span className="text-muted flex items-baseline justify-between gap-2 text-[12px]">
                      <span className="truncate">{it.actorName || it.actorAddress}</span>
                      <span className="num shrink-0">{fmtWhen(it.occurredAt)}</span>
                    </span>
                    <span className={cn("truncate text-[13px]", unread ? "text-text font-medium" : "text-text-soft")}>{it.title}</span>
                    {it.snippet && <span className="text-muted line-clamp-2 text-[12px]">{it.snippet}</span>}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    title={unread ? "Mark read" : "Mark unread"}
                    aria-label={`${unread ? "Mark read" : "Mark unread"}: ${it.title}`}
                    onClick={() => run(() => markInboundReadAction({ ids: [it.id], read: unread }))}
                    className="text-muted hover:text-text hover:bg-chip focus-visible:outline-accent grid size-7 shrink-0 cursor-pointer place-items-center rounded-full focus-visible:outline-2"
                  >
                    <Mail size={13} aria-hidden className={cn(!unread && "opacity-50")} />
                  </button>
                </li>
              );
            })}
            {data.total > data.items.length && (
              <li className="text-muted border-line border-t pt-2.5 text-[12px]">
                Showing the latest {data.items.length} of {data.total}.
              </li>
            )}
          </ol>
        )}
      </section>
      <ContactsSection projectId={projectId} contacts={data.contacts} run={run} pending={pending} />
    </PanelShell>
  );
}

function ContactsSection({
  projectId,
  contacts,
  run,
  pending,
}: {
  projectId: number;
  contacts: InboxContact[];
  run: (fn: () => Promise<{ ok: boolean; error?: string }>, after?: () => void) => void;
  pending: boolean;
}) {
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<{ id: number; name: string | null; address: string; projects: number[] }[]>([]);

  useEffect(() => {
    const term = q.trim();
    if (term.length < 2) return;
    let live = true;
    const t = setTimeout(async () => {
      const r = await searchContactsAction(term);
      if (live && r.ok) setHits(r.data);
    }, 250);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [q]);
  const shown = q.trim().length >= 2 ? hits.filter((h) => !h.projects.includes(projectId)) : [];

  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-muted m-0 text-[12px] font-medium">Contacts</h3>
      {contacts.length === 0 ? (
        <p className="text-muted m-0 text-[13px]">No contacts assigned.</p>
      ) : (
        <ul className="m-0 flex list-none flex-col p-0">
          {contacts.map((c) => (
            <li key={c.id} className="flex items-center gap-2 py-1">
              <Link href={`/mail/contacts?contact=${c.id}`} className="text-text flex min-w-0 flex-1 flex-col no-underline hover:underline">
                <span className="truncate text-[13px]">{c.name || c.primaryAddress}</span>
                <span className="text-muted truncate text-[12px]">
                  {c.primaryAddress}
                  {c.addresses.length > 1 && ` +${c.addresses.length - 1}`}
                </span>
              </Link>
              <button
                type="button"
                disabled={pending}
                aria-label={`Remove ${c.name || c.primaryAddress}`}
                title="Remove from project (existing items stay)"
                onClick={() => run(() => unassignContactAction(c.id, projectId))}
                className="text-muted hover:text-text hover:bg-chip grid size-7 shrink-0 cursor-pointer place-items-center rounded-full"
              >
                <X size={13} aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="relative">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Add a contact: name or address"
          aria-label="Add a contact"
          className="bg-ground border-border-strong text-text placeholder:text-faint focus:border-accent h-9 w-full rounded-full border px-3.5 text-[13px] outline-none"
        />
        {shown.length > 0 && (
          <ul className="bg-card border-border absolute inset-x-0 top-10 z-20 m-0 flex list-none flex-col rounded-2xl border p-1 shadow-[0_16px_40px_rgba(0,0,0,.45)]">
            {shown.map((h) => (
              <li key={h.id}>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() => run(() => assignContactAction(h.id, projectId), () => setQ(""))}
                  className="hover:bg-chip flex w-full cursor-pointer flex-col rounded-xl px-3 py-1.5 text-left"
                >
                  <span className="truncate text-[13px]">{h.name || h.address}</span>
                  <span className="text-muted truncate text-[12px]">{h.address}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="text-faint m-0 text-[12px]">Adding pulls in the last 30 days of their mail.</p>
    </section>
  );
}
