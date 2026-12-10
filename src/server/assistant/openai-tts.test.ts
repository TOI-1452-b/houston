// OpenAI TTS (VITA-139) against a mocked /v1/audio/speech: request shape, streaming
// pass-through via /api/voice/tts, clear errors with a Settings link, and the key never leaking.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { store } = vi.hoisted(() => ({ store: new Map<string, unknown>() }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/settings", () => ({
  getSetting: async (k: string, f?: unknown) => (store.has(k) ? store.get(k) : f),
  hasSetting: async (k: string) => store.has(k),
}));

import { OPENAI_TTS_URL, speechRequest, ttsStream } from "./openai-tts";
import { GET, POST } from "@/app/api/voice/tts/route";
import { settingsHref } from "@/lib/settings-sections";

const KEY = "sk-test-0123456789abcdefghijklmnop";

/** A mocked OpenAI response that streams two MP3 chunks; the second only after `release()`. */
function streamingAudio() {
  let release!: () => void;
  const gate = new Promise<void>((r) => (release = r));
  const body = new ReadableStream<Uint8Array>({
    async start(c) {
      c.enqueue(new Uint8Array([0xff, 0xf3, 1]));
      await gate;
      c.enqueue(new Uint8Array([2, 3]));
      c.close();
    },
  });
  return { res: new Response(body, { status: 200, headers: { "Content-Type": "audio/mpeg" } }), release };
}

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  store.clear();
  fetchMock = vi.fn();
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => vi.unstubAllGlobals());

describe("speechRequest", () => {
  it("builds the /v1/audio/speech body", () => {
    expect(speechRequest("Hallo.", "coral", { speed: 1.2, language: "de" })).toEqual({
      model: "gpt-4o-mini-tts",
      input: "Hallo.",
      voice: "coral",
      instructions: expect.stringContaining("Deutsch"),
      response_format: "mp3",
      speed: 1.2,
    });
    const en = speechRequest("Hi.", "rachel", { speed: 9 });
    expect(en.voice).toBe("marin"); // unknown voice → default
    expect(en.speed).toBe(1.5);
    expect(en.instructions).toMatch(/English/);
  });
});

describe("ttsStream", () => {
  it("posts to OpenAI with the bearer key and the JSON body", async () => {
    store.set("openai.apiKey", KEY);
    fetchMock.mockResolvedValue(streamingAudio().res);
    await ttsStream("Good morning.", "nova", { speed: 1, language: "en" });
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe(OPENAI_TTS_URL);
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe(`Bearer ${KEY}`);
    expect(JSON.parse(String(init.body))).toMatchObject({ model: "gpt-4o-mini-tts", input: "Good morning.", voice: "nova", response_format: "mp3", speed: 1 });
  });

  it("fails clearly without a key and never calls OpenAI", async () => {
    await expect(ttsStream("Hi.", "")).rejects.toThrow(/No OpenAI API key.*Settings › Voice briefing/);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("/api/voice/tts", () => {
  it("streams OpenAI's audio straight through (first bytes arrive before OpenAI finishes)", async () => {
    store.set("openai.apiKey", KEY);
    const a = streamingAudio();
    fetchMock.mockResolvedValue(a.res);
    const res = await GET(new Request("http://x/api/voice/tts?text=Hello%20there.&voice=sage&speed=1&language=en"));
    expect(res.status).toBe(200);
    expect(res.headers.get("Content-Type")).toBe("audio/mpeg");
    const reader = res.body!.getReader();
    expect(Array.from((await reader.read()).value!)).toEqual([0xff, 0xf3, 1]);
    a.release();
    expect(Array.from((await reader.read()).value!)).toEqual([2, 3]);
    expect((await reader.read()).done).toBe(true);
    expect(JSON.parse(String((fetchMock.mock.calls[0] as [string, RequestInit])[1].body)).voice).toBe("sage");
  });

  it("missing key → JSON error with a link to Settings (shown in the caption)", async () => {
    const res = await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ text: "Hi." }) }));
    expect(res.status).toBe(502);
    const j = await res.json();
    expect(j.error).toMatch(/No OpenAI API key/);
    expect(j.link).toBe(settingsHref("voice"));
  });

  it("a rejected key gives a clear message that never contains the key", async () => {
    store.set("openai.apiKey", KEY);
    fetchMock.mockResolvedValue(Response.json({ error: { message: `Incorrect API key provided: ${KEY}` } }, { status: 401 }));
    const j = await (await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ text: "Hi." }) }))).json();
    expect(j.error).toMatch(/rejected the API key/);
    expect(JSON.stringify(j)).not.toContain(KEY);
  });

  it("other OpenAI errors show the message with any key masked", async () => {
    store.set("openai.apiKey", KEY);
    fetchMock.mockResolvedValue(Response.json({ error: { message: `Bad voice for ${KEY}` } }, { status: 400 }));
    const j = await (await POST(new Request("http://x", { method: "POST", body: JSON.stringify({ text: "Hi." }) }))).json();
    expect(j.error).toMatch(/^OpenAI TTS error 400: Bad voice/);
    expect(JSON.stringify(j)).not.toContain(KEY);
  });

  it("rejects empty text without calling OpenAI", async () => {
    const res = await GET(new Request("http://x/api/voice/tts?text="));
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
