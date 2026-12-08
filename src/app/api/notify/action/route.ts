// Signed one-time "Mark done" link from notification mails (VITA-117/136), valid 24 h.
// GET shows a confirm page (mail scanners prefetch links), POST performs the action.
// Must stay reachable without a login session: the signature is the authorisation.
import { completeReminder, getReminderRow } from "@/server/reminders/service";
import { completeTask } from "@/server/notify/tasks";
import { verifyAction } from "@/server/notify/links";

export const dynamic = "force-dynamic";

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

function page(title: string, body: string, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title></head>
<body style="margin:0;min-height:100dvh;display:grid;place-items:center;background:#0F0F0E;color:#EDEBE6;font-family:Inter,system-ui,sans-serif">
<main style="max-width:420px;margin:24px;padding:28px;background:#161615;border:1px solid #232321;border-radius:24px;display:flex;flex-direction:column;gap:14px">
<span style="font-family:ui-monospace,monospace;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#9B9890">Command Center</span>
${body}</main></body></html>`,
    { status, headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store", "referrer-policy": "no-referrer" } },
  );
}

const btn = "all:unset;cursor:pointer;background:#EDEBE6;color:#0F0F0E;border-radius:999px;padding:10px 18px;font-family:ui-monospace,monospace;font-size:11px;letter-spacing:.1em;text-transform:uppercase;text-align:center";

async function describe(t: string) {
  const p = verifyAction(t);
  if (!p) return null;
  if (p.k === "reminder") {
    const r = await getReminderRow(p.id);
    return { p, title: r?.title ?? "Deleted reminder", done: !r || r.status === "done" || (!!p.occ && r.occurrenceAt?.toISOString() !== p.occ) };
  }
  return { p, title: `Task #${p.id}`, done: false };
}

export async function GET(req: Request) {
  const t = new URL(req.url).searchParams.get("t") ?? "";
  const d = await describe(t);
  if (!d) return page("Link expired", `<p style="margin:0">This link is invalid or has expired (links are valid for 24 hours).</p>`, 410);
  if (d.done) return page("Already done", `<p style="margin:0">${esc(d.title)} is already done.</p>`);
  return page(
    "Mark done",
    `<p style="margin:0;font-size:18px">${esc(d.title)}</p>
<form method="post"><input type="hidden" name="t" value="${esc(t)}"><button type="submit" style="${btn}">Mark done</button></form>`,
  );
}

export async function POST(req: Request) {
  const form = await req.formData();
  const t = String(form.get("t") ?? "");
  const d = await describe(t);
  if (!d) return page("Link expired", `<p style="margin:0">This link is invalid or has expired.</p>`, 410);
  if (d.done) return page("Already done", `<p style="margin:0">${esc(d.title)} is already done.</p>`);
  if (d.p.k === "reminder") await completeReminder(d.p.id, "user", "mail");
  else {
    const s = await completeTask(d.p.id);
    if (s === "already") return page("Already done", `<p style="margin:0">This task is already done.</p>`);
  }
  return page("Done", `<p style="margin:0">Marked done: ${esc(d.title)}</p>`);
}
