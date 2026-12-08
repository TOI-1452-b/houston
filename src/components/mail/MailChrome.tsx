import { ComposePanel, type ComposeAccount } from "./ComposePanel";
import { ToastHost } from "./ToastHost";

/** Compose side panel + toast, mounted once per mail page. */
export function MailChrome({ accounts, undoSeconds, sendLater }: { accounts: ComposeAccount[]; undoSeconds: number; sendLater: boolean }) {
  return (
    <>
      <ComposePanel accounts={accounts} undoSeconds={undoSeconds} sendLater={sendLater} />
      <ToastHost />
    </>
  );
}
