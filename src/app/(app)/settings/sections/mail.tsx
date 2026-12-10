// Owned by milestone "9 · Mail" (VITA-130). Settings › Mail (was the /mail/settings page; design:
// docs/design/project/MailSettings.dc.html): mailboxes, personal filter, smart and prompt boxes,
// sorting and chat view, sending.
import { PromptBoxesSection, SmartBoxesSection, type BoxRow } from "@/components/mail/settings/Boxes";
import { MailboxesSection, type AccountRow } from "@/components/mail/settings/Mailboxes";
import { PersonalSection, SendingSection, ViewSection } from "@/components/mail/settings/Options";
import { METHOD_LABELS, PROVIDER_NAMES, syncProgressByAccount } from "@/server/mail/accounts";
import { listBoxes } from "@/server/mail/boxes";
import { oauthStatus } from "@/server/mail/oauth-status";
import { mailPageBase } from "@/server/mail/page-data";
import type { SectionParams } from "./index";

export async function MailSection({ params }: { params: SectionParams }) {
  const [base, boxes, oauth, progress] = await Promise.all([
    mailPageBase(),
    listBoxes(),
    oauthStatus(),
    syncProgressByAccount(),
  ]);
  const accounts: AccountRow[] = base.accounts.map((a) => ({
    id: a.id,
    provider: a.provider,
    method: a.method,
    methodLabel: METHOD_LABELS[a.method],
    providerName: PROVIDER_NAMES[a.provider],
    label: a.label,
    address: a.address,
    aliases: a.aliases,
    color: a.color,
    signature: a.signature,
    isWork: a.isWork,
    isSample: a.isSample,
    status: a.status,
    lastSyncAt: a.lastSyncAt?.toISOString() ?? null,
    lastError: a.lastError,
    progress: progress.get(a.id) ?? null,
  }));
  const boxRows: BoxRow[] = boxes.map((b) => ({
    id: b.id,
    key: b.key,
    kind: b.kind,
    name: b.name,
    icon: b.icon,
    enabled: b.enabled,
    alsoShow: b.alsoShow,
    rules: b.rules,
    prompt: b.prompt,
    accountIds: b.accountIds,
    description: b.description,
    count30: b.count30,
  }));
  const accLite = base.accounts.map((a) => ({ id: a.id, address: a.address, label: a.label }));
  const one = (k: string) => {
    const v = params[k];
    return Array.isArray(v) ? v[0] : v;
  };
  // OAuth results only belong here when the round trip started from Mail › Mailboxes.
  const mine = (one("settings") ?? "").startsWith("mail");
  return (
    <>
      <MailboxesSection
        accounts={accounts}
        oauth={oauth}
        notice={{
          error: mine ? (one("error") ?? one("connectError")) : undefined,
          connected: mine && !!one("connected"),
        }}
      />
      <PersonalSection settings={base.settings} />
      <SmartBoxesSection boxes={boxRows} accounts={accLite} />
      <PromptBoxesSection boxes={boxRows} accounts={accLite} enabled={base.settings.promptBoxesEnabled} ai={base.ai} />
      <ViewSection settings={base.settings} />
      <SendingSection settings={base.settings} />
    </>
  );
}
