// Deep link to one note (/notes/{id}); used by MCP responses and ⌘K. Filters (?folder, ?tag, ?has, ?q) carry over.
import { notFound } from "next/navigation";
import { NotesView, type NotesSearchParams } from "../view";

export default async function NotePage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<NotesSearchParams> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id) || id <= 0) notFound();
  return <NotesView id={id} searchParams={await searchParams} />;
}
