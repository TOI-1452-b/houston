// Owned by milestone "9 · Mail" (VITA-129). One conversation as a chat.
import { notFound } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { ChatLayout } from "@/components/mail/ChatLayout";
import { chatSearch, parseChatFilters } from "@/components/mail/chat-params";
import { ChatView } from "@/components/mail/ChatView";
import { MailChrome } from "@/components/mail/MailChrome";
import { MailHeaderActions } from "@/components/mail/MailHeaderActions";
import { requireModule } from "@/server/guards";
import { getConversation, listConversations, mergeCandidates } from "@/server/mail/conversations";
import { mailPageBase } from "@/server/mail/page-data";

export default async function MailChatDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireModule("mail");
  const id = Number((await params).id);
  const filters = parseChatFilters(await searchParams);
  const [base, rows, data] = await Promise.all([
    mailPageBase(),
    listConversations({ peopleOnly: filters.people, unread: filters.unread, waiting: filters.waiting, q: filters.q }),
    Number.isFinite(id) ? getConversation(id) : Promise.resolve(null),
  ]);
  if (!data) notFound();
  const candidates = data.conv.kind === "person" && data.conv.contactId ? await mergeCandidates(data.conv.contactId) : [];
  return (
    <Shell crumbs={[{ label: "Mail", href: "/mail?box=focus" }, { label: "Chat", href: "/mail/chat" }, { label: data.conv.title }]} >
      <Page full>
        <PageTitle title="Mail" actions={<MailHeaderActions view="chat" />} />
      <ChatLayout rows={rows} filters={filters} selected={id} accountColors={Object.fromEntries(base.accounts.map((a) => [a.id, a.color]))} tz={base.tz}>
        <ChatView
          key={id}
          data={data}
          accounts={base.composeAccounts}
          mine={base.mine}
          tz={base.tz}
          undoSeconds={base.undoSeconds}
          chat={base.settings.chat}
          replyFromReceiving={base.settings.sending.replyFromReceiving}
          candidates={candidates}
          backHref={`/mail/chat${chatSearch(filters)}`}
          ai={base.ai}
        />
      </ChatLayout>
      </Page>
      <MailChrome accounts={base.composeAccounts} undoSeconds={base.undoSeconds} sendLater={base.settings.sending.sendLater} />
    </Shell>
  );
}
