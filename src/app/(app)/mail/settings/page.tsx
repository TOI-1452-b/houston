// Owned by milestone "9 · Mail" (VITA-130). Design: docs/design/project/MailSettings.dc.html.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle, SideNav } from "@/components/ui/layout";
import { MailChrome } from "@/components/mail/MailChrome";
import { MailHeaderActions } from "@/components/mail/MailHeaderActions";
import { PromptBoxesSection, SmartBoxesSection, type BoxRow } from "@/components/mail/settings/Boxes";
import { MailboxesSection, type AccountRow } from "@/components/mail/settings/Mailboxes";
import { PersonalSection, SendingSection, ViewSection } from "@/components/mail/settings/Options";
import { requireModule } from "@/server/guards";
import { METHOD_LABELS, PROVIDER_NAMES, syncProgressByAccount } from "@/server/mail/accounts";
import { listBoxes } from "@/server/mail/boxes";
import { oauthStatus } from "@/server/mail/oauth-status";
import { mailPageBase } from "@/server/mail/page-data";

const NAV = [
  { id: "mailboxes", label: "Mailboxes" },
  { id: "personal", label: "Personal filter" },
  { id: "smart", label: "Smart boxes" },
  { id: "ai", label: "Prompt boxes ✦" },
  { id: "view", label: "Sorting & chat" },
  { id: "sending", label: "Sending" },
];

export default async function MailSettingsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("mail");
  const sp = await searchParams;
  const [base, boxes, oauth, progress] = await Promise.all([mailPageBase(), listBoxes(), oauthStatus(), syncProgressByAccount()]);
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
    const v = sp[k];
    return Array.isArray(v) ? v[0] : v;
  };

  return (
    <Shell crumbs={[{ label: "Mail", href: "/mail?box=focus" }, { label: "Mail settings" }]}>
      <Page>
        <PageTitle title="Mail settings" actions={<MailHeaderActions view="settings" search={false} />} />
        <div className="flex flex-col gap-6 md:flex-row">
          <SideNav items={NAV} />
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <MailboxesSection accounts={accounts} oauth={oauth} notice={{ error: one("error") ?? one("connectError"), connected: !!one("connected") }} />
            <PersonalSection settings={base.settings} />
            <SmartBoxesSection boxes={boxRows} accounts={accLite} />
            <PromptBoxesSection boxes={boxRows} accounts={accLite} enabled={base.settings.promptBoxesEnabled} ai={base.ai} />
            <ViewSection settings={base.settings} />
            <SendingSection settings={base.settings} />
          </div>
        </div>
      </Page>
      <MailChrome accounts={base.composeAccounts} undoSeconds={base.undoSeconds} sendLater={base.settings.sending.sendLater} />
    </Shell>
  );
}
