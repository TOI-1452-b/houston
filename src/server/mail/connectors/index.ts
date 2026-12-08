// Connector factory: account row → connector instance.
import type { MailMethod, MailProvider } from "@/db/schema/mail";
import type { CredentialSaver, MailConnector, MailCredentials } from "./types";
import { GmailConnector } from "./gmail";
import { GraphConnector } from "./graph";
import { ImapConnector } from "./imap";

export type ConnectorAccount = {
  id: number;
  provider: MailProvider;
  method: MailMethod;
  address: string;
};

export function createConnector(
  account: ConnectorAccount,
  creds: MailCredentials,
  onCredentials: CredentialSaver,
): MailConnector {
  const opts = { accountId: account.id, address: account.address, onCredentials };
  switch (account.method) {
    case "gmail_api":
      if (creds.kind !== "oauth") throw new Error("Gmail API needs OAuth credentials");
      return new GmailConnector(creds, opts);
    case "graph":
      if (creds.kind !== "oauth") throw new Error("Microsoft Graph needs OAuth credentials");
      return new GraphConnector(creds, opts);
    case "imap_password":
    case "proton_bridge":
      if (creds.kind !== "password") throw new Error("IMAP needs a password");
      return new ImapConnector(creds, { ...opts, provider: account.provider, method: account.method });
  }
}

export * from "./types";
