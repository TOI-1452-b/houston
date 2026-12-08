#!/usr/bin/env node
// VITA-140 edge check (ux-rules 1.1/1.4). Playwright-free: prints a snippet to paste into the
// DevTools console (or run via a browser automation tool) on any page of the running app.
//
//   node scripts/check-edges.mjs            # prints the snippet
//   node scripts/check-edges.mjs --widths 1440,375
//
// The snippet loads every route in a hidden same-origin iframe at each width (media queries follow
// the iframe width, so 375 px can be checked from a desktop window) and reports per route:
//   logo x, <h1> x, first block x (card, KPI chip or section nav; must all match, ±1 px), number of <h1> (must be 1),
//   header rows (must be 1: every header child shares one line).
// Detail routes (/projects/:id, /notes/:id, /reminders/:id, /mail/chat/:id) are discovered from
// the first matching link on their list page.

const arg = (name, def) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : def;
};
const widths = arg("widths", "1440,375").split(",").map(Number);

const ROUTES = [
  "/",
  "/news",
  "/projects",
  "/reading",
  "/assistant",
  "/calendar",
  "/mail?box=focus",
  "/mail/chat",
  "/mail/settings",
  "/notes",
  "/reminders",
  "/settings",
];
const DETAILS = [
  ["/projects", /^\/projects\/\d+$/],
  ["/notes", /^\/notes\/\d+$/],
  ["/reminders", /^\/reminders\/\d+$/],
  ["/mail/chat", /^\/mail\/chat\/\d+$/],
];

function snippet(routes, details, widths) {
  // First block below the title: a card, a KPI card/chip, or the sticky section nav (Settings).
  const CARD = '[class*="rounded-[20px]"],[class*="rounded-[24px]"],[class*="rounded-3xl"],nav[aria-label="Sections"]';
  const load = (url, w) =>
    new Promise((resolve) => {
      const f = document.createElement("iframe");
      f.style.cssText = `position:fixed;left:-99999px;top:0;width:${w}px;height:900px;border:0`;
      f.src = url;
      f.onload = () => setTimeout(() => resolve(f), 1200);
      document.body.appendChild(f);
    });
  const x = (el) => (el ? Math.round(el.getBoundingClientRect().left * 10) / 10 : null);
  const measure = (doc) => {
    const header = doc.querySelector("header");
    const logo = doc.querySelector("header [data-logo]");
    const h1s = [...doc.querySelectorAll("#content h1")];
    const card = [...doc.querySelectorAll(`#content ${CARD.split(",").join(",#content ")}`)].find(
      (el) =>
        !el.closest("[data-page-title]") &&
        el.getBoundingClientRect().width > 40 &&
        el.getBoundingClientRect().height > 0,
    );
    const kids = header ? [...header.children].filter((c) => c.getBoundingClientRect().width > 0) : [];
    const tops = kids.map((c) => c.getBoundingClientRect().top + c.getBoundingClientRect().height / 2);
    const rows = tops.length ? new Set(tops.map((t) => Math.round(t / 12))).size : 0;
    // The section nav has a 4 px inset for focus rings: measure its first entry instead.
    const block = card && card.matches("nav") ? (card.querySelector("button, a") ?? card) : card;
    return {
      logo: x(logo),
      h1: x(h1s[0]),
      card: x(block),
      h1Count: h1s.length,
      headerRows: rows,
      headerH: header ? Math.round(header.getBoundingClientRect().height) : null,
    };
  };
  return (async () => {
    const all = [...routes];
    for (const [list, re] of details) {
      const f = await load(list, 1440);
      const a = [...f.contentDocument.querySelectorAll("a[href]")]
        .map((a) => a.getAttribute("href").split("?")[0])
        .find((h) => re.test(h));
      if (a) all.push(a);
      f.remove();
    }
    const out = [];
    for (const w of widths)
      for (const r of all) {
        const f = await load(r, w);
        const m = measure(f.contentDocument);
        f.remove();
        const ok =
          m.logo != null &&
          m.h1 != null &&
          Math.abs(m.logo - m.h1) <= 1 &&
          (m.card == null || Math.abs(m.card - m.logo) <= 1) &&
          m.h1Count === 1 &&
          m.headerRows === 1;
        out.push({ width: w, route: r, ...m, ok });
      }
    console.table(out);
    return { checked: out.length, failed: out.filter((o) => !o.ok), rows: out };
  })();
}

const code = `(${snippet.toString()})(${JSON.stringify(ROUTES)}, [${DETAILS.map(([l, re]) => `[${JSON.stringify(l)}, ${re}]`).join(", ")}], ${JSON.stringify(widths)})`;
console.log(code);
