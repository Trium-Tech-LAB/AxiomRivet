import { beforeEach, describe, expect, it } from "vitest";
import {
  claimPasswordAttempt,
  clientOf,
  PASSWORD_FAILURES_PER_ADDRESS,
  PASSWORD_FAILURES_PER_CLIENT,
  PASSWORD_KEYS_COUNTED,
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
  });

  it("counts no client for a loopback, absent or unreadable address", () => {
    // Behind an HTTPS proxy bound to the loopback, people come through SSH tunnels and share it.
    for (const forwarded of [
      undefined,
      "  ",
      "127.0.0.1",
      "203.0.113.5, 127.0.0.1",
      "127.9.8.7",
      "::1",
      "::ffff:127.0.0.1",
      "not-an-address",
    ])
      expect(clientOf(forwarded), String(forwarded)).toBeNull();
  });

  it("knows an IPv6 client by its /64, an IPv4-mapped one by its IPv4 address", () => {
    expect(clientOf("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2::/64");
    expect(clientOf("2001:DB8:1:2::9")).toBe("2001:db8:1:2::/64");
    expect(clientOf("2001:db8::1")).toBe("2001:db8:0:0::/64");
    expect(clientOf("2001:db8:1:3::1")).toBe("2001:db8:1:3::/64");
    expect(clientOf("::ffff:203.0.113.5")).toBe("203.0.113.5");
  });

  it("keeps only the budget of the address when no client is counted", () => {
    for (let i = 0; i < 3 * PASSWORD_FAILURES_PER_CLIENT; i++)
      expect(claimPasswordAttempt(`n${i}@example.test`, null, T)).not.toBeNull();
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      expect(claimPasswordAttempt("same@example.test", null, T)).not.toBeNull();
    expect(claimPasswordAttempt("same@example.test", null, T)).toBeNull();
  });

  it("forgets the least recently counted keys when full, never refusing a new one", () => {
    // A recent address with its budget spent, then the table filled with other keys.
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      claimPasswordAttempt("spent@example.test", `198.51.100.${i}`, T);
    for (let i = 0; i < PASSWORD_KEYS_COUNTED; i++)
      expect(
        claimPasswordAttempt(`f${i}@example.test`, `c-${i}`, T - 1000 + (i % 1000)),
      ).not.toBeNull();
    // A new address from a new client still gets its attempt.
    expect(claimPasswordAttempt("new@example.test", "203.0.113.200", T + 1)).not.toBeNull();
    // Keys claimed again move to the end: the spent address, claimed last before the filling
    // finished, is evicted only once every older key went.
    resetPasswordLimits();
    for (let i = 0; i < PASSWORD_KEYS_COUNTED - 1; i++)
      claimPasswordAttempt(`g${i}@example.test`, null, T);
    for (let i = 0; i < PASSWORD_FAILURES_PER_ADDRESS; i++)
      claimPasswordAttempt("spent@example.test", null, T + 1);
    for (let i = 0; i < 100; i++)
      expect(claimPasswordAttempt(`h${i}@example.test`, null, T + 2)).not.toBeNull();
    expect(claimPasswordAttempt("spent@example.test", null, T + 3)).toBeNull();
  });
});
