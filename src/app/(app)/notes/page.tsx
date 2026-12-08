// Owned by milestone "10 · Notes" (VITA-133, VITA-135). Design: docs/design/project/Notes.dc.html.
import { NotesView } from "./view";

export default async function NotesPage({ searchParams }: { searchParams: Promise<{ new?: string }> }) {
  const sp = await searchParams;
  return <NotesView create={sp.new === "1"} />;
}
