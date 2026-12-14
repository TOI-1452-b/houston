"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { assignContactAction, unassignContactAction } from "@/app/(app)/mail/contacts/actions";
import type { ContactDetail } from "@/server/contacts/service";
import { cn } from "@/lib/cn";
import { Avatar, Dot, selectClass } from "@/components/mail/bits";
import { shortTime } from "@/components/mail/format";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-muted m-0 text-xs font-medium">{title}</h3>
      {children}
    </section>
  );
}

/** Right column of Mail › Contacts: projects, addresses, sources and recent mail of one contact. */
export function ContactDetailView({ contact: c, projects, tz }: { contact: ContactDetail; projects: { id: number; name: string }[]; tz: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [now] = useState(() => new Date());
  const name = c.name || c.primaryAddress;
  const free = projects.filter((p) => !c.projects.some((x) => x.id === p.id));

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>) =>
    start(async () => {
      setError(null);
      const r = await fn();
      if (!r.ok) setError(r.error ?? "Failed");
    });

  return (
    <article className="bg-card border-border flex min-h-0 min-w-0 flex-[1_1_560px] flex-col rounded-3xl border" aria-label={name}>
      <header className="border-border flex items-center gap-4 border-b px-6 py-5">
        <Link href="/mail/contacts" className="text-muted hover:text-text -ml-2 rounded-full px-2 py-1 text-sm no-underline md:hidden" aria-label="Back to contacts">
          ‹
        </Link>
        <Avatar name={name} color={c.avatarColor} size={48} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 truncate text-lg font-medium">{name}</h2>
          <span className="text-muted truncate text-sm">{[c.company, c.kind !== "person" ? (c.kind === "list" ? "Mailing list" : "No-reply sender") : null].filter(Boolean).join(" · ") || c.primaryAddress}</span>
        </div>
        {c.conversationId && (
          <Link href={`/mail/chat/${c.conversationId}`} className="bg-chip text-text hover:bg-border-strong inline-flex h-[34px] items-center rounded-full px-3.5 text-[13px] no-underline">
            Open chat
          </Link>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-7 overflow-y-auto overscroll-contain px-6 py-5">
        <Section title="Projects">
          <p className="text-muted m-0 text-xs">Mail from {c.addresses.length > 1 ? "any of these addresses" : "this address"} also shows in the project. It stays in your inbox.</p>
          <div className="flex flex-wrap items-center gap-2">
            {c.projects.map((p) => (
              <span key={p.id} className={cn("bg-chip inline-flex items-center gap-1 rounded-full py-1 pr-1 pl-3 text-[13px]", p.archived && "text-muted")}>
                <Link href={`/projects/${p.id}?inbox=1`} className="text-text no-underline hover:underline">
                  {p.name}
                </Link>
                <button
                  type="button"
                  disabled={pending}
                  aria-label={`Remove from ${p.name}`}
                  title={`Remove from ${p.name}`}
                  onClick={() => act(() => unassignContactAction(c.id, p.id))}
                  className="text-muted hover:text-text hover:bg-border-strong grid h-6 w-6 cursor-pointer place-items-center rounded-full"
                >
                  ×
                </button>
              </span>
            ))}
            {free.length > 0 && (
              <select
                aria-label="Assign to project"
                className={selectClass}
                value=""
                disabled={pending}
                onChange={(e) => {
                  const id = Number(e.target.value);
                  if (id) act(() => assignContactAction(c.id, id));
                }}
              >
                <option value="">{c.projects.length ? "Add project…" : "Assign to project…"}</option>
                {free.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {!projects.length && <span className="text-muted text-xs">No projects yet.</span>}
          </div>
          {error && <p className="text-accent m-0 text-xs">{error}</p>}
        </Section>

        <Section title={c.addresses.length > 1 ? "Addresses" : "Address"}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
            {c.addresses.map((a) => (
              <li key={a} className="truncate">
                {a}
                {a === c.primaryAddress && c.addresses.length > 1 && <span className="text-muted ml-2 text-xs">primary</span>}
              </li>
            ))}
          </ul>
        </Section>

        {c.phones.length > 0 && (
          <Section title="Phone">
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-sm">
              {c.phones.map((p) => (
                <li key={p} className="num">
                  <a href={`tel:${p.replace(/[^\d+]/g, "")}`} className="text-text no-underline hover:underline">
                    {p}
                  </a>
                </li>
              ))}
            </ul>
          </Section>
        )}

        <Section title="Synced from">
          {c.sources.length === 0 ? (
            <p className="text-muted m-0 text-sm">Not synced yet.</p>
          ) : (
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-sm">
              {c.sources.map((s) => (
                <li key={`${s.accountId}-${s.kind}-${s.address}`} className="flex items-center gap-2">
                  <Dot color={s.accountColor} />
                  <span className="truncate">{s.accountLabel}</span>
                  <span className="text-muted num truncate text-xs">
                    {s.kind === "addressbook"
                      ? "address book"
                      : [s.received ? `${s.received} received` : null, s.sent ? `${s.sent} sent` : null, s.address !== c.primaryAddress ? s.address : null].filter(Boolean).join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Section>

        <Section title="Recent mail">
          {c.recentMail.length === 0 ? (
            <p className="text-muted m-0 text-sm">No mail yet.</p>
          ) : (
            <ul className="-mx-2 m-0 flex list-none flex-col p-0">
              {c.recentMail.map((m) => (
                <li key={m.id}>
                  <Link href={m.link} className="hover:bg-card-hover text-text flex flex-col rounded-xl px-2 py-2 no-underline">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={cn("truncate text-sm", !m.seen && !m.fromMe && "font-semibold")}>
                        {m.fromMe && <span className="text-muted font-normal">You: </span>}
                        {m.subject}
                      </span>
                      <span className="text-faint num shrink-0 text-[11px]">{shortTime(m.date, tz, now)}</span>
                    </span>
                    <span className="text-muted truncate text-xs">{m.snippet}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <div className="pb-2">
          <Link
            href={`/mail?q=${encodeURIComponent(`from:${c.primaryAddress}`)}`}
            className="bg-chip text-text hover:bg-border-strong inline-flex items-center rounded-full px-3 py-[7px] text-[13px] no-underline"
          >
            All mail from {name.split(" ")[0]}
          </Link>
        </div>
      </div>
    </article>
  );
}
