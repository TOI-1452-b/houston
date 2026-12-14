import { describe, expect, it, vi } from "vitest";
import { GRAPH_API, PEOPLE_API, contactScopes, fetchAddressBook, hasContactScope, parseGooglePerson, parseGraphContact } from "./addressbook";

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

describe("contact scope detection", () => {
  it("google: contacts and other contacts", () => {
    expect(contactScopes("google", ["https://www.googleapis.com/auth/gmail.modify"])).toEqual({ contacts: false, other: false });
    expect(contactScopes("google", ["https://www.googleapis.com/auth/contacts.readonly"])).toEqual({ contacts: true, other: false });
    expect(contactScopes("google", ["https://www.googleapis.com/auth/contacts.other.readonly"])).toEqual({ contacts: false, other: true });
    expect(hasContactScope("google", ["openid", "email"])).toBe(false);
  });
  it("microsoft: Contacts.Read with or without the Graph prefix, any case", () => {
    expect(hasContactScope("microsoft", ["mail.readwrite", "mail.send"])).toBe(false);
    expect(hasContactScope("microsoft", ["Contacts.Read"])).toBe(true);
    expect(hasContactScope("microsoft", ["https://graph.microsoft.com/Contacts.ReadWrite"])).toBe(true);
  });
});

describe("parsers", () => {
  it("google person: primary name, normalized deduped emails, company, phones", () => {
    expect(
      parseGooglePerson({
        resourceName: "people/c1",
        names: [{ displayName: "L. W." }, { displayName: "Lena Weber", metadata: { primary: true } }],
        emailAddresses: [{ value: "Lena@Acme.com" }, { value: "lena@acme.com" }, { value: "lena@home.de" }, { value: "nope" }],
        organizations: [{ name: "Acme" }],
        phoneNumbers: [{ value: "+49 30 1234" }, { value: "+49 30 1234" }],
      }),
    ).toEqual({ remoteId: "people/c1", name: "Lena Weber", company: "Acme", emails: ["lena@acme.com", "lena@home.de"], phones: ["+49 30 1234"] });
    expect(parseGooglePerson({})).toBeNull();
  });
  it("graph contact: display name or given + surname, all phone kinds", () => {
    expect(
      parseGraphContact({
        id: "AAA",
        givenName: "Tom",
        surname: "Berg",
        companyName: "Berg GmbH",
        emailAddresses: [{ address: "tom@berg.de", name: "Tom" }],
        mobilePhone: "0170 1",
        businessPhones: ["030 2"],
        homePhones: [],
      }),
    ).toEqual({ remoteId: "AAA", name: "Tom Berg", company: "Berg GmbH", emails: ["tom@berg.de"], phones: ["0170 1", "030 2"] });
  });
});

describe("fetchAddressBook paging", () => {
  it("google: follows nextPageToken for connections and other contacts", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const u = new URL(String(url));
      if (u.pathname.endsWith("/people/me/connections")) {
        return u.searchParams.get("pageToken") === "p2"
          ? json({ connections: [{ resourceName: "people/2", emailAddresses: [{ value: "b@x.com" }] }] })
          : json({ connections: [{ resourceName: "people/1", emailAddresses: [{ value: "a@x.com" }] }], nextPageToken: "p2" });
      }
      return json({ otherContacts: [{ resourceName: "otherContacts/9", emailAddresses: [{ value: "c@x.com" }] }] });
    });
    const out = await fetchAddressBook("google", "tok", { contacts: true, other: true }, f as unknown as typeof fetch);
    expect(out.map((e) => e.remoteId)).toEqual(["people/1", "people/2", "otherContacts/9"]);
    expect(f).toHaveBeenCalledTimes(3);
    expect(String(f.mock.calls[0][0])).toContain(`${PEOPLE_API}/people/me/connections`);
    const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer tok");
  });

  it("graph: follows @odata.nextLink, never to another host", async () => {
    const f = vi.fn(async (url: string | URL | Request) => {
      const s = String(url);
      if (s.includes("skiptoken=2")) return json({ value: [{ id: "2", emailAddresses: [{ address: "b@x.com" }] }], "@odata.nextLink": "https://evil.example.com/steal" });
      return json({ value: [{ id: "1", emailAddresses: [{ address: "a@x.com" }] }], "@odata.nextLink": `${GRAPH_API}/me/contacts?$skiptoken=2` });
    });
    const out = await fetchAddressBook("microsoft", "tok", { contacts: true, other: false }, f as unknown as typeof fetch);
    expect(out.map((e) => e.remoteId)).toEqual(["1", "2"]);
    expect(f).toHaveBeenCalledTimes(2);
  });

  it("no scope: no request", async () => {
    const f = vi.fn();
    expect(await fetchAddressBook("microsoft", "tok", { contacts: false, other: false }, f as unknown as typeof fetch)).toEqual([]);
    expect(f).not.toHaveBeenCalled();
  });

  it("errors carry the provider message and status", async () => {
    const f = vi.fn(async () => json({ error: { message: "People API has not been used in project" } }, 403));
    await expect(fetchAddressBook("google", "tok", { contacts: true, other: false }, f as unknown as typeof fetch)).rejects.toMatchObject({
      status: 403,
      message: expect.stringContaining("People API"),
    });
  });
});
