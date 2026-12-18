import { beforeEach, describe, expect, it } from "vitest";
import {
  claimPasswordAttempt,
  clientOf,
  PASSWORD_FAILURES_PER_ADDRESS,
  PASSWORD_FAILURES_PER_CLIENT,
  resetPasswordLimits,
} from "@/lib/password-attempts.server";

beforeEach(() => resetPasswordLimits());

const T = 1_800_000_000_000;
const HOUR = 3_600_000;

describe("the password failure budget (review F10)", () => {
  it("refuses an address after its failures of the hour, from any client, until they age", () => {
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      expect(claimPasswordAttempt("a@example.test", `client-${i}`, T)).not.toBeNull();
    expect(claimPasswordAttempt("a@example.test", "client-new", T)).toBeNull();
    // The address as signed in: case and spaces make no other address.
    expect(claimPasswordAttempt("  A@Example.TEST ", "client-new", T)).toBeNull();
    // Another address is not affected.
    expect(claimPasswordAttempt("b@example.test", "client-new", T)).not.toBeNull();
    expect(claimPasswordAttempt("a@example.test", "client-new", T + HOUR)).not.toBeNull();
  });

  it("refuses a client after its failures of the hour, whatever the address", () => {
    for (let i = 0; i < PASSWORD_FAILURES_PER_CLIENT; i++)
      expect(claimPasswordAttempt(`u${i}@example.test`, "198.51.100.7", T)).not.toBeNull();
    expect(claimPasswordAttempt("fresh@example.test", "198.51.100.7", T)).toBeNull();
    expect(claimPasswordAttempt("fresh@example.test", "198.51.100.8", T)).not.toBeNull();
  });

  it("counts each attempt when it is claimed, and gives it back when the password is right", () => {
    const claims = Array.from({ length: 50 }, () => claimPasswordAttempt("c@example.test", "x", T));
    expect(claims.filter(Boolean)).toHaveLength(PASSWORD_FAILURES_PER_ADDRESS);
    resetPasswordLimits();
    for (let i = 0; i < 3 * PASSWORD_FAILURES_PER_ADDRESS; i++)
      claimPasswordAttempt("d@example.test", "x", T)?.release();
    expect(claimPasswordAttempt("d@example.test", "x", T)).not.toBeNull();
  });

  it("knows a client by the address the HTTPS proxy forwards, the nearest one", () => {
    expect(clientOf("203.0.113.5")).toBe("203.0.113.5");
    expect(clientOf("10.0.0.1, 203.0.113.5")).toBe("203.0.113.5");
    expect(clientOf(undefined)).toBe("direct");
    expect(clientOf("  ")).toBe("direct");
  });
});
