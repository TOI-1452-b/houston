// Owned by milestone "9 · Mail" (VITA-129). Design: docs/design/project/MailChat.dc.html.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { ChatLayout } from "@/components/mail/ChatLayout";
import { parseChatFilters } from "@/components/mail/chat-params";
import { MailChrome } from "@/components/mail/MailChrome";
import { MailHeaderActions } from "@/components/mail/MailHeaderActions";
import { requireModule } from "@/server/guards";
import { listConversations } from "@/server/mail/conversations";
import { mailPageBase } from "@/server/mail/page-data";

export default async function MailChatPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("mail");
  const filters = parseChatFilters(await searchParams);
  const [base, rows] = await Promise.all([
    mailPageBase(),
    listConversations({ peopleOnly: filters.people, unread: filters.unread, waiting: filters.waiting, q: filters.q }),
  ]);
  return (
    <Shell crumbs={[{ label: "Mail", href: "/mail?box=focus" }, { label: "Chat" }]}>
      <Page full>
        <PageTitle title="Mail" actions={<MailHeaderActions view="chat" />} />
        <ChatLayout rows={rows} filters={filters} selected={null} accountColors={Object.fromEntries(base.accounts.map((a) => [a.id, a.color]))} tz={base.tz}>
        <div className="bg-card border-border text-muted hidden min-w-0 flex-[1_1_560px] items-center justify-center rounded-3xl border p-8 text-sm md:flex">
          {base.accounts.length ? "Pick a person to read your mail with them as one chat." : "Connect a mailbox in Mail settings to see your chats."}
        </div>
      </ChatLayout>
      </Page>
      <MailChrome accounts={base.composeAccounts} undoSeconds={base.undoSeconds} sendLater={base.settings.sending.sendLater} />
    </Shell>
  );
}
