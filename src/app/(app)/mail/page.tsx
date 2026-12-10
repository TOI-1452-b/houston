// Owned by milestone "9 · Mail" (VITA-128). Design: docs/design/project/Mail.dc.html.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { Card, EmptyState } from "@/components/ui/primitives";
import { MailChrome } from "@/components/mail/MailChrome";
import { MailHeaderActions } from "@/components/mail/MailHeaderActions";
import { MailInbox } from "@/components/mail/MailInbox";
import { parseInbox } from "@/components/mail/inbox-params";
import type { MailFolder } from "@/db/schema/mail";
import { requireModule } from "@/server/guards";
import { boxCounts, getThread, listMail } from "@/server/mail/list";
import { mailPageBase } from "@/server/mail/page-data";

export default async function MailPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("mail");
  const sp = await searchParams;
  const base = await mailPageBase();
  if (Object.keys(sp).length === 0 && base.settings.defaultView === "chat") redirect("/mail/chat");
  const state = parseInbox(sp);

  if (!base.accounts.length) {
    return (
      <Shell crumbs={[{ label: "Mail" }]}>
        <Page>
          <PageTitle title="Mail" actions={<MailHeaderActions view="list" />} />
          <Card>
            <EmptyState
              text="No mailbox connected yet."
              action={
                <Link
                  href="/mail?settings=mail.mailboxes"
                  className="bg-text text-ground rounded-full px-4 py-2 text-[13px] font-medium no-underline"
                >
                  Connect your first mailbox
                </Link>
              }
            />
          </Card>
        </Page>
      </Shell>
    );
  }

  const [counts, list, thread] = await Promise.all([
    boxCounts(),
    listMail({
      box: state.box,
      account: state.account,
      folder: state.folder as MailFolder | null,
      filters: { unread: state.unread, toMe: state.toMe, attachments: state.attachments, vip: state.vip },
      sort: state.sort ?? undefined,
      q: state.q,
      limit: 60,
    }),
    state.thread ? getThread(state.thread) : Promise.resolve(null),
  ]);

  return (
    <Shell crumbs={[{ label: "Mail" }]}>
      <Page full>
        <PageTitle title="Mail" actions={<MailHeaderActions view="list" />} />
        <MailInbox
        counts={counts}
        list={list}
        state={state}
        initialThread={thread}
        accounts={base.composeAccounts}
        mine={base.mine}
        tz={base.tz}
        undoSeconds={base.undoSeconds}
        replyFromReceiving={base.settings.sending.replyFromReceiving}
        defaultSort={base.settings.defaultSort}
        ai={base.ai}
        />
      </Page>
      <MailChrome accounts={base.composeAccounts} undoSeconds={base.undoSeconds} sendLater={base.settings.sending.sendLater} />
    </Shell>
  );
}
