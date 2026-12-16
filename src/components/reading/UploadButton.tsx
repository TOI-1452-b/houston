"use client";
// "+ Upload PDF" (VITA-100): streams the file to /api/reading/books (raw body, no form parsing),
// shows progress, then opens the book so title and author can be fixed. Also "add by URL" (arXiv).
import { useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { PillButton, fieldClass } from "@/components/ui/primitives";
import { Modal } from "./Modal";
import { addFromUrlAction } from "@/app/(app)/reading/actions";

const MAX_MB = 200;

export function UploadButton({ maxMb = MAX_MB }: { maxMb?: number }) {
  const router = useRouter();
  const params = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const [openState, setOpen] = useState(false);
  // ⌘K "Upload PDF" opens /reading?upload=1
  const open = openState || params.get("upload") === "1";
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);

  const done = (id: number, duplicate: boolean) => {
    setOpen(false);
    setProgress(null);
    router.push(`/reading?book=${id}${duplicate ? "&duplicate=1" : "&edit=1"}`);
    router.refresh();
  };

  const upload = (file: File) => {
    setError(null);
    if (!/\.pdf$/i.test(file.name) && file.type !== "application/pdf") return setError("Please choose a PDF file.");
    if (file.size > maxMb * 1024 * 1024) return setError(`The file is larger than ${maxMb} MB.`);
    setOpen(true);
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/reading/books");
    xhr.setRequestHeader("content-type", "application/pdf");
    xhr.setRequestHeader("x-file-name", encodeURIComponent(file.name));
    xhr.upload.onprogress = (e) => e.lengthComputable && setProgress(Math.round((e.loaded / e.total) * 100));
    xhr.onload = () => {
      let body: { error?: string; book?: { id: number }; duplicate?: boolean } = {};
      try {
        body = JSON.parse(xhr.responseText);
      } catch {}
      if (xhr.status >= 300 || !body.book) {
        setProgress(null);
        setError(body.error ?? `Upload failed (HTTP ${xhr.status}).`);
        return;
      }
      done(body.book.id, !!body.duplicate);
    };
    xhr.onerror = () => {
      setProgress(null);
      setError("Upload failed. Check your connection.");
    };
    setProgress(0);
    xhr.send(file);
  };

  const fromUrl = async () => {
    if (!url.trim()) return;
    setBusy(true);
    setError(null);
    const r = await addFromUrlAction(url.trim());
    setBusy(false);
    if (!r.ok) return setError(r.error);
    const d = r.data as { id: number; duplicate: boolean };
    setUrl("");
    done(d.id, d.duplicate);
  };

  const close = () => {
    if (progress !== null) return; // keep open while uploading
    setOpen(false);
    setError(null);
    if (params.get("upload")) router.replace("/reading");
  };

  return (
    <>
      {/* Opens the dialog (drop zone + add by URL); the drop zone opens the file picker. */}
      <PillButton onClick={() => setOpen(true)} disabled={progress !== null}>
        <Plus size={15} aria-hidden="true" /> Upload PDF
      </PillButton>
      <input
        ref={input}
        type="file"
        accept="application/pdf,.pdf"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (f) upload(f);
        }}
      />
      <Modal open={open} onClose={close} title="Add a PDF">
        {progress !== null ? (
          <div className="flex flex-col gap-3">
            <span className="text-sm">Uploading… <span className="num font-mono">{progress}%</span></span>
            <span className="bg-line block h-1 overflow-hidden rounded-full">
              <span className="bg-text-soft block h-1" style={{ width: `${progress}%` }} />
            </span>
            <span className="text-muted text-xs">Large books take a moment. Keep this tab open.</span>
          </div>
        ) : (
          <>
            <button
              onClick={() => input.current?.click()}
              onDragOver={(e) => {
                e.preventDefault();
                setDrag(true);
              }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => {
                e.preventDefault();
                setDrag(false);
                const f = e.dataTransfer.files?.[0];
                if (f) upload(f);
              }}
              className={`border-line text-muted hover:text-text flex h-32 cursor-pointer flex-col items-center justify-center gap-1 rounded-inner border-border-strong border border-dashed text-sm transition-colors duration-150 ${drag ? "bg-inner text-text" : ""}`}
            >
              <span>Drop a PDF here or click to choose</span>
              <span className="text-xs">Up to <span className="num font-mono">{maxMb}</span> MB</span>
            </button>
            <div className="flex flex-col gap-1">
              <span className="lbl">Or add by URL (e.g. arXiv)</span>
              <div className="flex gap-2">
                <input
                  className={fieldClass}
                  aria-label="PDF or arXiv URL"
                  type="url"
                  placeholder="https://arxiv.org/abs/2409.15340"
                  value={url}
                  onChange={(e) => setUrl(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && fromUrl()}
                />
                <PillButton onClick={fromUrl} disabled={busy || !url.trim()}>
                  {busy ? "Adding…" : "Add"}
                </PillButton>
              </div>
            </div>
          </>
        )}
        {error && <span className="text-bad text-sm">{error}</span>}
      </Modal>
      {!open && error && <span className="text-bad text-xs">{error}</span>}
    </>
  );
}
