// Mail › Contacts: people synced from the mail accounts and address books, with project assignment.
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle, Panels } from "@/components/ui/layout";
import { ContactDetailView } from "@/components/contacts/ContactDetail";
import { ContactList } from "@/components/contacts/ContactList";
import { MailChrome } from "@/components/mail/MailChrome";
import { MailHeaderActions } from "@/components/mail/MailHeaderActions";
import { requireModule } from "@/server/guards";
import { CONTACT_FILTERS, getContact, getContactSyncStatus, listContacts, type ContactFilter } from "@/server/contacts";
import { mailPageBase } from "@/server/mail/page-data";
import { projectOptions } from "@/server/projects/service";

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export default async function MailContactsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  await requireModule("mail");
  const sp = await searchParams;
  const f = one(sp.filter);
  const filter: ContactFilter = (CONTACT_FILTERS as readonly string[]).includes(f ?? "") ? (f as ContactFilter) : "people";
  const q = one(sp.q)?.trim() || null;
  const selected = Number(one(sp.contact)) || null;
  const [base, list, detail, status, projects] = await Promise.all([
    mailPageBase(),
    listContacts({ filter, q, limit: 300 }),
    selected ? getContact(selected) : Promise.resolve(null),
    getContactSyncStatus(),
    projectOptions(),
  ]);
  return (
    <Shell crumbs={[{ label: "Mail", href: "/mail?box=focus" }, { label: "Contacts", href: detail ? "/mail/contacts" : undefined }, ...(detail ? [{ label: detail.name ?? detail.primaryAddress }] : [])]}>
      <Page full>
        <PageTitle title="Mail" actions={<MailHeaderActions view="contacts" />} />
        <Panels className="min-h-[560px] flex-1 grid-rows-[minmax(0,1fr)]">
          <div className="flex min-h-0 min-w-0 gap-px">
          <ContactList
            rows={JSON.parse(JSON.stringify(list.contacts))}
            total={list.total}
            filter={filter}
            q={q}
            selected={detail?.id ?? null}
            lastSyncAt={status.lastMailSyncAt}
            tz={base.tz}
          />
          {detail ? (
            <ContactDetailView key={detail.id} contact={JSON.parse(JSON.stringify(detail))} projects={projects} tz={base.tz} />
          ) : (
            <div className="bg-card text-muted hidden min-w-0 flex-[1_1_560px] items-center justify-center p-8 text-center text-sm md:flex">
              {base.accounts.length
                ? "Pick a contact to see their addresses, projects and recent mail."
                : "Connect a mailbox in Mail settings to sync your contacts."}
            </div>
          )}
          </div>
        </Panels>
      </Page>
      <MailChrome accounts={base.composeAccounts} undoSeconds={base.undoSeconds} sendLater={base.settings.sending.sendLater} />
    </Shell>
  );
}
