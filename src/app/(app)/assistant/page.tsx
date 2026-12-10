// The Assistant page was plain settings: its MCP card, urgency rules and sources live in the
// settings modal now (Settings › Claude and MCP, Settings › News and urgency). Old links land on
// the overview with the modal open; `#urgency`, `#rules` and `#sources` survive the redirect as a
// hash, which the modal maps to the News rows.
import { redirect } from "next/navigation";
import { settingsHref } from "@/lib/settings-sections";

export default function AssistantRedirect() {
  redirect(settingsHref("mcp"));
}
