// Contacts (mail profiles + address books) and the project inbound channel.
// `contactsMailTools` are listed under the mail module, `contactsProjectTools` under projects.
// Contact ids also accept an address or a unique name; project ids also accept a name.
// Every response returns a `link`. Address-book tokens are never returned.
import { z } from "zod";
import * as contacts from "@/server/contacts";
import { inboundUnreadCounts, listInbound, markInboundRead } from "@/server/projects/inbound";
import { listProjects, resolveProjectId } from "@/server/projects/service";
import type { ToolDef } from "../types";

const ACTOR = "claude_mcp" as const;
const contactRef = z.union([z.number().int(), z.string().min(1)]).describe('Contact id, an address or a name, e.g. 12, "lena@acme.com", "Lena Weber"');
const projectRef = z.union([z.number().int(), z.string().min(1)]).describe('Project id or name, e.g. 3 or "Atlas"');
const projectLink = (id: number) => `/projects/${id}?inbox=1`;

/** Dates → ISO strings before guardrails see the data. */
const t = <S extends z.ZodRawShape>(d: ToolDef<S>) =>
  ({
    ...d,
    handler: async (args) => {
      const res = await d.handler(args);
      return res.data === undefined ? res : { ...res, data: JSON.parse(JSON.stringify(res.data)) };
    },
  }) as ToolDef<S> as unknown as ToolDef;

const withLinks = (rows: contacts.ContactRow[]) => rows.map((c) => ({ ...c, link: contacts.contactLink(c.id) }));

export const contactsMailTools: ToolDef[] = [
  t({
    name: "list_contacts",
    description:
      "List contacts synced from the mail accounts (senders, people I wrote to, address books). filter: people (default, real people), correspondents (I wrote to them), addressbook, assigned (in a project), all (every sender incl. no-reply and lists).",
    input: {
      filter: z.enum(contacts.CONTACT_FILTERS).optional(),
      project: projectRef.optional().describe("Only contacts assigned to this project"),
      q: z.string().optional().describe("Search name, address or company"),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      const projectId = a.project != null ? await resolveProjectId(a.project) : null;
      const r = await contacts.listContacts({ filter: a.filter, projectId, q: a.q, limit: a.limit ?? 50, offset: a.offset });
      return { data: { total: r.total, contacts: withLinks(r.contacts) }, link: "/mail/contacts" };
    },
  }),
  t({
    name: "search_contacts",
    description: "Find contacts by name, address or company (all kinds).",
    input: { q: z.string().min(1), limit: z.number().int().min(1).max(50).optional() },
    readOnly: true,
    handler: async (a) => {
      const r = await contacts.searchContacts(a.q, a.limit ?? 20);
      return { data: { total: r.total, contacts: withLinks(r.contacts) }, link: `/mail/contacts?q=${encodeURIComponent(a.q)}&filter=all` };
    },
  }),
  t({
    name: "get_contact",
    description: "One contact: addresses, phones, company, projects, which accounts it was synced from (with mail counts) and the last 10 mails.",
    input: { contact: contactRef },
    readOnly: true,
    handler: async (a) => {
      const id = await contacts.resolveContactId(a.contact);
      const c = await contacts.getContact(id);
      if (!c) return { error: "Contact not found", link: "/mail/contacts" };
      return {
        data: {
          ...c,
          projects: c.projects.map((p) => ({ ...p, link: projectLink(p.id) })),
          chatLink: c.conversationId ? `/mail/chat/${c.conversationId}` : null,
        },
        link: contacts.contactLink(id),
      };
    },
  }),
  t({
    name: "assign_contact_to_project",
    description:
      "Assign a contact to a project. Mail from any of the contact's addresses then also shows in the project's inbox (a reference; the mail stays in the mail inbox, unchanged). Pulls in the last backfill_days days of mail (default 30); mail already read arrives read.",
    input: { contact: contactRef, project: projectRef, backfill_days: z.number().int().min(0).max(365).optional() },
    handler: async (a) => {
      const r = await contacts.assignContact(a.contact, a.project, { actor: ACTOR, backfillDays: a.backfill_days });
      return { data: r, link: projectLink(r.projectId) };
    },
  }),
  t({
    name: "unassign_contact_from_project",
    description: "Remove a contact from a project. New mail is no longer routed there; items already in the project stay as history.",
    input: { contact: contactRef, project: projectRef },
    handler: async (a) => {
      const r = await contacts.unassignContact(a.contact, a.project, { actor: ACTOR });
      return { data: r, link: projectLink(r.projectId) };
    },
  }),
  t({
    name: "sync_contacts",
    description:
      "Sync contacts now: correspondents from synced mail and (address_books, default true) the Google / Microsoft address books where the connection allows it. full: recount all mail from the start.",
    input: { address_books: z.boolean().optional(), full: z.boolean().optional() },
    handler: async (a) => {
      const r = await contacts.syncContacts({ addressBooks: a.address_books, full: a.full });
      return { data: { ...r, status: await contacts.getContactSyncStatus() }, link: "/mail/contacts" };
    },
  }),
  t({
    name: "get_contact_sync_status",
    description: "When contacts were last synced, per-account address-book status (ok / no_scope / unsupported / error) and how far mail routing is.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await contacts.getContactSyncStatus(), link: "/mail/contacts" }),
  }),
];

export const contactsProjectTools: ToolDef[] = [
  t({
    name: "list_project_inbound",
    description:
      "Inbound items of a project (mail from its assigned contacts; references, the mail itself stays in the inbox). Without a project: all projects that have unread items, with counts.",
    input: {
      project: projectRef.optional(),
      unread_only: z.boolean().optional(),
      limit: z.number().int().min(1).max(200).optional(),
      offset: z.number().int().min(0).optional(),
    },
    readOnly: true,
    handler: async (a) => {
      if (a.project == null) {
        const counts = await inboundUnreadCounts();
        const all = await listProjects({ includeArchived: true });
        const rows = all
          .filter((p) => counts.has(p.id))
          .map((p) => ({ id: p.id, name: p.name, unread: counts.get(p.id) ?? 0, link: projectLink(p.id) }));
        return { data: { projects: rows }, link: "/projects" };
      }
      const projectId = await resolveProjectId(a.project);
      const r = await listInbound({ projectId, unreadOnly: a.unread_only, limit: a.limit ?? 50, offset: a.offset });
      return {
        data: {
          total: r.total,
          items: r.items.map((i) => ({
            id: i.id,
            source: i.source,
            title: i.title,
            snippet: i.snippet,
            from: i.actorName ? `${i.actorName} <${i.actorAddress}>` : i.actorAddress,
            contactId: i.contactId,
            mailId: i.source === "mail" ? Number(i.sourceRef) : null,
            occurredAt: i.occurredAt,
            read: i.readAt != null,
            link: i.link ?? projectLink(projectId),
          })),
        },
        link: projectLink(projectId),
      };
    },
  }),
  t({
    name: "mark_inbound_read",
    description:
      "Mark project inbound items read (ids, or every item of a project). read: false marks them unread. Only changes the project's badge, never the mail's own read state.",
    input: {
      ids: z.array(z.number().int()).optional(),
      project: projectRef.optional(),
      read: z.boolean().optional(),
    },
    handler: async (a) => {
      if (!a.ids?.length && a.project == null) return { error: "Give ids or a project", link: "/projects" };
      const projectId = a.project != null ? await resolveProjectId(a.project) : undefined;
      const changed = await markInboundRead({ ids: a.ids, projectId, read: a.read ?? true });
      return { data: { changed, read: a.read ?? true }, link: projectId ? projectLink(projectId) : "/projects" };
    },
  }),
];
