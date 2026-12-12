// Quote and signature detection (VITA-126) for the chat view: only the new text of
// each mail is shown; quotes and signatures are hidden behind "quoted text hidden".

const QUOTE_HEADERS: RegExp[] = [
  /^On .{4,200}(\n.{0,200})?wrote:\s*$/m, // On Mon, 3 Dec 2026 at 10:02, Jonas <j@x> wrote:
  /^Am .{4,200}(\n.{0,200})?schrieb .{0,200}:\s*$/m,
  /^Le .{4,200}a écrit\s*:\s*$/m,
  /^-{2,}\s*(Original Message|Ursprüngliche Nachricht|Forwarded message|Weitergeleitete Nachricht)\s*-{2,}\s*$/im,
  /^_{20,}\s*$/m, // Outlook separator
  /^(From|Von):\s.+\n(Sent|Gesendet|Date|Datum):\s.+$/m,
];

const SIGNATURE_MARKERS: RegExp[] = [
  /^-- ?$/m,
  /^(Sent from my|Von meinem|Gesendet von|Get Outlook for|Envoyé de mon)\b.*$/im,
];

const SIGN_OFF =
  /^(best|best regards|kind regards|warm regards|regards|thanks|thank you|many thanks|cheers|talk soon|viele grüße|beste grüße|liebe grüße|herzliche grüße|schöne grüße|mit freundlichen grüßen|grüße|gruß|lg|vg|mfg|danke)[ ,!.]*$/i;

export type QuoteInfo = {
  /** Offset into text where quoted text starts, or null. */
  quotedFrom: number | null;
  /** Offset where the signature / sign-off starts, or null. */
  signatureFrom: number | null;
};

function lineStarts(text: string): number[] {
  const out = [0];
  for (let i = 0; i < text.length; i++) if (text[i] === "\n") out.push(i + 1);
  return out;
}

export function detectQuotes(text: string): QuoteInfo {
  let quotedFrom: number | null = null;
  for (const re of QUOTE_HEADERS) {
    const m = re.exec(text);
    if (m && m.index > 0 && (quotedFrom === null || m.index < quotedFrom)) quotedFrom = m.index;
  }

  // Block of ">" lines that runs (mostly) to the end of the mail.
  const starts = lineStarts(text);
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i++) {
    if (!lines[i].startsWith(">")) continue;
    const rest = lines.slice(i).filter((l) => l.trim());
    const quoted = rest.filter((l) => l.startsWith(">")).length;
    if (quoted / Math.max(1, rest.length) >= 0.6) {
      if (starts[i] > 0 && (quotedFrom === null || starts[i] < quotedFrom)) quotedFrom = starts[i];
      break;
    }
  }

  const body = quotedFrom === null ? text : text.slice(0, quotedFrom);
  let signatureFrom: number | null = null;
  for (const re of SIGNATURE_MARKERS) {
    const m = re.exec(body);
    if (m && body.slice(0, m.index).trim() && (signatureFrom === null || m.index < signatureFrom)) signatureFrom = m.index;
  }

  // Sign-off ("Thanks, Lena" / "Viele Grüße") in the last lines of the new text.
  const bodyLines = body.replace(/\s+$/, "").split("\n");
  const bodyStarts = lineStarts(body);
  const from = Math.max(1, bodyLines.length - 6);
  for (let i = from; i < bodyLines.length; i++) {
    const l = bodyLines[i].trim();
    if (!SIGN_OFF.test(l)) continue;
    const before = body.slice(0, bodyStarts[i]).trim();
    if (!before) break;
    if (signatureFrom === null || bodyStarts[i] < signatureFrom) signatureFrom = bodyStarts[i];
    break;
  }

  // Inline sign-off on the same line as the last sentence: "… Thanks, Lena"
  if (signatureFrom === null) {
    const m = /(?:^|[.!?]\s+)((?:Thanks|Thank you|Best|Cheers|Viele Grüße|Liebe Grüße|Danke),?\s+[\p{Lu}][\p{L}-]+\.?)\s*$/u.exec(body.trimEnd());
    if (m && m.index + m[0].length - m[1].length > 0) {
      const at = body.trimEnd().length - m[1].length;
      if (body.slice(0, at).trim()) signatureFrom = at;
    }
  }

  return { quotedFrom, signatureFrom };
}

/** The new text of a mail: without quotes and signature. */
export function newText(text: string, q: QuoteInfo): string {
  const cut = Math.min(q.quotedFrom ?? Infinity, q.signatureFrom ?? Infinity);
  const out = (Number.isFinite(cut) ? text.slice(0, cut) : text).trim();
  return out || text.trim();
}

export function makeSnippet(text: string, max = 160): string {
  const s = text.replace(/\s+/g, " ").trim();
  return s.length > max ? s.slice(0, max - 1) + "…" : s;
}

/** A summary that ends mid-sentence was cut off by the token limit (MAIL-26); don't show or reuse it. */
export function summaryFinished(summary: string): boolean {
  return /[.!?…)"”'»]\s*$/.test(summary.trim());
}
