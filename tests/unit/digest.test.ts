import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import { locales } from "@/i18n";
import { findBannedWords } from "@/i18n/banned-words";
import { type DigestProject, needsAttention, renderDigest } from "@/lib/digest/build";
import { DIGEST_TOKEN_SECONDS, mintDigestToken, readOnlyFetch } from "@/lib/digest/token.server";
import { ALERTS, FIGURES } from "@/lib/steering/build";

// R42: the digest's token, the guard that keeps its client read-only, and the e-mail's text.

const decode = (part: string) => JSON.parse(Buffer.from(part, "base64url").toString("utf8"));

describe("digest token", () => {
  it("is a short-lived second-factor token of one person, signed with the secret", () => {
    const secret = "s".repeat(40);
    const now = Date.UTC(2026, 11, 5, 5, 30);
    const token = mintDigestToken(secret, "11111111-1111-4111-8111-111111111111", now);
    const [header, claims, signature] = token.split(".") as [string, string, string];
    expect(decode(header)).toEqual({ alg: "HS256", typ: "JWT" });
    const body = decode(claims);
    expect(body).toEqual({
      sub: "11111111-1111-4111-8111-111111111111",
      role: "authenticated",
      aud: "authenticated",
      aal: "aal2",
      iat: now / 1000,
      exp: now / 1000 + DIGEST_TOKEN_SECONDS,
    });
    expect(body).not.toHaveProperty("email");
    expect(signature).toBe(
      createHmac("sha256", secret).update(`${header}.${claims}`).digest("base64url"),
    );
  });
});

describe("digest client guard", () => {
  const seen: string[] = [];
  const base = (async (input: RequestInfo | URL, init?: RequestInit) => {
    seen.push(`${init?.method ?? "GET"} ${String(input)}`);
    return new Response("[]");
  }) as typeof fetch;
  const guarded = readOnlyFetch(base);
  const api = "http://127.0.0.1:54321";

  it("lets reads through", async () => {
    await guarded(`${api}/rest/v1/project?select=id`);
    await guarded(`${api}/rest/v1/project?select=id`, { method: "HEAD" });
    await guarded(`${api}/rest/v1/rpc/access_level`, { method: "POST", body: "{}" });
    expect(seen).toHaveLength(3);
  });

  it("refuses every write and every function off the list, before the request leaves", () => {
    const count = seen.length;
    for (const [path, method] of [
      ["/rest/v1/person_preference", "POST"],
      ["/rest/v1/person_preference", "PATCH"],
      ["/rest/v1/person_preference", "DELETE"],
      ["/rest/v1/rpc/set_steering_setting", "POST"],
      ["/rest/v1/rpc/access_level/../set_steering_setting", "POST"],
      ["/storage/v1/object/documents/x", "POST"],
      ["/auth/v1/user", "PUT"],
    ] as const)
      expect(() => guarded(`${api}${path}`, { method })).toThrow(/digest: refused/);
    // A Request carries its own method (review M1).
    expect(() =>
      guarded(new Request(`${api}/rest/v1/person_preference`, { method: "POST" })),
    ).toThrow(/digest: refused POST/);
    expect(() =>
      guarded(new Request(`${api}/rest/v1/person_preference`, { method: "DELETE" }), {}),
    ).toThrow(/digest: refused DELETE/);
    expect(seen).toHaveLength(count);
  });
});

const zero = <K extends string>(keys: readonly K[]) =>
  Object.fromEntries(keys.map((k) => [k, 0])) as Record<K, number>;
const project = (over: Partial<DigestProject> = {}): DigestProject => ({
  projectId: "22222222-2222-4222-8222-222222222222",
  dueSoonDays: 7,
  figures: zero(FIGURES),
  alerts: zero(ALERTS),
  ...over,
});

describe("digest text", () => {
  it("sends nothing for a project where nothing needs attention", () => {
    expect(needsAttention(project())).toBe(false);
    expect(needsAttention(project({ figures: { ...zero(FIGURES), documents_late: 3 } }))).toBe(
      false,
    );
    expect(needsAttention(project({ alerts: { ...zero(ALERTS), late_document: 1 } }))).toBe(true);
    expect(needsAttention(project({ figures: { ...zero(FIGURES), remarks_due_soon: 1 } }))).toBe(
      true,
    );
  });

  it("holds counts and links only, in the person's language", () => {
    const p = project({
      alerts: { ...zero(ALERTS), late_document: 2, overdue_remark: 1 },
      figures: { ...zero(FIGURES), documents_late: 2, remarks_due_soon: 4 },
    });
    for (const locale of ["en", "fr"] as const) {
      const { subject, text } = renderDigest(locale, [p], "2026-12-05", "https://a.example.test");
      expect(subject).toContain(locale === "fr" ? "5 décembre 2026" : "December 5, 2026");
      expect(text).toContain(
        "https://a.example.test/projects/22222222-2222-4222-8222-222222222222/steering#steering-alerts",
      );
      expect(text).toContain("?figure=remarks_due_soon&wp=all");
      expect(text).toContain("https://a.example.test/settings/notifications");
      expect(text).not.toContain("figure=checks");
      expect(findBannedWords(`${subject}\n${text}`)).toEqual([]);
    }
  });

  it("every alert and figure, in every locale: no verdict word, no placeholder left", () => {
    const every = project({
      alerts: Object.fromEntries(ALERTS.map((k) => [k, 2])) as DigestProject["alerts"],
      figures: Object.fromEntries(FIGURES.map((f) => [f, 3])) as DigestProject["figures"],
    });
    for (const locale of locales) {
      const { subject, text } = renderDigest(
        locale,
        [every, every],
        "2026-12-05",
        "https://a.test",
      );
      expect(findBannedWords(`${subject}\n${text}`)).toEqual([]);
      expect(`${subject}\n${text}`).not.toMatch(/\{[a-z]+\}/);
      for (const f of FIGURES) expect(text).toContain(`?figure=${f}&wp=all`);
    }
  });
});
