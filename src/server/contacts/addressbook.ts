// Provider address books (pure over fetch, no DB): scope detection, parsers and paging for the
// Google People API and Microsoft Graph contacts. Unit-tested with a mocked fetch (addressbook.test.ts).
import { normalizeAddress } from "@/server/mail/addresses";
import { normalizeScope } from "@/server/connections/providers";

export type AddressBookProvider = "google" | "microsoft";

export type AddressBookEntry = {
  /** Provider id (Google resourceName, Graph contact id). */
  remoteId: string;
  name: string | null;
  company: string | null;
  /** Normalized, deduped. */
  emails: string[];
  phones: string[];
};

export const GOOGLE_CONTACT_SCOPES = {
  connections: ["https://www.googleapis.com/auth/contacts.readonly", "https://www.googleapis.com/auth/contacts"],
  other: ["https://www.googleapis.com/auth/contacts.other.readonly"],
};
export const MICROSOFT_CONTACT_SCOPES = ["contacts.read", "contacts.readwrite", "contacts.read.shared", "contacts.readwrite.shared"];

/** Which address-book parts the granted scopes allow. Nothing granted = do not call the provider. */
export function contactScopes(provider: AddressBookProvider, scopes: string[]): { contacts: boolean; other: boolean } {
  const have = new Set(scopes.map(normalizeScope));
  if (provider === "google") {
    return {
      contacts: GOOGLE_CONTACT_SCOPES.connections.some((s) => have.has(normalizeScope(s))),
      other: GOOGLE_CONTACT_SCOPES.other.some((s) => have.has(normalizeScope(s))),
    };
  }
  return { contacts: MICROSOFT_CONTACT_SCOPES.some((s) => have.has(s)), other: false };
}

export const hasContactScope = (provider: AddressBookProvider, scopes: string[]) => {
  const s = contactScopes(provider, scopes);
  return s.contacts || s.other;
};

const plausible = (a: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(a);
const uniq = (xs: (string | null | undefined)[]) => [...new Set(xs.map((x) => (x ?? "").trim()).filter(Boolean))];
const emails = (xs: (string | null | undefined)[]) => uniq(xs.map((x) => normalizeAddress(x ?? ""))).filter(plausible);

/* ---------------- Google People API ---------------- */

type GPerson = {
  resourceName?: string;
  names?: { displayName?: string; metadata?: { primary?: boolean } }[];
  emailAddresses?: { value?: string }[];
  organizations?: { name?: string }[];
  phoneNumbers?: { value?: string; canonicalForm?: string }[];
};

export function parseGooglePerson(p: GPerson): AddressBookEntry | null {
  if (!p.resourceName) return null;
  const name = (p.names?.find((n) => n.metadata?.primary) ?? p.names?.[0])?.displayName?.trim() || null;
  return {
    remoteId: p.resourceName,
    name,
    company: p.organizations?.find((o) => o.name?.trim())?.name?.trim() ?? null,
    emails: emails((p.emailAddresses ?? []).map((e) => e.value)),
    phones: uniq((p.phoneNumbers ?? []).map((n) => n.value ?? n.canonicalForm)),
  };
}

/* ---------------- Microsoft Graph ---------------- */

type GContact = {
  id?: string;
  displayName?: string;
  givenName?: string;
  surname?: string;
  companyName?: string;
  emailAddresses?: { name?: string; address?: string }[];
  businessPhones?: string[];
  homePhones?: string[];
  mobilePhone?: string | null;
};

export function parseGraphContact(c: GContact): AddressBookEntry | null {
  if (!c.id) return null;
  const name = c.displayName?.trim() || [c.givenName, c.surname].filter(Boolean).join(" ").trim() || null;
  return {
    remoteId: c.id,
    name,
    company: c.companyName?.trim() || null,
    emails: emails((c.emailAddresses ?? []).map((e) => e.address)),
    phones: uniq([c.mobilePhone, ...(c.businessPhones ?? []), ...(c.homePhones ?? [])]),
  };
}

/* ---------------- Fetch with paging ---------------- */

export const PEOPLE_API = "https://people.googleapis.com/v1";
export const GRAPH_API = "https://graph.microsoft.com/v1.0";
const MAX_PAGES = 100;

export class AddressBookError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

async function getJson<T>(fetchFn: typeof fetch, url: string, token: string): Promise<T> {
  const res = await fetchFn(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" } });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const b = (await res.json()) as { error?: { message?: string } | string };
      msg = typeof b.error === "string" ? b.error : (b.error?.message ?? msg);
    } catch {
      // not JSON
    }
    throw new AddressBookError(`Address book request failed: ${msg}`, res.status);
  }
  return (await res.json()) as T;
}

/** All entries (with paging). `other` also reads Google's "Other contacts" (people I mailed). */
export async function fetchAddressBook(
  provider: AddressBookProvider,
  token: string,
  opts: { contacts: boolean; other: boolean },
  fetchFn: typeof fetch = fetch,
): Promise<AddressBookEntry[]> {
  const out: AddressBookEntry[] = [];
  const push = (e: AddressBookEntry | null) => e && out.push(e);
  if (provider === "google") {
    if (opts.contacts) {
      let pageToken: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const q = new URLSearchParams({ personFields: "names,emailAddresses,organizations,phoneNumbers", pageSize: "1000" });
        if (pageToken) q.set("pageToken", pageToken);
        const b = await getJson<{ connections?: GPerson[]; nextPageToken?: string }>(fetchFn, `${PEOPLE_API}/people/me/connections?${q}`, token);
        for (const p of b.connections ?? []) push(parseGooglePerson(p));
        pageToken = b.nextPageToken;
        if (!pageToken) break;
      }
    }
    if (opts.other) {
      let pageToken: string | undefined;
      for (let i = 0; i < MAX_PAGES; i++) {
        const q = new URLSearchParams({ readMask: "names,emailAddresses,phoneNumbers", pageSize: "1000" });
        if (pageToken) q.set("pageToken", pageToken);
        const b = await getJson<{ otherContacts?: GPerson[]; nextPageToken?: string }>(fetchFn, `${PEOPLE_API}/otherContacts?${q}`, token);
        for (const p of b.otherContacts ?? []) push(parseGooglePerson(p));
        pageToken = b.nextPageToken;
        if (!pageToken) break;
      }
    }
    return out;
  }
  if (!opts.contacts) return out;
  let url: string | undefined =
    `${GRAPH_API}/me/contacts?$top=200&$select=id,displayName,givenName,surname,companyName,emailAddresses,businessPhones,homePhones,mobilePhone`;
  for (let i = 0; i < MAX_PAGES && url; i++) {
    const b: { value?: GContact[]; "@odata.nextLink"?: string } = await getJson(fetchFn, url, token);
    for (const c of b.value ?? []) push(parseGraphContact(c));
    const next = b["@odata.nextLink"];
    // Never send the token anywhere but Graph.
    url = next && next.startsWith(`${GRAPH_API}/`) ? next : undefined;
  }
  return out;
}
