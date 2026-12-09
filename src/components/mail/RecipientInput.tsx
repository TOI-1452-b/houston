"use client";
import { useEffect, useRef, useState } from "react";
import type { MailAddress } from "@/db/schema/mail";

/** To / Cc / Bcc with chips and contact autocomplete. */
export function RecipientInput({
  label,
  value,
  onChange,
  autoFocus,
}: {
  label: string;
  value: MailAddress[];
  onChange: (v: MailAddress[]) => void;
  autoFocus?: boolean;
}) {
  const [text, setText] = useState("");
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

  const commitText = () => {
    const parts = text
      .split(/[,;\s]+(?=[^>]*(?:<|$))/)
      .map((s) => s.trim())
      .filter(Boolean);
    const out: MailAddress[] = [];
    for (const p of parts) {
      const m = /^(.*)<([^>]+)>$/.exec(p);
      const address = (m ? m[2] : p).trim().toLowerCase();
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(address))
        out.push(m && m[1].trim() ? { address, name: m[1].trim().replace(/^"|"$/g, "") } : { address });
    }
    if (out.length) {
      onChange([...value, ...out.filter((o) => !value.some((v) => v.address === o.address))]);
      setText("");
      setHits([]);
    }
  };

  return (
    <div
      className="border-line relative flex min-h-[40px] flex-wrap items-center gap-1.5 border-b py-1.5"
      onClick={() => inputRef.current?.focus()}
    >
      <span className="text-muted w-9 shrink-0 text-[12px]">{label}</span>
      {value.map((v) => (
        <span
          key={v.address}
          className="bg-chip inline-flex items-center gap-1 rounded-full py-0.5 pr-1.5 pl-2.5 text-xs"
        >
          {v.name ? `${v.name}` : v.address}
          {v.name && <span className="text-muted">{v.address}</span>}
          <button
            type="button"
            aria-label={`Remove ${v.address}`}
            className="text-muted hover:text-text cursor-pointer px-0.5"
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
        onChange={(e) => setText(e.target.value)}
        onBlur={() => setTimeout(commitText, 150)}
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
        className="text-text min-w-[120px] flex-1 bg-transparent py-1 text-sm outline-none"
      />
      {hits.length > 0 && (
        <ul
          role="listbox"
          className="bg-inner border-border-strong absolute top-full left-9 z-20 mt-1 w-[320px] overflow-hidden rounded-xl border py-1 shadow-[0_8px_24px_rgba(0,0,0,.5)]"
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
              className={`flex cursor-pointer flex-col px-3 py-1.5 text-sm ${i === active ? "bg-chip" : ""}`}
            >
              <span>{h.name ?? h.address}</span>
              <span className="text-muted text-[12px]">{h.address}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
