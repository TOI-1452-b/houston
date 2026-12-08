// Owned by milestone "10 · Notes" (VITA-133). Shared server view for /notes and /notes/[id].
import { Shell } from "@/components/shell/Shell";
import { Page, PageTitle } from "@/components/ui/layout";
import { NewNoteButton, NotesApp } from "@/components/notes/NotesApp";
import { requireModule } from "@/server/guards";
import { facets, getNote, getQuickNote, listFolders, listNotes } from "@/server/notes/service";

export async function NotesView({ id, create }: { id?: number; create?: boolean }) {
  await requireModule("notes");
  await getQuickNote(); // make sure the overview's quick note exists
  const [list, f, folders] = await Promise.all([listNotes({ limit: 200 }), facets(), listFolders()]);
  let selected = id ? await getNote(id, { includeDeleted: true }) : null;
  if (!selected && !create) {
    const firstId = list.find((n) => n.pinned && !n.isQuick)?.id ?? list[0]?.id;
    selected = firstId ? await getNote(firstId) : null;
  }
  return (
    <Shell crumbs={[{ label: "Notes", href: "/notes" }]}>
      <Page full>
        <PageTitle title="Notes" actions={<NewNoteButton />} />
        <NotesApp
          initialNotes={list}
          initialFacets={f}
          initialNote={selected}
          folders={folders}
          createOnMount={create}
          deepLinked={!!id && !!selected}
        />
      </Page>
    </Shell>
  );
}
