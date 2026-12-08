// Deep link to one note (/notes/{id}); used by MCP responses and ⌘K.
import { notFound } from "next/navigation";
import { NotesView } from "../view";

export default async function NotePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <NotesView id={id} />;
}
