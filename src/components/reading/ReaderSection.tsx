"use client";
// Reader + book settings dialog (title/author, cover controls, delete).
// After an upload the dialog opens so title and author can be fixed (VITA-100).
import { useEffect, useState, useTransition } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { fieldClass, PillButton } from "@/components/ui/primitives";
import { coverAction, deleteBookAction, updateBookMeta } from "@/app/(app)/reading/actions";
import dynamic from "next/dynamic";

// pdf.js only runs in the browser; keep it out of the server bundle.
const Reader = dynamic(() => import("./Reader").then((m) => m.Reader), {
  ssr: false,
  loading: () => <ReaderSkeleton />,
});
import { Modal } from "./Modal";
import { ReaderSkeleton } from "./ReaderSkeleton";
import { BookCover, coverLine, type CoverBook } from "./BookCover";

export type SectionBook = CoverBook & {
  id: number;
  pages: number | null;
  pinned: boolean;
  finished?: boolean;
  textStatus: string;
  hasFile: boolean;
  sizeBytes: number | null;
  page1Available: boolean;
};

const STATUS: Record<string, string> = {
  pending: "Reading pages, text and cover…",
  ready: "Text extracted",
  no_text: "Scanned PDF without a text layer (no text for search or summaries)",
  none: "No text",
  failed: "Processing failed",
};

export function ReaderSection({ book, initialPage, savedAt }: { book: SectionBook; initialPage: number; savedAt: string | null }) {
  const router = useRouter();
  const params = useSearchParams();
  const [open, setOpen] = useState(params.get("edit") === "1");
  const [notice, setNotice] = useState(params.get("duplicate") === "1" ? "This PDF is already in your library." : null);

  // While the worker processes a fresh upload, poll and refresh when it's done.
  useEffect(() => {
    if (book.textStatus !== "pending") return;
    const t = setInterval(async () => {
      const r = await fetch(`/api/reading/books/${book.id}`).then((x) => (x.ok ? x.json() : null)).catch(() => null);
      if (r?.book && r.book.textStatus !== "pending") router.refresh();
    }, 2500);
    return () => clearInterval(t);
  }, [book.id, book.textStatus, router]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  return (
    <>
      {book.hasFile ? (
        <Reader
          key={book.id}
          book={book}
          initialPage={initialPage}
          savedAt={savedAt}
          onOpenSettings={() => setOpen(true)}
        />
      ) : (
        <section className="bg-card border-border rounded-card flex min-w-0 flex-[3_1_540px] flex-col gap-4 border px-4 py-4 sm:px-5">
          <span className="flex flex-col">
            <span className="text-[17px] font-medium tracking-[-0.02em]">{book.title}</span>
            <span className="lbl">{book.author ?? "Unknown author"}, page <span className="num font-mono">{initialPage}{book.pages ? ` / ${book.pages}` : ""}</span></span>
          </span>
          <div className="bg-inner border-line text-muted rounded-inner flex flex-1 flex-col items-start justify-center gap-3 border p-8 text-sm">
            <span>No PDF is stored for this book. Reading on paper? Ask Claude to log the pages you read.</span>
            <PillButton size="sm" onClick={() => setOpen(true)}>
              Book settings
            </PillButton>
          </div>
        </section>
      )}
      {notice && (
        <div role="status" className="bg-card border-border-strong text-text rounded-card shadow-overlay fixed bottom-6 left-1/2 z-30 -translate-x-1/2 border px-4 py-2 text-[13px]">
          {notice}
        </div>
      )}
      <BookDialog
        book={book}
        open={open}
        onClose={() => {
          setOpen(false);
          if (params.get("edit") || params.get("duplicate")) router.replace(`/reading?book=${book.id}`);
        }}
      />
    </>
  );
}

function BookDialog({ book, open, onClose }: { book: SectionBook; open: boolean; onClose: () => void }) {
  const router = useRouter();
  // null = not edited: show the latest metadata (it arrives from the worker after upload).
  const [titleEdit, setTitle] = useState<string | null>(null);
  const [authorEdit, setAuthor] = useState<string | null>(null);
  const title = titleEdit ?? book.title;
  const author = authorEdit ?? book.author ?? "";
  const touched = titleEdit !== null || authorEdit !== null;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const act = (fn: () => Promise<{ ok: boolean; error?: string }>, done?: string) =>
    start(async () => {
      const r = await fn();
      setMsg(r.ok ? (done ?? null) : (r.error ?? "Failed"));
    });

  return (
    <Modal open={open} onClose={onClose} title="Book" width={520}>
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          act(async () => {
            const r = await updateBookMeta(book.id, title, author);
            if (r.ok) {
              setTitle(null);
              setAuthor(null);
            }
            return r;
          }, "Saved");
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="lbl">Title</span>
          <input className={fieldClass} value={title} onChange={(e) => setTitle(e.target.value)} required />
        </label>
        <label className="flex flex-col gap-1">
          <span className="lbl">Author</span>
          <input className={fieldClass} value={author} onChange={(e) => setAuthor(e.target.value)} placeholder="Unknown" />
        </label>
        <div className="flex items-center justify-between gap-3">
          <span className="text-muted flex min-w-0 flex-col text-xs leading-snug">
            <span>{STATUS[book.textStatus] ?? book.textStatus}</span>
            {(book.pages || book.sizeBytes) && (
              <span className="num">
                {[book.pages ? `${book.pages} pages` : null, book.sizeBytes ? `${(book.sizeBytes / 1024 / 1024).toFixed(1)} MB` : null].filter(Boolean).join(", ")}
              </span>
            )}
          </span>
          <PillButton size="sm" variant="primary" type="submit" disabled={pending || !touched}>
            Save
          </PillButton>
        </div>
      </form>

      <div className="border-line flex items-center gap-4 border-t pt-5">
        <BookCover book={book} width={72} />
        <div className="flex min-w-0 flex-col gap-2">
          <span className="lbl">{coverLine(book)}</span>
          <div className="flex flex-wrap gap-2">
            {book.page1Available && book.coverSource !== "page1" && (
              <PillButton size="sm" disabled={pending} onClick={() => act(() => coverAction(book.id, "page1"))}>
                Use page 1
              </PillButton>
            )}
            <PillButton size="sm" disabled={pending} onClick={() => act(() => coverAction(book.id, "generate"))}>
              {book.coverSource === "generated" ? "Regenerate cover" : "Generate cover"}
            </PillButton>
          </div>
        </div>
      </div>

      <div className="border-line flex items-center justify-between gap-3 border-t pt-5">
        {confirmDelete ? (
          <>
            <span className="text-sm">Delete the file, position, sessions and highlights?</span>
            <span className="flex gap-2">
              <PillButton size="sm" variant="ghost" onClick={() => setConfirmDelete(false)}>
                Cancel
              </PillButton>
              <PillButton
                size="sm"
                variant="danger"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    const r = await deleteBookAction(book.id);
                    if (!r.ok) return setMsg(r.error);
                    onClose();
                    router.replace("/reading");
                  })
                }
              >
                Delete
              </PillButton>
            </span>
          </>
        ) : (
          <>
            <span className="text-bad min-h-4 text-xs">{msg && msg !== "Saved" ? msg : ""}</span>
            <PillButton size="sm" variant="danger" onClick={() => setConfirmDelete(true)}>
              Delete book
            </PillButton>
          </>
        )}
      </div>
      {msg === "Saved" && <span className="text-ok -mt-2 text-xs">Saved</span>}
    </Modal>
  );
}
