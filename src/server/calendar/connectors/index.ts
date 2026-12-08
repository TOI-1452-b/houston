// Connector registry: provider → implementation. Adding a provider = one line here.
import type { CalendarConnector, ConnectorContext, Provider } from "./types";
import { googleConnector } from "./google";
import { microsoftConnector } from "./microsoft";
import { icloudConnector } from "./icloud";
import { protonConnector } from "./proton";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Factory = (creds: any, ctx: ConnectorContext) => CalendarConnector;

export const CONNECTORS: Record<Provider, Factory> = {
  google: googleConnector,
  microsoft: microsoftConnector,
  icloud: icloudConnector,
  proton: protonConnector,
};

export const PROVIDER_LABEL: Record<Provider, string> = {
  google: "Google",
  microsoft: "Microsoft",
  icloud: "iCloud",
  proton: "Proton",
};

/** Static capabilities per provider (UI uses these without credentials). */
export const PROVIDER_POLL_SECONDS: Record<Provider, number> = {
  google: 120,
  microsoft: 120,
  icloud: 300,
  proton: 900,
};

export const PROVIDER_WRITABLE: Record<Provider, boolean> = {
  google: true,
  microsoft: true,
  icloud: true,
  proton: false,
};
