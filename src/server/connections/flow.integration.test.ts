// Connect flow end-to-end against the local Postgres with mocked Google endpoints (VITA-153):
// start (state + PKCE cookie) → callback → calendar + mail linked → dead refresh token → reconnect → disconnect.
//   CONNECT_IT=1 pnpm vitest run src/server/connections/flow.integration.test.ts
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { db } from "@/db";
import { calendarAccounts, connections, mailAccounts, settings } from "@/db/schema";
import { setSetting } from "@/lib/settings";
import { checkConnection, disconnectConnection, finishConnect, listConnectionCards, startConnect } from "./index";

const email = `it-${Date.now().toString(36)}@gmail.example`;
const calls: { url: string; body: URLSearchParams }[] = [];
let refreshResponse: { status: number; body: unknown } = { status: 200, body: { access_token: "at-2", expires_in: 3600 } };

const fakeFetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = String(input);
  const body = new URLSearchParams(typeof init?.body === "string" ? init.body : "");
  calls.push({ url, body });
  const json = (b: unknown, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
  if (url === "https://oauth2.googleapis.com/token") {
    if (body.get("grant_type") === "authorization_code") {
      return json({
        access_token: "at-1",
        refresh_token: "rt-secret-1",
        expires_in: 3600,
        scope: "openid email profile https://www.googleapis.com/auth/calendar.events https://www.googleapis.com/auth/calendar.readonly https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send",
      });
    }
    return json(refreshResponse.body, refreshResponse.status);
  }
  if (url === "https://oauth2.googleapis.com/revoke") return json({});
  if (url.startsWith("https://openidconnect.googleapis.com/v1/userinfo")) return json({ email, name: "IT User" });
  if (url.includes("/users/me/calendarList")) {
    return json({ items: [{ id: "primary-id", summary: "Personal", accessRole: "owner", primary: true }, { id: "work-id", summary: "Work", accessRole: "writer" }] });
  }
  if (url.includes("gmail.googleapis.com")) return json({ emailAddress: email, historyId: "1", messages: [], labels: [] });
  return json({}, 404);
});

const run = process.env.CONNECT_IT ? describe : describe.skip;

run("connect flow (local DB, mocked Google)", () => {
  let connectionId = 0;
  const savedSettings: { key: string; value: unknown; secret: boolean }[] = [];

  beforeAll(async () => {
    vi.stubGlobal("fetch", fakeFetch);
    savedSettings.push(...(await db.select().from(settings).where(inArray(settings.key, ["google.clientId", "google.clientSecret"]))));
    await setSetting("google.clientId", "123-it.apps.googleusercontent.com");
    await setSetting("google.clientSecret", "it-secret");
  });

  afterAll(async () => {
    vi.unstubAllGlobals();
    await db.delete(calendarAccounts).where(eq(calendarAccounts.accountName, email));
    await db.delete(mailAccounts).where(eq(mailAccounts.address, email));
    await db.delete(connections).where(eq(connections.email, email));
    await db.delete(settings).where(inArray(settings.key, ["google.clientId", "google.clientSecret"]));
    for (const s of savedSettings) await db.insert(settings).values(s);
  });

  it("rejects a callback whose state does not match the cookie", async () => {
    const { cookie } = await startConnect("google", { modules: ["calendar", "mail"] });
    await expect(finishConnect("google", new URLSearchParams({ state: "forged", code: "c" }), cookie, fakeFetch)).rejects.toThrow(/expired or was started in another browser/);
    await expect(finishConnect("google", new URLSearchParams({ state: "x", code: "c" }), undefined, fakeFetch)).rejects.toThrow();
  });

  it("start → callback connects calendar and mail with one sign-in, tokens encrypted", async () => {
    const { url, cookie } = await startConnect("google", { modules: ["calendar", "mail"], returnTo: "/calendar" });
    const q = new URL(url).searchParams;
    const r = await finishConnect("google", new URLSearchParams({ state: q.get("state")!, code: "auth-code" }), cookie, fakeFetch);
    connectionId = r.connectionId;
    expect(r).toMatchObject({ email, returnTo: "/calendar", mail: true });
    expect(r.calendars).toEqual(["Personal", "Work"]);

    const exchange = calls.find((c) => c.body.get("grant_type") === "authorization_code")!;
    expect(exchange.body.get("code_verifier")).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const [row] = await db.select().from(connections).where(eq(connections.id, connectionId));
    expect(row.tokens).not.toContain("rt-secret-1");
    const [cal] = await db.select().from(calendarAccounts).where(eq(calendarAccounts.connectionId, connectionId));
    expect(cal).toMatchObject({ provider: "google", status: "ok", accountName: email });
    const [mb] = await db.select().from(mailAccounts).where(eq(mailAccounts.connectionId, connectionId));
    expect(mb).toMatchObject({ provider: "gmail", method: "gmail_api", address: email });

    const card = (await listConnectionCards()).find((c) => c.connectionId === connectionId)!;
    expect(card).toMatchObject({ calendar: { linked: true }, mail: { linked: true, address: email } });
    expect(JSON.stringify(card)).not.toMatch(/rt-secret|at-1/);
  });

  it("a revoked refresh token marks the card, calendar and mail as needing reconnect", async () => {
    refreshResponse = { status: 400, body: { error: "invalid_grant", error_description: "Token has been expired or revoked." } };
    expect(await checkConnection(connectionId, fakeFetch)).toBe("reconnect");
    const card = (await listConnectionCards()).find((c) => c.connectionId === connectionId)!;
    expect(card.status).toBe("reconnect");
    const [cal] = await db.select().from(calendarAccounts).where(eq(calendarAccounts.connectionId, connectionId));
    expect(cal.status).toBe("reconnect");
    const [mb] = await db.select().from(mailAccounts).where(eq(mailAccounts.connectionId, connectionId));
    expect(mb.status).toBe("needs_auth");
  });

  it("Reconnect runs the same flow for the same account and clears the problem", async () => {
    refreshResponse = { status: 200, body: { access_token: "at-3", expires_in: 3600 } };
    const { url, cookie } = await startConnect("google", { connectionId });
    expect(new URL(url).searchParams.get("login_hint")).toBe(email);
    const r = await finishConnect("google", new URLSearchParams({ state: new URL(url).searchParams.get("state")!, code: "c2" }), cookie, fakeFetch);
    expect(r.connectionId).toBe(connectionId);
    const [cal] = await db.select().from(calendarAccounts).where(eq(calendarAccounts.connectionId, connectionId));
    expect(cal.status).toBe("ok");
    expect((await listConnectionCards()).find((c) => c.connectionId === connectionId)!.status).not.toBe("reconnect");
  });

  it("Disconnect revokes at Google, deletes tokens, keeps data when asked", async () => {
    calls.length = 0;
    const res = await disconnectConnection(connectionId, true, fakeFetch);
    expect(res.revoked).toBe(true);
    const revoke = calls.find((c) => c.url === "https://oauth2.googleapis.com/revoke")!;
    expect(revoke.body.get("token")).toBe("rt-secret-1");
    expect(await db.select().from(connections).where(eq(connections.id, connectionId))).toHaveLength(0);
    const [cal] = await db.select().from(calendarAccounts).where(eq(calendarAccounts.accountName, email));
    expect(cal).toMatchObject({ status: "disconnected", credentials: null, connectionId: null });
    const [mb] = await db.select().from(mailAccounts).where(eq(mailAccounts.address, email));
    expect(mb).toMatchObject({ status: "paused", credentials: null });
  });
});
