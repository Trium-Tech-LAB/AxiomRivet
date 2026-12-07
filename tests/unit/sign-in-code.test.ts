import type { SupabaseClient } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it } from "vitest";
import type { Database } from "@/lib/database.types";
import { secondFactorRequired } from "@/lib/second-factor.server";
import {
  CODE_MINUTES,
  claimAttempt,
  claimCodeAttempt,
  codeAddress,
  codeRequested,
  codeUsed,
  FAILURES_PER_CODE,
  FAILURES_PER_HOUR,
  resetCodeLimits,
} from "@/lib/sign-in-code.server";

beforeEach(() => resetCodeLimits());

const T = 1_800_000_000_000;

describe("sign-in code limits", () => {
  it("accept a code only once asked for, within its minutes, and not after it is used", () => {
    const address = codeAddress("  Someone@Example.TEST ");
    expect(address).toBe("someone@example.test");
    expect(claimCodeAttempt(address, T)).toBeNull();
    expect(codeRequested(address, T)).toBe(true);
    expect(claimCodeAttempt(address, T + CODE_MINUTES * 60_000 - 1)).not.toBeNull();
    expect(claimCodeAttempt(address, T + CODE_MINUTES * 60_000)).toBeNull();
    codeRequested(address, T);
    codeUsed(address);
    expect(claimCodeAttempt(address, T)).toBeNull();
  });

  it("count each attempt when it is claimed, so concurrent ones cannot pass the limit", () => {
    codeRequested("a@example.test", T);
    const claims = Array.from({ length: 50 }, () => claimCodeAttempt("a@example.test", T));
    expect(claims.filter(Boolean)).toHaveLength(FAILURES_PER_CODE);
    // A new code, new attempts.
    codeRequested("a@example.test", T + 1);
    expect(claimCodeAttempt("a@example.test", T + 1)).not.toBeNull();
  });

  it("share one budget an hour for codes and links, given back by an accepted attempt", () => {
    const accepted = claimAttempt(T);
    accepted?.release();
    for (let i = 0; i < FAILURES_PER_HOUR; i++) expect(claimAttempt(T)).not.toBeNull();
    expect(claimAttempt(T)).toBeNull();
    codeRequested("b@example.test", T);
    expect(claimCodeAttempt("b@example.test", T)).toBe("budget");
    expect(claimAttempt(T + 3_600_000)).not.toBeNull();
  });
});

describe("the second-factor setting", () => {
  const client = (answer: { data: unknown; error: unknown }) =>
    ({ rpc: async () => answer }) as unknown as SupabaseClient<Database>;

  it("is required when the database cannot say, and follows it otherwise", async () => {
    // Far apart, so the few seconds of cache never answer for an earlier call.
    expect(await secondFactorRequired(client({ data: null, error: { code: "x" } }), 1e6)).toBe(
      true,
    );
    expect(await secondFactorRequired(client({ data: "no", error: null }), 2e6)).toBe(true);
    expect(await secondFactorRequired(client({ data: false, error: null }), 3e6)).toBe(false);
    // Within the cache, the previous answer.
    expect(await secondFactorRequired(client({ data: true, error: null }), 3e6 + 1_000)).toBe(
      false,
    );
    expect(await secondFactorRequired(client({ data: true, error: null }), 4e6)).toBe(true);
  });
});
