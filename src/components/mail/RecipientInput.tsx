"use client";
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { MailAddress } from "@/db/schema/mail";
import { parseRecipients } from "./reply";

export type RecipientHandle = {
  /** Turn typed text into chips now (Send / save draft). `invalid` is text that is not an address. */
  commit: () => { value: MailAddress[]; invalid: string | null };
};

/** To / Cc / Bcc with chips and contact autocomplete. */
export const RecipientInput = forwardRef<
  RecipientHandle,
  {
    label: string;
    value: MailAddress[];
    onChange: (v: MailAddress[]) => void;
    autoFocus?: boolean;
  }
>(function RecipientInput({ label, value, onChange, autoFocus }, ref) {
  const [text, setText] = useState("");
  const [invalid, setInvalid] = useState<string | null>(null);
  const [found, setHits] = useState<{ address: string; name: string | null }[]>([]);
  const hits = text.trim().length < 2 ? [] : found;
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const q = text.trim();
    if (q.length < 2) return;
    const ctl = new AbortController();
    const t = setTimeout(() => {
      fetch(`/api/mail/contacts?q=${encodeURIComponent(q)}`, { signal: ctl.signal })
        .then((r) => r.json())
        .then((d: { contacts: { address: string; name: string | null }[] }) => {
          setHits(d.contacts.filter((c) => !value.some((v) => v.address === c.address)));
          setActive(0);
        })
        .catch(() => {});
    }, 120);
    return () => {
      clearTimeout(t);
      ctl.abort();
    };
  }, [text, value]);

  const add = (a: MailAddress) => {
    if (!value.some((v) => v.address === a.address)) onChange([...value, a]);
    setText("");
    setHits([]);
  };

  const commitText = (): { value: MailAddress[]; invalid: string | null } => {
    const { valid, invalid: bad } = parseRecipients(text);
    const next = [...value, ...valid.filter((o) => !value.some((v) => v.address === o.address))];
    if (valid.length) onChange(next);
    // Keep only the part that is not an address, so it can be fixed in place.
    setText(bad.join(", "));
    setInvalid(bad.length ? bad.join(", ") : null);
    if (!bad.length) setHits([]);
    return { value: next, invalid: bad.length ? bad.join(", ") : null };
  };

  useImperativeHandle(ref, () => ({ commit: commitText }));

  return (
    <div
      className="border-line focus-within:border-focus relative flex min-h-[40px] flex-wrap items-center gap-1.5 border-b py-1.5 transition-colors duration-150"
      onClick={() => inputRef.current?.focus()}
    >
      <span className="text-muted w-9 shrink-0 text-[12px]">{label}</span>
      {value.map((v) => (
        <span
          key={v.address}
          className="bg-chip border-border rounded-chip inline-flex items-center gap-1 border py-px pr-0.5 pl-1.5 text-[12px] font-medium"
        >
          {v.name ? `${v.name}` : v.address}
          {v.name && <span className="text-muted font-normal">{v.address}</span>}
          <button
            type="button"
            aria-label={`Remove ${v.address}`}
            className="text-muted hover:text-text hover:bg-chip-hover rounded-chip grid h-5 w-5 cursor-pointer place-items-center"
            onClick={() => onChange(value.filter((x) => x.address !== v.address))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        ref={inputRef}
        autoFocus={autoFocus}
        value={text}
        aria-label={label}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? `${label}-invalid` : undefined}
        onChange={(e) => {
          setText(e.target.value);
          setInvalid(null);
        }}
        // Suggestions keep focus (mousedown is prevented), so blur can commit right away.
        onBlur={() => text.trim() && commitText()}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" && hits.length) {
            e.preventDefault();
            setActive((a) => Math.min(hits.length - 1, a + 1));
          } else if (e.key === "ArrowUp" && hits.length) {
            e.preventDefault();
            setActive((a) => Math.max(0, a - 1));
          } else if ((e.key === "Enter" || e.key === "Tab") && hits[active] && text) {
            e.preventDefault();
            add({ address: hits[active].address, ...(hits[active].name ? { name: hits[active].name! } : {}) });
          } else if (e.key === "Enter" || e.key === "," || e.key === ";") {
            if (text.trim()) {
              e.preventDefault();
              commitText();
            }
          } else if (e.key === "Backspace" && !text && value.length) onChange(value.slice(0, -1));
        }}
        className={`min-w-[120px] flex-1 bg-transparent py-1 text-sm outline-none ${invalid ? "text-bad" : "text-text"}`}
      />
      {invalid && (
        <span id={`${label}-invalid`} role="alert" className="text-bad w-full pl-11 text-[12px]">
          Not an email address: {invalid}
        </span>
      )}
      {hits.length > 0 && (
        <ul
          role="listbox"
          data-glass=""
          className="bg-[var(--color-card-hover)] border-border-strong rounded-card shadow-overlay absolute top-full left-9 z-20 mt-1 w-[320px] max-w-[calc(100%-36px)] overflow-hidden border p-1"
        >
          {hits.map((h, i) => (
            <li
              key={h.address}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                add({ address: h.address, ...(h.name ? { name: h.name } : {}) });
              }}
              className={`rounded-inner flex cursor-pointer flex-col px-2.5 py-1.5 text-[13px] ${i === active ? "bg-card-hover" : ""}`}
            >
              <span>{h.name ?? h.address}</span>
              <span className="text-muted text-[12px]">{h.address}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
});
