// Owned by milestone "10 · Notes" (VITA-133, VITA-135, VITA-142). Design: docs/design/project/Notes.dc.html.
import { NotesView, type NotesSearchParams } from "./view";

export default async function NotesPage({ searchParams }: { searchParams: Promise<NotesSearchParams> }) {
  const sp = await searchParams;
  return <NotesView create={sp.new === "1"} searchParams={sp} />;
}
