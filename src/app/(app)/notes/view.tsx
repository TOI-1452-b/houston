// Owned by milestone "10 · Notes" (VITA-133). Shared server view for /notes and /notes/[id].
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { NewNoteButton, NotesApp } from "@/components/notes/NotesApp";
import { filterFromParams, type NotesFilter } from "@/components/notes/filter";
import { requireModule } from "@/server/guards";
import { facets, getNote, getQuickNote, listFolders, listNotes, purgeEmptyNotes } from "@/server/notes/service";

export type NotesSearchParams = Record<string, string | string[] | undefined>;

function listArgs(f: NotesFilter) {
  return { q: f.q, folder: f.folder, tag: f.tag, blockType: f.has, deleted: f.deleted, limit: 200 };
}

export async function NotesView({ id, create, searchParams = {} }: { id?: number; create?: boolean; searchParams?: NotesSearchParams }) {
  await requireModule("notes");
  await getQuickNote(); // make sure the overview's quick note exists
  await purgeEmptyNotes(); // empty notes left behind by a closed tab (ux-rules 5.1)
  const filter = filterFromParams(searchParams);
  const [list, f, folders] = await Promise.all([listNotes(listArgs(filter)), facets(), listFolders()]);
  let selected = id ? await getNote(id, { includeDeleted: true }) : null;
  if (!selected && !create) {
    // The editor shows the first note of the current filter (pinned first when unfiltered).
    const firstId = (!filter.active && list.find((n) => n.pinned && !n.isQuick)?.id) || list[0]?.id;
    selected = firstId ? await getNote(firstId, { includeDeleted: filter.deleted }) : null;
  }
  return (
    <Shell crumbs={[{ label: "Notes", href: "/notes" }]}>
      <Page full>
        <PageTitle title="Notes" actions={<NewNoteButton />} />
        <NotesApp
          initialNotes={list}
          initialFacets={f}
          initialNote={selected}
          initialFilter={filter}
          folders={folders}
          createOnMount={create}
          deepLinked={!!id && !!selected}
        />
      </Page>
    </Shell>
  );
}
