"use client";
import { checkSend, sendMail, undoSendMail, type ComposeInput } from "@/app/(app)/mail/actions";
import { toast } from "./events";

/** Send with warnings (> 10 recipients, external from work) and the undo toast. */
export async function sendWithUndo(input: ComposeInput, opts: { undoSeconds: number; onUndo?: () => void }): Promise<boolean> {
  const check = await checkSend(input);
  if (!check.ok) {
    toast({ text: check.error, error: true });
    return false;
  }
  const warnings = check.data ?? [];
  if (warnings.length && !window.confirm(`${warnings.map((w) => w.message).join("\n")}\n\nSend anyway?`)) return false;
  const r = await sendMail(input);
  if (!r.ok) {
    toast({ text: r.error, error: true });
    return false;
  }
  const { outboxId, sendAt } = r.data!;
  const later = new Date(sendAt).getTime() - Date.now() > opts.undoSeconds * 1000 + 2000;
  toast({
    text: later ? `Scheduled for ${new Date(sendAt).toLocaleString("en-GB", { weekday: "short", hour: "2-digit", minute: "2-digit" })}` : opts.undoSeconds ? "Sending…" : "Sent",
    ms: later ? 8000 : Math.max(3000, opts.undoSeconds * 1000),
    action:
      later || opts.undoSeconds
        ? {
            label: later ? "Cancel" : "Undo",
            run: async () => {
              const u = await undoSendMail(outboxId);
              if (u.ok && u.data) {
                toast({ text: "Send cancelled. Your text is back in the editor." });
                opts.onUndo?.();
              } else toast({ text: "Too late: the mail is already on its way.", error: true });
            },
          }
        : undefined,
  });
  return true;
}
