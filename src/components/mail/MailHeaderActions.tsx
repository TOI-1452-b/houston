"use client";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { cn } from "@/lib/cn";
import { openCompose } from "./events";
import { SoftButton } from "./bits";

/** Mail header: search, List / Chat switch, mail settings, + Compose (design: Mail.dc.html). */
export function MailHeaderActions({ view, search = true }: { view: "list" | "chat" | "settings"; search?: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const [q, setQ] = useState(params.get("q") ?? "");

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const sp = new URLSearchParams();
    if (q.trim()) sp.set("q", q.trim());
    router.push(`/mail${sp.size ? `?${sp}` : "?box=focus"}`);
  };

  return (
    <div className="flex flex-wrap items-center gap-2">
      {search && (
        <form onSubmit={submit} role="search" className="bg-card border-border flex min-w-[200px] flex-[0_1_380px] items-center gap-2.5 rounded-full border px-4 py-2">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#9B9890" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
            <circle cx="11" cy="11" r="7" />
            <path d="M20 20l-4-4" />
          </svg>
          <input
            id="mail-search"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => e.key === "Escape" && (e.currentTarget as HTMLInputElement).blur()}
            placeholder="Search all mail · from: has:attachment before:"
            aria-label="Search mail"
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-sm outline-none"
          />
        </form>
      )}
      <div role="tablist" aria-label="View" className="bg-card border-border flex gap-1 rounded-full border p-1">
        <Link
          role="tab"
          aria-selected={view === "list"}
          href="/mail?box=focus"
          className={cn("rounded-full px-3.5 py-1.5 text-[13px] no-underline", view === "list" ? "bg-text text-ground" : "text-muted hover:text-text")}
        >
          List
        </Link>
        <Link
          role="tab"
          aria-selected={view === "chat"}
          href="/mail/chat"
          className={cn("rounded-full px-3.5 py-1.5 text-[13px] no-underline", view === "chat" ? "bg-text text-ground" : "text-muted hover:text-text")}
        >
          Chat
        </Link>
      </div>
      <Link href="/mail/settings" aria-label="Mail settings" title="Mail settings" className="bg-chip hover:bg-[#2A2A28] grid h-[34px] w-[34px] place-items-center rounded-full">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="#C9C6BE" strokeWidth="1.6" strokeLinecap="round" aria-hidden="true">
          <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
          <circle cx="16" cy="6" r="2" />
          <circle cx="10" cy="12" r="2" />
          <circle cx="18" cy="18" r="2" />
        </svg>
      </Link>
      {view !== "settings" && (
        <SoftButton primary onClick={() => openCompose()} aria-keyshortcuts="c">
          {view === "chat" ? "+ New message" : "+ Compose"}
        </SoftButton>
      )}
    </div>
  );
}
