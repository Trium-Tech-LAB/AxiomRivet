import { beforeEach, describe, expect, it } from "vitest";
import {
  channelUrl,
  checkForUpdate,
  compareVersions,
  parseManifest,
  RELEASE_NOTES,
  resetUpdateCache,
} from "@/lib/updates.server";

const CHANNEL = "https://updates.example.test/api/v1/releases/latest";
const env = { AXR_UPDATE_CHANNEL: CHANNEL } as NodeJS.ProcessEnv;
const manifest = (version: string, notes: string | null = null) => ({
  schema: 1,
  version,
  tag: `v${version}`,
  published_at: "2026-12-10T19:00:00Z",
  notes_url: notes,
  repository: "https://github.com/example/project",
});
const answering =
  (body: unknown, status = 200): typeof fetch =>
  async () =>
    new Response(typeof body === "string" ? body : JSON.stringify(body), { status });

beforeEach(() => resetUpdateCache());

describe("release versions", () => {
  it("compares each part as a number", () => {
    expect(compareVersions("1.10.0", "1.9.0")).toBeGreaterThan(0);
    expect(compareVersions("1.9.0", "1.9.0")).toBe(0);
    expect(compareVersions("1.9.1", "2.0.0")).toBeLessThan(0);
    expect(() => compareVersions("1.9.0-dev", "1.9.0")).toThrow();
  });

  it("accepts a manifest whose tag names its own version", () => {
    expect(parseManifest(manifest("1.10.0"))).toEqual({ version: "1.10.0", notesUrl: null });
    expect(parseManifest({ ...manifest("1.10.0"), tag: "v1.11.0" })).toBeNull();
    expect(parseManifest({ ...manifest("1.10.0"), schema: 2 })).toBeNull();
    expect(parseManifest(manifest("1.10.0-rc.1"))).toBeNull();
    expect(parseManifest("1.10.0")).toBeNull();
  });

  it("keeps the notes link only for the same release on the project's page", () => {
    const own = `${RELEASE_NOTES}v1.10.0`;
    expect(parseManifest(manifest("1.10.0", own))?.notesUrl).toBe(own);
    expect(parseManifest(manifest("1.10.0", `${RELEASE_NOTES}v1.9.0`))).toBeNull();
    expect(
      parseManifest(manifest("1.10.0", "https://evil.example/releases/tag/v1.10.0")),
    ).toBeNull();
    expect(parseManifest(manifest("1.10.0", "javascript:alert(1)"))).toBeNull();
    expect(
      parseManifest(manifest("1.10.0", "https://github.com/other/fork/releases/tag/v1.10.0")),
    ).toBeNull();
  });
});

describe("the update channel", () => {
  it("is off unless the operator sets an https address", () => {
    expect(channelUrl({} as NodeJS.ProcessEnv)).toBeNull();
    expect(channelUrl({ AXR_UPDATE_CHANNEL: " " } as NodeJS.ProcessEnv)).toBeNull();
    expect(channelUrl({ AXR_UPDATE_CHANNEL: "http://x.test/" } as NodeJS.ProcessEnv)).toBeNull();
    expect(
      channelUrl({ AXR_UPDATE_CHANNEL: "https://u:p@x.test/" } as NodeJS.ProcessEnv),
    ).toBeNull();
    expect(channelUrl(env)?.href).toBe(CHANNEL);
  });

  it("asks nothing when off", async () => {
    let called = false;
    const fetcher: typeof fetch = async () => {
      called = true;
      return new Response("{}");
    };
    expect(await checkForUpdate({} as NodeJS.ProcessEnv, fetcher, "1.9.0")).toEqual({
      channel: "off",
    });
    expect(called).toBe(false);
  });

  it("sends no identifier, follows no redirect, and offers a newer release", async () => {
    let seen: RequestInit | undefined;
    const fetcher: typeof fetch = async (_url, init) => {
      seen = init;
      return new Response(JSON.stringify(manifest("1.10.0")));
    };
    const check = await checkForUpdate(env, fetcher, "1.9.0");
    expect(check).toEqual({
      channel: "on",
      current: "1.9.0",
      latest: "1.10.0",
      available: true,
      notesUrl: null,
    });
    expect(seen?.redirect).toBe("error");
    expect(seen?.headers).toEqual({ accept: "application/json" });
  });

  it("offers nothing for the same, an older or a development version", async () => {
    expect(await checkForUpdate(env, answering(manifest("1.9.0")), "1.9.0")).toMatchObject({
      available: false,
    });
    resetUpdateCache();
    expect(await checkForUpdate(env, answering(manifest("1.8.0")), "1.9.0")).toMatchObject({
      available: false,
    });
    resetUpdateCache();
    expect(await checkForUpdate(env, answering(manifest("2.0.0")), "2.0.0-dev")).toMatchObject({
      available: false,
    });
  });

  it("says unreachable on an error, a bad answer or an oversized body", async () => {
    expect(await checkForUpdate(env, answering({}, 503), "1.9.0")).toEqual({
      channel: "unreachable",
    });
    expect(await checkForUpdate(env, answering("not json"), "1.9.0")).toEqual({
      channel: "unreachable",
    });
    expect(await checkForUpdate(env, answering({ schema: 1 }), "1.9.0")).toEqual({
      channel: "unreachable",
    });
    expect(await checkForUpdate(env, answering("x".repeat(10_000)), "1.9.0")).toEqual({
      channel: "unreachable",
    });
    const failing: typeof fetch = async () => {
      throw new TypeError("network");
    };
    expect(await checkForUpdate(env, failing, "1.9.0")).toEqual({ channel: "unreachable" });
  });

  it("keeps an answer ten minutes", async () => {
    let calls = 0;
    const fetcher: typeof fetch = async () => {
      calls++;
      return new Response(JSON.stringify(manifest("1.10.0")));
    };
    await checkForUpdate(env, fetcher, "1.9.0", 0);
    await checkForUpdate(env, fetcher, "1.9.0", 9 * 60_000);
    expect(calls).toBe(1);
    await checkForUpdate(env, fetcher, "1.9.0", 11 * 60_000);
    expect(calls).toBe(2);
  });
});
