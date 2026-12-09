"use client";
import type { NoteDoc } from "@/db/schema/notes";
import type { Facets, NoteFull, NoteSummary, VersionSummary } from "@/server/notes/service";

export type { Facets, NoteFull, NoteSummary, VersionSummary };

async function j<T>(r: Response): Promise<T> {
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((body as { error?: string }).error ?? `Request failed (${r.status})`);
  return body as T;
}

export const notesApi = {
  list: (params: Record<string, string | undefined>) => {
    const q = new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][]);
    return fetch(`/api/notes?${q}`, { cache: "no-store" }).then((r) => j<{ notes: NoteSummary[]; facets: Facets }>(r));
  },
  get: (id: number) => fetch(`/api/notes/${id}`, { cache: "no-store" }).then((r) => j<{ note: NoteFull }>(r)),
  stamp: (id: number) => fetch(`/api/notes/${id}?stamp=1`, { cache: "no-store" }).then((r) => j<{ updatedAt: string }>(r)),
  create: (body: { title?: string; folder?: string | null; tags?: string[] } = {}) =>
    fetch(`/api/notes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }).then((r) =>
      j<{ note: NoteFull }>(r),
    ),
  update: (id: number, patch: Partial<{ title: string; doc: NoteDoc | null; folder: string | null; tags: string[]; pinned: boolean; locked: boolean; cipher: string | null }>) =>
    fetch(`/api/notes/${id}`, { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(patch), keepalive: true }).then((r) =>
      j<{ note: NoteFull }>(r),
    ),
  /** Drops the note for good if it has no title, text or blocks. keepalive so it also works on tab close. */
  discardIfEmpty: (id: number) =>
    fetch(`/api/notes/${id}?ifEmpty=1`, { method: "DELETE", keepalive: true }).then((r) => j<{ discarded: boolean }>(r)),
  remove: (id: number) => fetch(`/api/notes/${id}`, { method: "DELETE" }).then((r) => j<{ ok: true }>(r)),
  restore: (id: number) => fetch(`/api/notes/${id}/restore`, { method: "POST" }).then((r) => j<{ ok: true }>(r)),
  versions: (id: number) => fetch(`/api/notes/${id}/versions`, { cache: "no-store" }).then((r) => j<{ versions: VersionSummary[] }>(r)),
  version: (id: number, vid: number) =>
    fetch(`/api/notes/${id}/versions/${vid}`, { cache: "no-store" }).then((r) =>
      j<{ version: { id: number; title: string; doc: NoteDoc | null; cipher: string | null } }>(r),
    ),
  restoreVersion: (id: number, vid: number) => fetch(`/api/notes/${id}/versions/${vid}`, { method: "POST" }).then((r) => j<{ note: NoteFull }>(r)),
  upload: (id: number, file: File) => {
    const fd = new FormData();
    fd.set("file", file);
    return fetch(`/api/notes/${id}/attachments`, { method: "POST", body: fd }).then((r) =>
      j<{ attachment: { id: number; name: string; mime: string; size: number; url: string } }>(r),
    );
  },
};

/** Same-browser live updates between the widget and the Notes page (other tabs too). */
export type NotesBroadcast = { id: number; updatedAt: string; source: string };
export function notesChannel(): BroadcastChannel | null {
  return typeof BroadcastChannel === "undefined" ? null : new BroadcastChannel("houston-notes");
}

export function relTime(iso: string, now = Date.now()) {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 45) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  const d = Math.round(h / 24);
  return d === 1 ? "yesterday" : `${d} days ago`;
}
