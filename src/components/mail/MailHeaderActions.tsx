"use client";
import { SettingsLink } from "@/components/settings/SettingsLink";
import { useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { Segmented } from "@/components/ui/controls";
import { PillLink } from "@/components/ui/primitives";
import { cn } from "@/lib/cn";
import { openCompose } from "./events";
import { SoftButton } from "./bits";

const iconBtn =
  "bg-card border border-border hover:bg-card-hover hover:border-border-strong text-text-soft hover:text-text rounded-inner grid h-9 w-9 shrink-0 cursor-pointer place-items-center transition-colors duration-150";

function SearchIcon({ size = 15 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="M20 20l-4-4" />
    </svg>
  );
}

/** Ask the mail header to open and focus its search (the `/` key; on narrow screens search is an icon). */
export function focusMailSearch() {
  window.dispatchEvent(new Event("mail:search"));
}

/**
 * Mail title-row actions (VITA-147, ux-rules 1.4 / 4.6): search, List / Chat / Contacts, mail settings, compose.
 * One row at every width: from lg the search is a field; below it is an icon that swaps the row
 * for a search field; on phones compose becomes an icon button.
 */
export function MailHeaderActions({ view, search = true }: { view: "list" | "chat" | "contacts" | "settings"; search?: boolean }) {
  const router = useRouter();
  const params = useSearchParams();
  const current = params.get("q") ?? "";
  const [q, setQ] = useState(current);
  // The field follows the URL: leaving a search (clicking Focus, Back) clears it (MAIL-10).
  const [seen, setSeen] = useState(current);
  if (seen !== current) {
    setSeen(current);
    setQ(current);
  }
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onSearch = () => {
      setOpen(true);
      requestAnimationFrame(() => input.current?.focus());
    };
    window.addEventListener("mail:search", onSearch);
    return () => window.removeEventListener("mail:search", onSearch);
  }, []);

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const sp = new URLSearchParams();
    if (q.trim()) sp.set("q", q.trim());
    router.push(`/mail${sp.size ? `?${sp}` : "?box=focus"}`);
  };

  const composeLabel = view === "chat" ? "New message" : "Compose";

  return (
    <div className="flex flex-nowrap items-center gap-2">
      {search && (
        <form
          onSubmit={submit}
          role="search"
          data-field=""
          className={cn(
            "bg-inner border-border hover:border-border-strong focus-within:border-focus rounded-inner h-9 min-w-0 items-center gap-2 border px-3 transition-colors duration-150",
            open ? "flex w-[min(380px,calc(100vw-150px))]" : "hidden lg:flex lg:w-[340px] xl:w-[380px]",
          )}
        >
          <span className="text-faint">
            <SearchIcon />
          </span>
          <input
            id="mail-search"
            ref={input}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onBlur={() => !q && setOpen(false)}
            onKeyDown={(e) => {
              if (e.key !== "Escape") return;
              setOpen(false);
              e.currentTarget.blur();
            }}
            placeholder="Search all mail"
            title="Try from:anna, has:attachment, before:2026-11-01"
            aria-label="Search mail"
            type="search"
            enterKeyHint="search"
            // The form draws the focus state (accent border), so the field itself has no ring.
            style={{ outline: "none" }}
            className="text-text placeholder:text-faint min-w-0 flex-1 bg-transparent text-[14px] [&::-webkit-search-cancel-button]:appearance-none"
          />
          {(open || q) && (
            <button
              type="button"
              aria-label={q ? "Clear search" : "Close search"}
              title={q ? "Clear search" : "Close search"}
              className={cn("text-muted hover:text-text hover:bg-card-hover rounded-chip -mr-1 grid h-6 w-6 cursor-pointer place-items-center", !q && "lg:hidden")}
              onClick={() => {
                if (q) {
                  setQ("");
                  if (current) router.push("/mail?box=focus");
                  input.current?.focus();
                } else setOpen(false);
              }}
            >
              ×
            </button>
          )}
        </form>
      )}
      {search && !open && (
        <button
          type="button"
          aria-label="Search mail"
          title="Search mail (/)"
          onClick={focusMailSearch}
          className={cn(iconBtn, "lg:hidden", current && "border-accent text-accent-text")}
        >
          <SearchIcon />
        </button>
      )}
      <div className={cn("flex flex-nowrap items-center gap-2", open && "hidden lg:flex")}>
        {view === "settings" ? (
          <PillLink href="/mail?box=focus" variant="soft">
            Back to mail
          </PillLink>
        ) : (
          <Segmented
            label="View"
            value={view === "chat" || view === "contacts" ? view : "list"}
            options={[
              { value: "list", label: "List", href: "/mail?box=focus" },
              { value: "chat", label: "Chat", href: "/mail/chat" },
              { value: "contacts", label: "Contacts", href: "/mail/contacts" },
            ]}
          />
        )}
        {view !== "settings" && (
          <SettingsLink to="mail" aria-label="Mail settings" title="Mail settings" className={iconBtn}>
            <svg
              width="15"
              height="15"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="1.6"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" />
              <circle cx="16" cy="6" r="2" />
              <circle cx="10" cy="12" r="2" />
              <circle cx="18" cy="18" r="2" />
            </svg>
          </SettingsLink>
        )}
        {view !== "settings" && (
          <>
            <span className="hidden sm:contents">
              <SoftButton primary onClick={() => openCompose()} aria-keyshortcuts="c" className="h-9 px-3.5">
                {composeLabel}
              </SoftButton>
            </span>
            <button
              type="button"
              onClick={() => openCompose()}
              aria-label={composeLabel}
              title={`${composeLabel} (C)`}
              className="bg-accent border-accent text-accent-ink hover:bg-accent/90 rounded-inner grid h-9 w-9 shrink-0 cursor-pointer place-items-center border transition-colors duration-150 active:translate-y-px sm:hidden"
            >
              <svg
                width="15"
                height="15"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.8"
                strokeLinecap="round"
                aria-hidden="true"
              >
                <path d="M12 5v14M5 12h14" />
              </svg>
            </button>
          </>
        )}
      </div>
    </div>
  );
}
