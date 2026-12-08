// HTML sanitizing on ingest (VITA-126): no scripts, no event handlers, no forms,
// remote images detected so the UI can block them until "Load images".
import sanitizeHtml from "sanitize-html";

const ALLOWED_TAGS = [
  ...sanitizeHtml.defaults.allowedTags,
  "img",
  "font",
  "center",
  "span",
  "div",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "td",
  "th",
  "col",
  "colgroup",
  "u",
  "s",
  "sup",
  "sub",
  "hr",
  "style",
];

const GLOBAL_ATTRS = ["style", "class", "align", "valign", "width", "height", "bgcolor", "color", "dir", "lang", "title"];

export type SanitizedHtml = { html: string; hasRemoteImages: boolean };

const REMOTE = /^(https?:)?\/\//i;

export function sanitizeMailHtml(input: string): SanitizedHtml {
  let hasRemoteImages = false;
  const html = sanitizeHtml(input, {
    allowedTags: ALLOWED_TAGS,
    allowVulnerableTags: true, // <style> is allowed; it is rendered inside a sandboxed iframe with a strict CSP
    allowedAttributes: {
      "*": GLOBAL_ATTRS,
      a: ["href", "name", "target", "rel", ...GLOBAL_ATTRS],
      img: ["src", "alt", "width", "height", "border", ...GLOBAL_ATTRS],
      td: ["colspan", "rowspan", "nowrap", ...GLOBAL_ATTRS],
      th: ["colspan", "rowspan", "nowrap", ...GLOBAL_ATTRS],
      table: ["cellpadding", "cellspacing", "border", ...GLOBAL_ATTRS],
      font: ["face", "size", "color", ...GLOBAL_ATTRS],
    },
    allowedSchemes: ["http", "https", "mailto", "tel", "cid", "data"],
    allowedSchemesByTag: { img: ["http", "https", "cid", "data"] },
    allowProtocolRelative: true,
    nonTextTags: ["script", "noscript", "textarea", "option", "title", "head", "iframe", "object", "embed"],
    transformTags: {
      a: (tagName, attribs) => ({
        tagName,
        attribs: { ...attribs, target: "_blank", rel: "noopener noreferrer nofollow" },
      }),
      img: (tagName, attribs) => {
        if (attribs.src && REMOTE.test(attribs.src)) hasRemoteImages = true;
        return { tagName, attribs };
      },
    },
    exclusiveFilter: (frame) => frame.tag === "img" && !frame.attribs.src,
  });
  // url(...) inside inline styles or <style> also loads remote content.
  if (/url\(\s*['"]?(https?:)?\/\//i.test(html)) hasRemoteImages = true;
  return { html, hasRemoteImages };
}

/** Very small HTML → text fallback (mailparser usually provides text already). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)[\s\S]*?<\/\1>/gi, "")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|tr|li|h\d|blockquote)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}
