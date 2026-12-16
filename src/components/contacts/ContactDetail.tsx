"use client";
import Link from "next/link";
import { useState, useTransition } from "react";
import { assignContactAction, unassignContactAction } from "@/app/(app)/mail/contacts/actions";
import type { ContactDetail } from "@/server/contacts/service";
import { cn } from "@/lib/cn";
import { Avatar, Dot, selectClass } from "@/components/mail/bits";
import { shortTime } from "@/components/mail/format";
import { PillLink } from "@/components/ui/primitives";

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="text-muted m-0 text-[13px] font-medium">{title}</h3>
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
    <article className="bg-card flex min-h-0 min-w-0 flex-[1_1_560px] flex-col" aria-label={name}>
      <header className="border-line flex items-center gap-3 border-b px-4 py-4 sm:gap-4 sm:px-6 sm:py-5">
        <Link href="/mail/contacts" className="text-muted hover:text-text hover:bg-card-hover rounded-inner -ml-1 grid h-9 w-9 shrink-0 place-items-center text-[18px] no-underline transition-colors duration-150 md:hidden" aria-label="Back to contacts">
          ‹
        </Link>
        <Avatar name={name} color={c.avatarColor} size={48} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 className="m-0 truncate text-[20px] leading-[1.3] font-medium tracking-[-0.02em]">{name}</h2>
          <span className="text-muted truncate text-[13px]">{[c.company, c.kind !== "person" ? (c.kind === "list" ? "Mailing list" : "No-reply sender") : null].filter(Boolean).join(", ") || c.primaryAddress}</span>
        </div>
        {c.conversationId && (
          <PillLink href={`/mail/chat/${c.conversationId}`} variant="soft" className="shrink-0">
            Open chat
          </PillLink>
        )}
      </header>
      <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto overscroll-contain px-4 py-5 sm:px-6">
        <Section title="Projects">
          <p className="text-muted m-0 text-[12px]">Mail from {c.addresses.length > 1 ? "any of these addresses" : "this address"} also shows in the project. It stays in your inbox.</p>
          <div className="flex flex-wrap items-center gap-2">
            {c.projects.map((p) => (
              <span key={p.id} className={cn("bg-chip border-border rounded-chip inline-flex items-center gap-1 border py-0.5 pr-0.5 pl-2 text-[13px] font-medium", p.archived && "text-muted")}>
                <Link href={`/projects/${p.id}?inbox=1`} className="text-text no-underline hover:underline">
                  {p.name}
                </Link>
                <button
                  type="button"
                  disabled={pending}
                  aria-label={`Remove from ${p.name}`}
                  title={`Remove from ${p.name}`}
                  onClick={() => act(() => unassignContactAction(c.id, p.id))}
                  className="text-muted hover:text-text hover:bg-chip-hover rounded-chip grid h-6 w-6 cursor-pointer place-items-center transition-colors duration-150"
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
            {!projects.length && <span className="text-muted text-[12px]">No projects yet.</span>}
          </div>
          {error && <p className="text-bad m-0 text-[12px]">{error}</p>}
        </Section>

        <Section title={c.addresses.length > 1 ? "Addresses" : "Address"}>
          <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]">
            {c.addresses.map((a) => (
              <li key={a} className="truncate">
                {a}
                {a === c.primaryAddress && c.addresses.length > 1 && <span className="rounded-chip bg-inner border-line text-muted ml-2 border px-1.5 py-px text-[11px] font-medium">Primary</span>}
              </li>
            ))}
          </ul>
        </Section>

        {c.phones.length > 0 && (
          <Section title="Phone">
            <ul className="m-0 flex list-none flex-col gap-1 p-0 text-[14px]">
              {c.phones.map((p) => (
                <li key={p} className="num font-mono text-[13px]">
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
            <ul className="m-0 flex list-none flex-col gap-1.5 p-0 text-[14px]">
              {c.sources.map((s) => (
                <li key={`${s.accountId}-${s.kind}-${s.address}`} className="flex items-center gap-2">
                  <Dot color={s.accountColor} />
                  <span className="truncate">{s.accountLabel}</span>
                  <span className="text-muted num truncate text-[12px]">
                    {s.kind === "addressbook"
                      ? "address book"
                      : [s.received ? `${s.received} received` : null, s.sent ? `${s.sent} sent` : null, s.address !== c.primaryAddress ? s.address : null].filter(Boolean).join(", ")}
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
            <ul className="border-line m-0 flex list-none flex-col border-t p-0">
              {c.recentMail.map((m) => (
                <li key={m.id}>
                  <Link
                    href={m.link}
                    className={cn(
                      "hover:bg-card-hover text-text border-line relative flex flex-col border-b px-2 py-2 no-underline transition-colors duration-150",
                      !m.seen && !m.fromMe && "before:bg-accent before:absolute before:inset-y-0 before:left-0 before:w-0.5",
                    )}
                  >
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={cn("truncate text-[14px]", !m.seen && !m.fromMe ? "text-text font-medium" : "text-text-soft")}>
                        {m.fromMe && <span className="text-muted font-normal">You: </span>}
                        {m.subject}
                      </span>
                      <span className="text-faint num shrink-0 text-right font-mono text-[12px]">{shortTime(m.date, tz, now)}</span>
                    </span>
                    <span className="text-muted truncate text-[12px]">{m.snippet}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Section>
        <div className="pb-2">
          <PillLink href={`/mail?q=${encodeURIComponent(`from:${c.primaryAddress}`)}`} variant="outline" size="sm">
            All mail from {name.split(" ")[0]}
          </PillLink>
        </div>
      </div>
    </article>
  );
}
