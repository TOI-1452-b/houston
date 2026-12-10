// Owned by "Connections" (VITA-153). Always on (core group): which accounts are connected, and a link
// to start a sign-in. Connecting itself needs the browser, so MCP can only hand out the link.
import { z } from "zod";
import { connectLink, listConnectionsForMcp, setupStatus } from "@/server/connections";
import type { ToolDef } from "../types";
import { settingsHref } from "@/lib/settings-sections";

const tool = <S extends z.ZodRawShape>(t: ToolDef<S>) => t as unknown as ToolDef;

export const connectionsTools: ToolDef[] = [
  tool({
    name: "list_connections",
    description:
      "Connected accounts (Google, Microsoft, iCloud, Proton): provider, account email, status (Connected / Syncing / Needs reconnect), modules (calendar, mail), last sync. Never returns tokens or passwords.",
    input: {},
    readOnly: true,
    handler: async () => ({ data: await listConnectionsForMcp(), link: settingsHref("connections") }),
  }),
  tool({
    name: "get_connect_link",
    description:
      "Link that starts 'Continue with Google / Microsoft' in the browser (sign-in can't happen through MCP). Give it to the user to open. iCloud and Proton are set up in Settings › Connections instead.",
    input: { provider: z.enum(["google", "microsoft"]) },
    readOnly: true,
    handler: async ({ provider }) => {
      const s = (await setupStatus())[provider];
      if (!s.configured) {
        return {
          data: {
            ready: false,
            message: `${provider === "google" ? "Google" : "Microsoft"} sign-in needs a one-time setup in Settings › Connections first.`,
          },
          link: settingsHref("connections"),
        };
      }
      return {
        data: {
          ready: true,
          url: connectLink(provider),
          message: "Open this link in the browser where you are signed in to the dashboard.",
        },
        link: settingsHref("connections"),
      };
    },
  }),
];
