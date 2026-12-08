// Owned by milestone "5 · Reading" (VITA-116). Every stored PDF is an MCP resource cc://files/{id}
// (metadata + outline), so it shows up in Claude Desktop's attach menu.
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import { getBook, listBooks } from "@/server/reading/books";
import { getOutline } from "@/server/reading/text";

export function registerReadingResources(server: McpServer) {
  server.registerResource(
    "files",
    new ResourceTemplate("cc://files/{id}", {
      list: async () => ({
        resources: (await listBooks())
          .filter((b) => b.hasFile)
          .map((b) => ({
            uri: `cc://files/${b.id}`,
            name: b.title,
            description: [b.author, b.pages ? `${b.pages} pages` : null, b.pinned ? "pinned" : null].filter(Boolean).join(" · "),
            mimeType: "application/json",
          })),
      }),
    }),
    { title: "Stored PDFs", description: "PDFs in the Reading library: metadata and chapter outline. Use get_file_text for the text.", mimeType: "application/json" },
    async (uri, { id }) => {
      const b = await getBook(Number(Array.isArray(id) ? id[0] : id));
      if (!b) throw new Error("File not found.");
      const outline = await getOutline(b.id, b.pages).catch(() => null);
      const data = {
        id: b.id,
        title: b.title,
        author: b.author,
        pages: b.pages,
        textStatus: b.textStatus,
        pinned: b.pinned,
        position: b.page,
        percent: b.percent,
        outline: outline?.chapters ?? [],
        hint: "Call get_file_text (max 20 pages per call) or summarize_file with this id.",
      };
      return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(data, null, 2) }] };
    },
  );
}
